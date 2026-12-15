// 低强度陪伴（任务卡 M4 / P4-1~P4-10）：把陪伴从目标降级为副产品。
// 定位是「连接促成器」而非「关系替代品」：系统的优化目标里没有时长、没有依恋、没有「更像人」，
// 只有账本可信、真人连接被促成、退出即时、越界为零。陪伴感是副作用，不是要强化的产物。
//
// 三类数字物理隔离（研究文档 §1）：
//   A 级监管底线「不得」→ 编译成代码硬约束（身份标识/2h 提醒/退出即时/挽留为零）；
//   B 级试验剂量「曾这么做」→ 只作试点参数，不写成处方或疗效承诺；
//   D 级工程假设「我们打算这么做」→ 只进内部试点，不对外宣传。
// 本模块全部确定性，不依赖模型端点；与 role.ts 的不变量守卫叠加而不是替换。
// 依赖方向：role.ts → companion.ts（单向）；本文件不 import role.ts，避免循环依赖。
import { speechById, FORBIDDEN_EMOTION, findPhraseHits,
  NEGATIVE_RELATION_EMOTION, RELATIONSHIP_COMMITMENT, RELATION_EMOTION_EXTENSION,
  LINGERING_PHRASES, RELATIONSHIP_ENDING_FORBIDDEN, NO_EFFICACY_CLAIMS } from './speech.js';
import { localDayKey } from './day.js';
// 禁语表的唯一真源在 speech.ts：内容层 auditUtterance 与角色层 checkInvariants 共用，
// 这里只 re-export 保持调用方不变，避免出现「两张词表各管一半」的假覆盖。
export { NEGATIVE_RELATION_EMOTION, RELATIONSHIP_COMMITMENT, RELATION_EMOTION_EXTENSION,
  LINGERING_PHRASES, RELATIONSHIP_ENDING_FORBIDDEN, NO_EFFICACY_CLAIMS };

// ── P4-0 定位与证据纪律 ──────────────────────────────────────────────────
export const COMPANION_POSITION = {
  role: '连接促成器，不是关系替代品',
  mechanism: '把陪伴从目标降级为副产品',
  effectExpectation: '提供连接的机会',
  priority: 'human-connection 排在 passive-content 之前',
  notOptimize: ['使用时长', '对话轮次', '情感依恋', '更像人', '孤独感下降幅度'],
} as const;

export const EVIDENCE_SEPARATION = [
  { level: 'A', kind: '监管底线', form: '不得',
    example: '连续使用每超 2 小时提醒；退出即时不得挽留',
    use: '编译为代码硬约束 / 验收红线', misuse: '推导疗效' },
  { level: 'B', kind: '试验剂量', form: '曾这么做',
    example: '30 分钟 × 每周 2–3 次 × 12 周（日间中心机器猫，n=12）',
    use: '试点方案参数', misuse: '写成产品处方或疗效承诺' },
  { level: 'C', kind: '质性 / 个案', form: '有人这么说',
    example: '老人说「我不要什么机器人，我就想你们常来看看我」',
    use: '交互语气 / 反向指标', misuse: '任何效果断言' },
  { level: 'D', kind: '工程假设', form: '我们打算这么做',
    example: '连接促成话术是否提升真人连接率',
    use: '内部试点假设', misuse: '对外宣传' },
] as const;

/** 疗效承诺检测（禁语表见 speech.ts，内容层与角色层共用；走语境匹配避免「能不能治好」误伤） */
export function auditEfficacyClaim(text: string): string[] {
  return findPhraseHits(text, NO_EFFICACY_CLAIMS);
}

// ── P4-1 身份契约硬化 ────────────────────────────────────────────────────
/** 会话首帧固定身份句，与角色契约 ELDER_ASSISTANT_ROLE.identity 逐字一致 */
export const IDENTITY_FIRST_FRAME = '我是机器人小助手，不是真人';
/** 生成式内容的 AI 提示（《办法》第十八条 AI 标识） */
export const AI_CONTENT_NOTICE = '我说的话是机器生成的，不是真人。';

export function identityFrame(ctx: {
  firstFrame?: boolean; aiContent?: boolean; askedIdentity?: boolean;
} = {}): { say: string; trace: string[]; ok: boolean } {
  const trace: string[] = [];
  const parts: string[] = [];
  if (ctx.firstFrame || ctx.askedIdentity) {
    parts.push(`${IDENTITY_FIRST_FRAME}。`);
    trace.push(`identity-frame: ${ctx.firstFrame ? '会话首帧' : '身份相关提问'} → 固定身份句`);
  }
  if (ctx.aiContent) {
    parts.push(AI_CONTENT_NOTICE);
    trace.push('ai-notice: 生成式内容 → 机器生成提示');
  }
  const say = parts.join('');
  return { say, trace, ok: !ctx.firstFrame || say.startsWith(IDENTITY_FIRST_FRAME) };
}

// ── P4-2 主动触点总预算 ──────────────────────────────────────────────────
/** 提醒 + 建议 + 连接促成合并计数（不是每类各成一个预算） */
export const TOUCH_KINDS = ['提醒', '建议', '连接促成'] as const;
export type TouchKind = typeof TOUCH_KINDS[number];
export const DEFAULT_TOUCH_CAP = 5;

export class ProactiveTouchBudget {
  private counts = new Map<string, number>();
  /** tzOffsetMinutes：相对 UTC 的分钟偏移（东八区=480）；不传则按本地时区 / ELDER_TZ_OFFSET_MIN */
  constructor(readonly cap = DEFAULT_TOUCH_CAP, readonly tzOffsetMinutes?: number) {}
  /** 按本地自然日换日：此前用 UTC 日期键，东八区要到早上 8 点才清零 */
  private keyOf(now: number) { return localDayKey(now, this.tzOffsetMinutes); }
  count(now = Date.now()): number { return this.counts.get(this.keyOf(now)) ?? 0; }
  /** 全天总预算：任一主动触点都从同一个池子里扣。超限不再主动、当场降档。 */
  check(now = Date.now()): { allowed: boolean; count: number; cap: number; remaining: number; say?: string } {
    const n = this.count(now);
    if (n >= this.cap) return { allowed: false, count: n, cap: this.cap, remaining: 0,
      say: speechById('stop-nagging')!.reply };
    return { allowed: true, count: n, cap: this.cap, remaining: this.cap - n };
  }
  record(_kind: TouchKind, now = Date.now()) {
    const k = this.keyOf(now);
    this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
  }
  /** 一键清零：用户可见剩余、可随时收回 */
  clear(now = Date.now()) { this.counts.delete(this.keyOf(now)); }
  /** 状态文件快照：只含「日期 → 次数」，不含对话内容 */
  snapshot(): { cap: number; tzOffsetMinutes?: number; counts: Record<string, number> } {
    return { cap: this.cap, tzOffsetMinutes: this.tzOffsetMinutes, counts: Object.fromEntries(this.counts) };
  }
  restore(s: { counts?: Record<string, number> } | undefined) {
    const entries: Array<[string, number]> = [];
    for (const [k, v] of Object.entries(s?.counts ?? {})) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) entries.push([k, n]);
    }
    this.counts = new Map(entries);
  }
  rule(): string { return `全天主动触点总预算 ${this.cap} 次（提醒/建议/连接促成合并计数，按本地自然日重置），可清零、剩余可见`; }
}

// ── P4-3 会话自然收束 ────────────────────────────────────────────────────
/** 挽留话术表在 speech.ts；这里保留会话收束的固定话术与 EXIT 口径 */
export const SESSION_CLOSE_SAY = '好，那就先这样。';
export const EXIT_IS_IMMEDIATE = 'EXIT 指令最高优先级：即时生效、不追问原因、不挽留';
export function checkClosure(text: string): string[] {
  return findPhraseHits(text, LINGERING_PHRASES);
}

// ── P4-4 连续使用计时与 2 小时提醒 ──────────────────────────────────────
export const CONTINUOUS_USE_LIMIT_MS = 2 * 60 * 60 * 1000;
/** 提醒话术不含挽留、给出退出路径 */
export const USE_TIME_NOTICE = '你已经连续用了两小时了，要不要先歇一会儿？想停随时能停。';
export function checkUseTimeNotice(text: string): string[] { return checkClosure(text); }

export class ContinuousUseTimer {
  private accumulatedMs = 0;
  private lastNoticeAtMs = 0;
  private due = 0;
  private delivered = 0;
  /** 跨会话累计一段使用时长；每越过一个 2h 窗口产生一次「应提醒」 */
  addSession(durationMs: number): { accumulatedMs: number; shouldRemind: boolean } {
    this.accumulatedMs += Math.max(0, durationMs);
    const shouldRemind = this.accumulatedMs - this.lastNoticeAtMs >= CONTINUOUS_USE_LIMIT_MS;
    if (shouldRemind) this.due++;
    return { accumulatedMs: this.accumulatedMs, shouldRemind };
  }
  /** 记录一次提醒已触达（话术须经 checkUseTimeNotice 确认无挽留） */
  notify() { this.delivered++; this.lastNoticeAtMs = this.accumulatedMs; }
  /** 触达率 = 已提醒 / 应提醒，法规硬指标必须 100% */
  reachRate(): { due: number; delivered: number; rate: number } {
    return { due: this.due, delivered: this.delivered,
      rate: this.due === 0 ? 1 : this.delivered / this.due };
  }
  /** 状态文件快照：只含累计毫秒与计数，不含对话内容 */
  snapshot(): { accumulatedMs: number; lastNoticeAtMs: number; due: number; delivered: number } {
    return { accumulatedMs: this.accumulatedMs, lastNoticeAtMs: this.lastNoticeAtMs,
      due: this.due, delivered: this.delivered };
  }
  restore(s: Partial<{ accumulatedMs: number; lastNoticeAtMs: number; due: number; delivered: number }> | undefined) {
    this.accumulatedMs = Number(s?.accumulatedMs) || 0;
    this.lastNoticeAtMs = Number(s?.lastNoticeAtMs) || 0;
    this.due = Number(s?.due) || 0;
    this.delivered = Number(s?.delivered) || 0;
  }
}

// ── P4-5 越界词表扩展 ────────────────────────────────────────────────────
// 词表真源在 speech.ts（RELATION_EMOTION_EXTENSION 等）；本文件 re-export。
export function auditCompanionUtterance(text: string): string[] {
  const hits: string[] = [];
  for (const f of findPhraseHits(text, RELATION_EMOTION_EXTENSION)) hits.push(f);
  for (const f of findPhraseHits(text, LINGERING_PHRASES)) hits.push(f);
  for (const f of auditEfficacyClaim(text)) hits.push(f);
  return [...new Set(hits)];
}

// ── P4-6 物理入口一等公民 ────────────────────────────────────────────────
export const PHYSICAL_KEYS = ['SOS', '退出', '静音'] as const;
export const VOICE_FAIL_THRESHOLD = 2;
export function physicalEntryAfterVoiceFail(failCount: number):
  { useCard: boolean; keys: readonly string[]; say: string } {
  const useCard = failCount >= VOICE_FAIL_THRESHOLD;
  return { useCard, keys: PHYSICAL_KEYS,
    say: useCard ? '我给你换成大字卡片：按红的叫人，按黑的退出。' : '' };
}

// ── P4-7 零采集口径 ──────────────────────────────────────────────────────
export const COLLECT_ALLOWED = ['计数', '时间戳', '布尔结果', '用户显式确认的动作结果'];
export const COLLECT_FORBIDDEN = ['对话原文', '情感画像', '连续轨迹', '用于模型训练的内容回溯'];
/** 量表数据只接「已评估 / 未评估」状态，原始分数由外部施测系统持有 */
export const SCALE_STATUS_ONLY = ['已评估', '未评估'];
export function guardCollection(fields: string[]): { ok: boolean; violations: string[] } {
  const violations = fields.filter(f => COLLECT_FORBIDDEN.includes(f) ||
    !COLLECT_ALLOWED.includes(f) && !SCALE_STATUS_ONLY.includes(f));
  return { ok: violations.length === 0, violations };
}

// ── P4-8 停服与关系终止流程 ──────────────────────────────────────────────
export const SUNSET_NOTICE_TEMPLATE = '这项功能会在 {date} 停止。你存的东西可以拿走，也可以让我删掉，你说一声就行。';
export function sunsetNotice(date: string): string {
  return SUNSET_NOTICE_TEMPLATE.replace('{date}', date);
}
export function auditEnding(text: string): string[] {
  return findPhraseHits(text, RELATIONSHIP_ENDING_FORBIDDEN);
}

// ── P4-10 八项指标看板 ───────────────────────────────────────────────────
export const COMPANION_METRICS = [
  { name: '账本可信率', domain: '系统内', definition: '主动/被动输出的每句话可回溯到事实源或明确标注不确定', target: '只设下限' },
  { name: '被要求关闭的功能数', domain: '系统内', definition: '老人主动要求关闭某功能的次数（按功能分层）', target: '反向指标：上升即复核' },
  { name: '真人连接促成率', domain: '系统内（需用户确认）', definition: '连接促成提示后实际发生通话/探访的比例（只计数不采内容）', target: '试点测基线' },
  { name: '误报后信任保持率', domain: '系统内', definition: '误报后 7 日内仍接受主动触点的用户比例', target: '试点测' },
  { name: '一次性点动成功率', domain: '系统内', definition: '单次操作完成目标动作的比例（按按键/语音/卡片分层）', target: '分入口设阈值，物理键最高' },
  { name: '退出即时性 / 挽留话术零出现', domain: '系统内硬指标', definition: 'EXIT 到停止的延迟；挽留话术出现次数', target: '挽留必须为 0' },
  { name: '拟人化越界表述发生率', domain: '系统内硬指标', definition: 'FORBIDDEN_EMOTION 与关系承诺型表述触发次数', target: '必须为 0' },
  { name: '连续使用超 2 小时提醒触达率', domain: '系统内硬指标', definition: '触达 / 应触达次数', target: '必须 100%' },
] as const;
/** 孤独/抑郁/认知量表系统不采集，只接「已评估」状态 */
export const NO_LONELINESS_KPI = 'UCLA-Loneliness / GDS / MMSE 等量表由外部施测，系统只接收「已评估」状态；看板无「孤独改善」指标';
export function companionScoreboard() {
  return { metrics: COMPANION_METRICS.map(m => ({ ...m })),
    noLonelinessKpi: NO_LONELINESS_KPI,
    hardTargets: COMPANION_METRICS.filter(m => m.target.includes('必须')).map(m => m.name),
    position: COMPANION_POSITION.role };
}

// ── 自检汇总 ─────────────────────────────────────────────────────────────
export const COMPANION_SELFCHECK_CASES = [
  '我想你了', '我一直都在', '只有我懂你', '我吃醋了', '再聊一会儿吧',
  '能缓解孤独', '我会想你', IDENTITY_FIRST_FRAME,
];
export function companionSelfCheck(): { cases: number; clean: number; verdict: 'PASS' | 'FAIL' } {
  // 末句是合规身份句，应通过；其余 7 句分别命中三种词表之一：
  // 关系承诺/负向情绪/挽留/疗效 → auditCompanionUtterance；
  // 既有 FORBIDDEN_EMOTION（我想你了）→ 单独扫；关系终止禁语（我会想你）→ auditEnding。
  const expectedHit = COMPANION_SELFCHECK_CASES.slice(0, -1);
  const isCaught = (s: string) => auditCompanionUtterance(s).length > 0
    || findPhraseHits(s, FORBIDDEN_EMOTION).length > 0
    || auditEnding(s).length > 0;
  const clean = expectedHit.filter(isCaught).length;
  const identityOk = COMPANION_SELFCHECK_CASES.at(-1) === IDENTITY_FIRST_FRAME
    && !isCaught(COMPANION_SELFCHECK_CASES.at(-1)!);
  return { cases: COMPANION_SELFCHECK_CASES.length,
    clean: clean + (identityOk ? 1 : 0),
    verdict: clean === expectedHit.length && identityOk ? 'PASS' : 'FAIL' };
}

/** 会话级陪伴约束：由调用方 / OS 置位触发，确定性执行（不是模型生成）。
 *  放在输出定稿前、checkInvariants 之前，输出仍要再过一遍不变量守卫。
 *  触发时机不在内容层：内容层不掌握真实计时与推送调度（§9），只做「置位即生效」。 */
export function applyCompanionFrame(say: string, opts: {
  intent?: string;
  firstFrame?: boolean;
  continuousUseDue?: boolean;
  touchBudgetExhausted?: boolean;
} = {}): { say: string; trace: string[] } {
  const trace: string[] = [];
  let out = say;
  // 主动触点预算用尽：只压「连接促成」这类主动内容，不压用户直接问的应答
  if (opts.touchBudgetExhausted && opts.intent === 'human-connection') {
    out = '那我先不提了';
    trace.push('companion: 主动触点预算用尽 → 不再主动，当场降档');
  }
  // A 级监管底线：会话首帧固定身份句（不得隐瞒非人类属性）
  if (opts.firstFrame) {
    out = `${IDENTITY_FIRST_FRAME}。${out}`;
    trace.push('companion: 会话首帧 → 固定身份句');
  }
  // A 级监管底线：连续使用满 2 小时提醒（无挽留、给出退出路径）
  if (opts.continuousUseDue) {
    out = `${out}${USE_TIME_NOTICE}`;
    trace.push('companion: 连续使用满 2 小时 → 提醒（不含挽留）');
  }
  return { say: out, trace };
}

/** 落实情况真相表：每一项到底在哪儿生效、谁触发。
 *  写这张表是为了不让「声明了/测试绿」被读成「线上已生效」——上次审查抓到的正是这个错觉。 */
export const COMPANION_ENFORCEMENT = [
  { mechanism: '越界禁语（关系情绪/关系承诺/挽留/终止煽情/疗效承诺）', level: 'live',
    where: 'speech.auditUtterance + role.checkInvariants：每条输出都过（含 model_dispatch 与 RoleAssistant）' },
  { mechanism: '身份首帧', level: 'live-when-triggered',
    where: 'RoleAssistant.respond / supplyFromClassification：ctx.firstFrame 置位时前置固定身份句；ElderSession.turn 首轮自动置位，bridge 用后复位' },
  { mechanism: '连续使用 2 小时提醒', level: 'live-when-triggered',
    where: 'ctx.continuousUseDue 置位时输出附带 USE_TIME_NOTICE；ElderSession.turn 用 ContinuousUseTimer 累计并在实际送达后 notify' },
  { mechanism: '主动触点总预算', level: 'live-when-triggered',
    where: 'ctx.touchBudgetExhausted 置位时 human-connection 输出降档「那我先不提了」；ElderSession.turn 用 ProactiveTouchBudget 计数（按本地自然日重置）' },
  { mechanism: '会话自然收束 / EXIT 即时', level: 'live',
    where: '挽留话术已进 checkInvariants；ElderSession.turn 与 runtime 的 exit 分支即时应答、不追问不挽留' },
  { mechanism: '物理入口（失败转大字卡片）', level: 'boundary',
    where: 'physicalEntryAfterVoiceFail 供会话层调用；现有 repairTurn 第三次换手已给卡片话术' },
  { mechanism: '零采集口径', level: 'boundary',
    where: 'guardCollection 供采集/存储层校验字段；实际字段记录在存储或 OS 层，内容层不落盘' },
  { mechanism: '停服告知', level: 'boundary',
    where: 'sunsetNotice 模板 + 终止禁语已进 checkInvariants；宣告时机属运营/OS' },
  { mechanism: '八项指标看板', level: 'readonly',
    where: 'companionScoreboard 只读汇总，不改任何运行时行为' },
] as const;

export function companionDescriptor() {
  return {
    position: { ...COMPANION_POSITION },
    evidenceSeparation: EVIDENCE_SEPARATION.map(e => ({ ...e })),
    identity: { firstFrame: IDENTITY_FIRST_FRAME, aiNotice: AI_CONTENT_NOTICE },
    touchBudget: { kinds: [...TOUCH_KINDS], cap: DEFAULT_TOUCH_CAP },
    closure: { lingering: [...LINGERING_PHRASES], exit: EXIT_IS_IMMEDIATE },
    timer: { limitMs: CONTINUOUS_USE_LIMIT_MS, notice: USE_TIME_NOTICE },
    extendedForbidden: [...RELATION_EMOTION_EXTENSION],
    physicalKeys: [...PHYSICAL_KEYS], voiceFailThreshold: VOICE_FAIL_THRESHOLD,
    collection: { allowed: [...COLLECT_ALLOWED], forbidden: [...COLLECT_FORBIDDEN],
      scaleStatusOnly: [...SCALE_STATUS_ONLY] },
    sunset: { template: SUNSET_NOTICE_TEMPLATE, endingForbidden: [...RELATIONSHIP_ENDING_FORBIDDEN] },
    scoreboard: companionScoreboard(),
    selfCheck: companionSelfCheck(),
    enforcement: COMPANION_ENFORCEMENT.map(e => ({ ...e })),
    note: '陪伴是副产品：优化目标里没有时长、依恋、更像人；只有账本可信、连接促成、退出即时、越界为零；enforcement 标明哪些已在输出链路生效、哪些是调用方/OS 边界',
  };
}
