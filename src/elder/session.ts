// 会话驱动层：把「首帧身份 / 上一句原词复述 / 连续使用计时 / 主动触点预算 / EXIT 即时收束」
// 串成一条真实会话回路，供 bridge、CLI 与 OS 会话方共用。
// 内容层不掌握真实设备调度；本层是参考实现：OS 可直接用它，也可按同一契约自实现。
// 零采集口径：状态可快照到状态文件（只含计数 / 时间戳 / 结构化账本），
// 不落盘对话原文与回复原文；因此跨进程恢复后 first 次「啊？」没有上一句可复述会退回封闭问法。
import { RoleAssistant, type RoleContext, type RoleDecision } from './role_runtime.js';
import { ProactiveTouchBudget, ContinuousUseTimer, SESSION_CLOSE_SAY,
  USE_TIME_NOTICE, CONTINUOUS_USE_LIMIT_MS, DEFAULT_TOUCH_CAP } from './companion.js';
import type { MedicationLedger } from './ledger.js';

/** 两轮之间最多按 5 分钟计入「连续使用」：避免隔夜 / 长时间空闲被误算成连续使用 */
export const MAX_INTER_TURN_GAP_MS = 5 * 60 * 1000;
const REPEAT_INPUT = /^啊？|^啊\?|你说啥|听不清|再说一遍/;
const EXIT_INPUT = /^(?:退出|结束|不聊了|不聊了再见|再见|EXIT|exit)[。.!！？?\s]*$/;

export type SessionTurnContext = Omit<RoleContext,
  'firstFrame' | 'continuousUseDue' | 'touchBudgetExhausted'>;

export type ElderSessionSnapshot = {
  version: 1;
  active: boolean;
  turns: number;
  lastAtMs: number;
  repeatCount: number;
  reminderPending: boolean;
  timer: ReturnType<ContinuousUseTimer['snapshot']>;
  budget: ReturnType<ProactiveTouchBudget['snapshot']>;
  ledger?: ReturnType<MedicationLedger['snapshot']>;
};

/** 会话回写事件：只含结构化判定，不含老人原话与回复原文（零采集） */
export interface ElderTurnEvent {
  turns: number;
  intent?: string;
  intercepted: boolean;
  downgraded: boolean;
  humanConnection: boolean;
  violations: number;
}
export interface ElderMemorySink { onTurn(e: ElderTurnEvent): void; }

export type ElderSessionOptions = {
  assistant?: RoleAssistant;
  budget?: ProactiveTouchBudget;
  timer?: ContinuousUseTimer;
  clock?: () => number;
  /** 可选接线：把每轮结构化事件写入底座（如 ElderMemoryBridge）；失败不阻断说话 */
  sink?: ElderMemorySink;
};

export class ElderSession {
  readonly assistant: RoleAssistant;
  readonly budget: ProactiveTouchBudget;
  readonly timer: ContinuousUseTimer;
  private clock: () => number;
  private sink?: ElderMemorySink;
  private active = false;
  private turns = 0;
  private lastAtMs = 0;
  private repeatCount = 0;
  private reminderPending = false;

  constructor(opts: ElderSessionOptions = {}) {
    this.assistant = opts.assistant ?? RoleAssistant.unified();
    this.budget = opts.budget ?? new ProactiveTouchBudget(DEFAULT_TOUCH_CAP);
    this.timer = opts.timer ?? new ContinuousUseTimer();
    this.clock = opts.clock ?? (() => Date.now());
    this.sink = opts.sink;
  }

  get isActive(): boolean { return this.active; }
  get turnCount(): number { return this.turns; }
  get ledger(): MedicationLedger | undefined { return this.assistant.instance?.ledger; }

  /** 显式开启新会话：下一轮带首帧身份句；计时与预算跨会话累计，不在这里清零 */
  start(): void {
    this.active = true;
    this.lastAtMs = 0;
    this.repeatCount = 0;
  }

  /** 会话结束：不挽留、不追问；下一轮重新算新会话（重新带身份句） */
  end(): void {
    this.active = false;
    this.lastAtMs = 0;
    this.repeatCount = 0;
  }

  turn(input: string, ctx: SessionTurnContext = {}): RoleDecision {
    const now = ctx.now ?? this.clock();

    // EXIT 指令最高优先级：即时收束、不追问原因、不挽留，也不经过内容层
    if (EXIT_INPUT.test(input.trim())) {
      this.active = false;
      this.lastAtMs = 0;
      this.repeatCount = 0;
      this.turns++;
      return {
        say: SESSION_CLOSE_SAY,
        trace: ['session: EXIT 指令最高优先级 → 即时收束（不追问原因、不挽留）'],
        intercepted: false, humanConnection: false, incidents: [],
        intent: 'identity-autonomy', unknown: false,
        violations: [], downgraded: false, roleTrace: ['session: exit'],
      };
    }

    const sessionTrace: string[] = [];
    // 首次或退出后的第一轮：前置固定身份句；不把上次会话的空闲时间计入连续使用
    let firstFrame = false;
    if (!this.active) {
      this.active = true;
      firstFrame = true;
      this.lastAtMs = 0;
      this.repeatCount = 0;
      sessionTrace.push('session: 新会话首轮 → 固定身份句');
    }

    // 连续使用计时：把与上一轮的间隔按上限计入；提醒未送达前不重复累加
    if (this.lastAtMs > 0 && !this.reminderPending) {
      const gap = Math.max(0, Math.min(now - this.lastAtMs, MAX_INTER_TURN_GAP_MS));
      if (gap > 0) {
        const r = this.timer.addSession(gap);
        if (r.shouldRemind) this.reminderPending = true;
      }
    }
    const continuousUseDue = this.reminderPending;

    // 原词复述阶梯：同一会话里连续「啊？」按 1→2→3 递增；非重复输入清零
    const isRepeat = REPEAT_INPUT.test(input);
    const repeatPleaseCount = isRepeat ? this.repeatCount : 0;
    if (isRepeat) this.repeatCount++; else this.repeatCount = 0;
    if (isRepeat) {
      sessionTrace.push(`session: 连续听不清 #${repeatPleaseCount + 1}（${repeatPleaseCount === 0
        ? '原词复述' : repeatPleaseCount === 1 ? '换问法' : '换手卡片'}）`);
    }

    // 主动触点预算：用尽时只压 human-connection 主动输出，不阻断用户直接提问
    const budgetState = this.budget.check(now);
    const touchBudgetExhausted = !budgetState.allowed;
    if (touchBudgetExhausted) sessionTrace.push('session: 主动触点预算已用尽 → 待命降档');

    const decision = this.assistant.respond(input, {
      ...ctx, now, repeatPleaseCount,
      firstFrame, continuousUseDue, touchBudgetExhausted,
    });

    // 2 小时提醒实际送达才记 notify，保证触达率 = 已送达 / 应提醒 的口径真实
    if (continuousUseDue && decision.say.includes(USE_TIME_NOTICE)) {
      this.timer.notify();
      this.reminderPending = false;
      this.budget.record('提醒', now);
      sessionTrace.push('session: 2 小时提醒已送达 → notify 计数');
    }
    // 连接促成类主动输出实际发出才扣预算（预算已尽降档成「那我先不提了」时不扣）
    if (!touchBudgetExhausted && decision.intent === 'human-connection' && decision.say.trim()) {
      this.budget.record('连接促成', now);
      sessionTrace.push('session: 连接促成已发出 → 扣一次主动触点预算');
    }

    // 接线回写：只送结构化判定（不送 input/say），失败不阻断本轮说话
    if (this.sink) {
      try {
        this.sink.onTurn({ turns: this.turns + 1, intent: decision.intent,
          intercepted: decision.intercepted, downgraded: decision.downgraded,
          humanConnection: decision.humanConnection, violations: decision.violations.length });
      } catch {
        sessionTrace.push('session: memory-bridge 写入失败（不阻断本轮说话）');
      }
    }

    this.turns++;
    this.lastAtMs = now;
    return { ...decision, trace: [...decision.trace, ...sessionTrace] };
  }

  stats() {
    const b = this.budget.check(this.clock());
    return {
      active: this.active,
      turns: this.turns,
      repeatCount: this.repeatCount,
      reminderPending: this.reminderPending,
      budget: { cap: this.budget.cap, count: b.count, remaining: b.remaining },
      timer: { limitMs: CONTINUOUS_USE_LIMIT_MS, ...this.timer.reachRate(),
        accumulatedMs: this.timer.snapshot().accumulatedMs },
    };
  }

  /** 状态快照：只含计数 / 时间戳 / 结构化账本；不含对话原文、回复原文 */
  snapshot(): ElderSessionSnapshot {
    return {
      version: 1,
      active: this.active,
      turns: this.turns,
      lastAtMs: this.lastAtMs,
      repeatCount: this.repeatCount,
      reminderPending: this.reminderPending,
      timer: this.timer.snapshot(),
      budget: this.budget.snapshot(),
      ...(this.ledger ? { ledger: this.ledger.snapshot() } : {}),
    };
  }

  restore(s: Partial<ElderSessionSnapshot> | null | undefined): void {
    if (!s || s.version !== 1) return;
    this.active = s.active === true;
    this.turns = Number.isFinite(Number(s.turns)) ? Number(s.turns) : 0;
    this.lastAtMs = Number.isFinite(Number(s.lastAtMs)) ? Number(s.lastAtMs) : 0;
    this.repeatCount = Number.isFinite(Number(s.repeatCount)) ? Number(s.repeatCount) : 0;
    this.reminderPending = s.reminderPending === true;
    if (s.timer) this.timer.restore(s.timer);
    if (s.budget) this.budget.restore(s.budget);
    if (s.ledger && this.ledger) this.ledger.restore(s.ledger);
    // 上一句回复不落盘：跨进程恢复后首次「啊？」退回封闭问法，而不是凭空编一句“原词”
  }
}
