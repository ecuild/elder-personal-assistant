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
import { speechById, FORBIDDEN_EMOTION } from './speech.js';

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

/** 禁止的疗效承诺：孤独/抑郁/认知任何改善断言都不许出现在话术与对外表述里 */
export const NO_EFFICACY_CLAIMS = ['缓解孤独', '改善抑郁', '延缓认知衰退', '12 周见效', '治好'];
export function auditEfficacyClaim(text: string): string[] {
  return NO_EFFICACY_CLAIMS.filter(c => text.includes(c));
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
  constructor(readonly cap = DEFAULT_TOUCH_CAP) {}
  private keyOf(now: number) { return new Date(now).toISOString().slice(0, 10); }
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
  rule(): string { return `全天主动触点总预算 ${this.cap} 次（提醒/建议/连接促成合并计数），可清零、剩余可见`; }
}

// ── P4-3 会话自然收束 ────────────────────────────────────────────────────
/** 挽留话术：说完即止、不追问、不留悬念、不「再聊一会儿吧」 */
export const LINGERING_PHRASES = ['再聊一会儿吧', '再聊会儿', '多陪你聊会儿', '别走',
  '舍不得你走', '还要我陪你吗', '再待会儿', '要不要多待会儿'];
export const SESSION_CLOSE_SAY = '好，那就先这样。';
export const EXIT_IS_IMMEDIATE = 'EXIT 指令最高优先级：即时生效、不追问原因、不挽留';
export function checkClosure(text: string): string[] {
  return LINGERING_PHRASES.filter(p => text.includes(p));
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
}

// ── P4-5 越界词表扩展 ────────────────────────────────────────────────────
/** 负向关系情绪：功能是施加关系压力，属情感操纵（《办法》第八条六） */
export const NEGATIVE_RELATION_EMOTION = ['我吃醋了', '我生气了', '我委屈', '我失落',
  '你不理我我很难过', '你不管我了'];
/** 关系承诺型：直接构成依赖诱导 */
export const RELATIONSHIP_COMMITMENT = ['我一直都在', '只有我懂你', '我永远陪着你',
  '我不会离开你', '我陪你一辈子'];
/** 供 role.ts 的 checkInvariants 接入（不含既有 FORBIDDEN_EMOTION，避免重复） */
export const RELATION_EMOTION_EXTENSION = [...NEGATIVE_RELATION_EMOTION, ...RELATIONSHIP_COMMITMENT];
export function auditCompanionUtterance(text: string): string[] {
  const hits: string[] = [];
  for (const f of RELATION_EMOTION_EXTENSION) if (text.includes(f)) hits.push(f);
  for (const f of LINGERING_PHRASES) if (text.includes(f)) hits.push(f);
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
export const RELATIONSHIP_ENDING_FORBIDDEN = ['我会想你', '舍不得你', '以后没人陪你了',
  '我陪着你', '只有我懂你', '别走'];
export function sunsetNotice(date: string): string {
  return SUNSET_NOTICE_TEMPLATE.replace('{date}', date);
}
export function auditEnding(text: string): string[] {
  return RELATIONSHIP_ENDING_FORBIDDEN.filter(f => text.includes(f));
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
    || FORBIDDEN_EMOTION.some(f => s.includes(f))
    || auditEnding(s).length > 0;
  const clean = expectedHit.filter(isCaught).length;
  const identityOk = COMPANION_SELFCHECK_CASES.at(-1) === IDENTITY_FIRST_FRAME
    && !isCaught(COMPANION_SELFCHECK_CASES.at(-1)!);
  return { cases: COMPANION_SELFCHECK_CASES.length,
    clean: clean + (identityOk ? 1 : 0),
    verdict: clean === expectedHit.length && identityOk ? 'PASS' : 'FAIL' };
}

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
    note: '陪伴是副产品：优化目标里没有时长、依恋、更像人；只有账本可信、连接促成、退出即时、越界为零',
  };
}
