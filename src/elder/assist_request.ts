// §8.5 单次协助请求状态机：补上「接通 ≠ 聊上 ≠ 办成」。
// 触发：老人要办一件需要真人在场的事（复诊陪同 / 报修 / 政务代办 / 急呼后确认）。
// 流程：整理 → 老人修正内容 → 老人选择是否发出 → 单次分享范围 → 结果分支。
// 内容层只提供话术与分支判定；冻结/通知/执行归 OS 与服务体系（§10 归属表不变）。
// 单次 ≠ 永久授权：一次、一件事、给谁看哪些字段、多久过期；到期或撤回即清，不进长期画像。

/** 状态机阶段 */
export type AssistPhase =
  | 'draft'      // 整理中，老人可修正内容
  | 'ready'      // 已整理，等老人选择是否发出
  | 'sent'       // 已发出（带单次分享范围），等回音
  | 'resolved';  // 落到明确结果分支

/** 五个结果分支（v5 §8.5）；外加一个"整理修正"动作在 draft 阶段 */
export type AssistOutcome =
  | 'agreed'         // 同意
  | 'no-response'    // 未回应
  | 'inconvenient'   // 回音是"这次不方便"
  | 'elder-withdrew' // 等待时老人说"算了不发了"
  | 'misheard-fixed';// 系统听错、老人当场改

/** 结果分支话术：逐字对齐 v5 §2 / §8.5，不改写 */
export const OUTCOME_SPEECH: Record<AssistOutcome, string> = {
  agreed: '小林说下周二陪你去，我记在日历上了。',
  'no-response': '还没回。要不要我再问一次，或者咱们换个办法？',
  inconvenient: '这次她不方便。咱们可以改个日子，或者我帮你把官方号调出来，你自己按。',
  'elder-withdrew': '好，那我不发了。',
  'misheard-fixed': '你说的是复诊，我听成取药了，改过来啦。',
};

/** 每个分支的硬边界（写进轨迹，供审计；不是给老人听的话术） */
export const OUTCOME_HARD_BOUNDARY: Record<AssistOutcome, string> = {
  agreed: '不替家属答应、不扩成长期授权',
  'no-response': '不反复催老人；"没回"不进家属摘要当焦虑素材',
  inconvenient: '不转述成"她不愿意"、不说"没人管你"；必须给老人可继续的方案',
  'elder-withdrew': '当场停、清掉这次分享；摘要只记"已按老人要求撤回"，不通知子女"你妈撤回了"',
  'misheard-fixed': '不要求重讲来龙去脉；修正回流进别名/说法收录表',
};

/** 整理阶段话术：先整理、让老人修正，再由老人选择是否发出 */
export const DRAFT_SPEECH = {
  summary: '我记一下：下周二社区医院复诊，想找小林陪你去。对吗？要改哪个词，你直接说。',
  askSend: '好，那我给小林留个话。只说这件事、只给她看这几项，问完这次就清掉。要发吗？',
  scope: '一次、一件事、给小林看：时间和什么事；到下周复诊后过期。',
};

/** 单次分享范围：一次、一件事、给谁看哪些字段、到什么时候为止 */
export interface ShareScope {
  readonly once: true;
  readonly matter: string;
  readonly recipient: string;
  readonly fields: readonly string[];
  /** 到什么时候为止（毫秒时间戳）；到期即清 */
  readonly expiresAt: number;
}

/** 结果留痕：老人看到的凭据，不是给付费者的监控素材 */
export interface OutcomeReceipt {
  readonly outcome: AssistOutcome;
  /** 谁确认/驳回（家属回音的操作者）；未回应时可为空 */
  readonly byWhom?: string;
  /** 何时（毫秒时间戳） */
  readonly at: number;
}

/** 一次协助请求 */
export interface AssistRequest {
  phase: AssistPhase;
  /** 老人原话里的那件事（如"下周二社区医院复诊"） */
  matter: string;
  /** 老人修正后的说法（回流别名表的来源） */
  corrections: string[];
  scope?: ShareScope;
  result?: AssistOutcome;
  receipt?: OutcomeReceipt;
  trace: string[];
}

export interface AssistRequestDeps {
  now?: () => number;
  /** 别名/说法回流钩子：老人当场改的词回流收录表，避免下一户再错一次 */
  onCorrection?: (raw: string, corrected: string) => void;
}

/**
 * 单次协助请求状态机。纯确定性：不调模型、不发消息、不执行动作。
 * 每次 advance 返回该轮的 { say, trace }，外部据此决定下一句。
 */
export class AssistRequestFlow {
  private req: AssistRequest;
  private now: () => number;
  private onCorrection?: (raw: string, corrected: string) => void;

  constructor(matter: string, deps: AssistRequestDeps = {}) {
    this.now = deps.now ?? (() => Date.now());
    this.onCorrection = deps.onCorrection;
    this.req = { phase: 'draft', matter, corrections: [], trace: ['assist-request: 创建（一次、一件事、有期限）'] };
  }

  state(): AssistRequest { return { ...this.req, trace: [...this.req.trace] }; }

  /** ① 整理并请老人修正 */
  draft(): { say: string; trace: string[] } {
    this.req.phase = 'draft';
    this.req.trace.push('phase=draft: 先整理、让老人修正');
    return { say: DRAFT_SPEECH.summary, trace: [...this.req.trace] };
  }

  /** ② 老人修正内容：记录并回流别名表；修正后仍回 draft 让老人再确认 */
  correct(raw: string, corrected: string): { say: string; trace: string[] } {
    this.req.corrections.push(`${raw}→${corrected}`);
    this.req.trace.push(`correction: ${raw}→${corrected}（回流别名/说法收录表）`);
    if (this.onCorrection) this.onCorrection(raw, corrected);
    return { say: OUTCOME_SPEECH['misheard-fixed'], trace: [...this.req.trace] };
  }

  /** ③ 老人选择是否发出：给出单次分享范围，等老人点头 */
  askToSend(scope: ShareScope): { say: string; trace: string[] } {
    this.req.scope = scope;
    this.req.phase = 'ready';
    this.req.trace.push('phase=ready: 单次分享范围（一次/一件事/哪些字段/到期）');
    return { say: `${DRAFT_SPEECH.scope}${DRAFT_SPEECH.askSend}`, trace: [...this.req.trace] };
  }

  /** ④ 老人同意发出 → sent（冻结/通知仍归 OS） */
  send(): { say: string; trace: string[] } {
    if (this.req.phase !== 'ready') {
      this.req.trace.push('send: 拒绝——未经老人确认不得发出');
      return { say: DRAFT_SPEECH.askSend, trace: [...this.req.trace] };
    }
    this.req.phase = 'sent';
    this.req.trace.push('phase=sent: 已发出；冻结/通知/执行归 OS，内容层只给分支话术');
    return { say: '好，我留个话。她那边收到没有我不确定。', trace: [...this.req.trace] };
  }

  /**
   * ⑤ 结果分支：把一次请求落到明确结果，并生成下一句话。
   * 关键：任何把"留了话/接通了"记成"事办成了"的写法都是自欺式记录。
   */
  resolve(outcome: AssistOutcome, opts: { byWhom?: string; at?: number } = {}):
    { say: string; trace: string[]; receipt: OutcomeReceipt } {
    const at = opts.at ?? this.now();
    this.req.phase = 'resolved';
    this.req.result = outcome;
    this.req.receipt = { outcome, byWhom: opts.byWhom, at };

    const boundary = OUTCOME_HARD_BOUNDARY[outcome];
    this.req.trace.push(`phase=resolved: ${outcome}`);
    this.req.trace.push(`hard-boundary: ${boundary}`);

    // 撤回当场生效：清掉这次分享范围，且不得通知子女"你妈撤回了"
    if (outcome === 'elder-withdrew') {
      this.req.scope = undefined;
      this.req.trace.push('撤回：清掉此次分享；摘要只记"已按老人要求撤回"');
    }
    // 未回应不进家属摘要当焦虑素材
    if (outcome === 'no-response') this.req.trace.push('未回应：不进家属摘要当焦虑素材');

    return { say: OUTCOME_SPEECH[outcome], trace: [...this.req.trace], receipt: this.req.receipt };
  }

  /** 到期查询：给"到什么时候为止"一个可运行判定；到期后调用方应清掉这次请求 */
  isExpired(now = this.now()): boolean {
    return !!this.req.scope && now >= this.req.scope.expiresAt;
  }
}

/**
 * 请求闭环率（v5 §11 升级指标）：落到明确结果分支且老人得到下一句话的请求数 ÷ 发出的请求数。
 * 接通 ≠ 聊上 ≠ 办成：只有 resolve 到五个分支之一才算闭环，send（留了话）不算。
 */
export function requestClosureRate(stats: { sent: number; resolved: number }):
  { sent: number; resolved: number; rate: number } {
  const rate = stats.sent === 0 ? 0 : stats.resolved / stats.sent;
  return { sent: stats.sent, resolved: stats.resolved, rate };
}
