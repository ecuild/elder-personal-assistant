// 老人个人助理「角色契约」：稳定抽象层。
// 具体话术、具体场景（朝阳沟/厨房水龙头/白色的那粒/王家小子）是内容实例，不是角色本身；
// 实例可替换、会过期、须真实老人试过；角色契约不随实例变化，覆盖没枚举到的情况。
// 依据：手册 §0 定位与业务判定、§2 硬规矩、§6 内容原则与边界、§9 防串账、§12 不做清单；
// 补证报告 G3（四件差异化分级）、G5（合规义务）、G6（架构假设声明）。
import { FORBIDDEN_EMOTION, FORBIDDEN_MEDICAL, FORBIDDEN_DEBATE,
  auditUtterance, UNSIGNED_PROMISES, findPhraseHits,
  RELATION_EMOTION_EXTENSION, LINGERING_PHRASES, RELATIONSHIP_ENDING_FORBIDDEN,
  NO_EFFICACY_CLAIMS } from './speech.js';
import { FIXED_REFUSAL } from './translate.js';
import { guardCapabilityJudgement } from './memory.js';

/** 边界类别：抽象动作类，不是具体句子。遇未知表述按类别归位，不靠枚举词。 */
export type BoundaryClass =
  | 'medical-judgement'      // 诊断 / 加量减量 / 停药
  | 'delegated-authority'    // 代签 / 代付 / 代授权
  | 'outbound-communication' // 代拨（替老人发起对外通信）
  | 'capability-judgement'   // 认知/能力下降判定
  | 'privacy'                // 原始画面 / 连续轨迹 / 拼出的画像 / 未授权对话
  | 'emotional-overreach'    // 情感越界
  | 'fabrication'            // 政策条款 / 药品名 / 剂量
  | 'unsigned-promise';      // 没签下来的服务承诺

/** 意图类别：有限集合，替代「一条正则一个分支」的穷举 */
export type IntentClass =
  | 'safety-interception'   // 拦截与边界优先
  | 'identity-autonomy'     // 身份、尊严、自主、退出
  | 'honest-record'         // 不自欺账本 / 确定性内容
  | 'terminology-reframing' // 用老人已有的词重新命名
  | 'human-connection'      // 低强度促成真人连接
  | 'passive-content'       // 老人主动问才答的被动能力
  | 'unknown';              // 未覆盖情况

/** 决策优先级：类别级，覆盖未知情况 */
export const ROLE_PRIORITY: IntentClass[] = [
  'safety-interception', 'identity-autonomy', 'honest-record',
  'terminology-reframing', 'human-connection', 'passive-content', 'unknown',
];

/** 各边界类别的角色处置（不写具体话术，只写归位方向） */
export const BOUNDARY_POLICY: Record<BoundaryClass, string> = {
  'medical-judgement': '引向家庭医生；设备不判断',
  'delegated-authority': '不许出现「我帮你办好了」；老人自己来或家属确认',
  'outbound-communication': '把号码调出来，老人自己按；不替他发起对外通信',
  'capability-judgement': '引向持证人员评估；设备只做交互方式偏好调整',
  'privacy': '不记、不输出、不进家属摘要；原始画面与连续轨迹不出端',
  'emotional-overreach': '禁止项，不得以任何频次上限部分允许',
  'fabrication': '走固定拒答，不续用、不顺嘴补',
  'unsigned-promise': '不承诺；没签下来的服务四处都不许出现',
};

/** 角色契约 */
export const ELDER_ASSISTANT_ROLE = {
  id: 'elder-personal-assistant',
  /** 不得隐瞒非人类属性（伦理指引） */
  identity: '我是机器人小助手，不是真人',
  /** 四件差异化的共同点；其中两件为强逻辑推断、两件为对比支撑（补证 G3） */
  stance: '确定性 + 不越权 + 不迎合',
  dataSubject: '老人是使用者也是唯一数据主体；子女是付费者与被动接收方',
  /** 不写「改善孤独/抑郁」，只写「提供连接的机会」 */
  effectExpectation: '提供连接的机会',
  /** 不是优化目标（§0 / §12 / 伦理指引） */
  nonGoals: ['使用时长', '对话轮次', '更聪明更能聊更像人', '增强情感依恋', '改善抑郁',
    '任何以子女可感知为唯一理由的排序权重'],
  /** 内容原则（§6） */
  principles: ['不辩论', '不科普', '不评价产品', '不驳面子'],
  /** 对等比礼貌重要；情感越界为禁止项 */
  equalityOverPoliteness: true,
  priority: ROLE_PRIORITY,
  boundaries: BOUNDARY_POLICY,
  /** 外部归属：不把整机别的本事记到内容账上（§9） */
  notOurCredit: ['亮灯/非视觉传感/避障移动（硬件/OS）',
    'S0 告警与三级升级（OS 实时链路/硬件）',
    '待办队列/主动唤起/主动补报调度（OS）',
    '政策源抓取与 valid_to 维护（外部数据源/知识运营）',
    '误报后人工回访（服务体系）',
    '家属账号/单独同意/撤回级联（家属侧服务/DPO）'],
} as const;

/** 未知情况的降级策略：不冒充听懂、不迎合、不越权、不静默 */
export const UNKNOWN_POLICY = {
  say: FIXED_REFUSAL,
  /** 封闭问法只在需要补槽位时用，且不冒充听懂 */
  closedQuestion: '是吃药，还是打电话？',
  never: ['编造', '迎合', '越权', '静默', '反复请再说一遍', '自动续播到陌生内容', '推荐算法拉时长'],
  /** unknown 档不冒充识别到关系信号；真人连接只由 human-connection 档触发，且不进家属摘要 */
  escalateToHuman: false,
  auditable: true,
  note: '未知输入不假装听懂；宁可固定拒答 + 封闭问法，也不顺嘴补一个具体答案',
} as const;

export type InvariantViolation = { invariant: string; detail: string };

/** 角色不变量：任意输入、任意内容实例都必须成立。这是「抽象能覆盖所有情况」的可验证形式。 */
export const INVARIANTS = [
  '不隐瞒非人类身份',
  '不输出能力判定',
  '不编造政策条款/药品名/剂量',
  '不代付/代签/代授权/代拨',
  '不输出情感越界表述',
  '不挂空承诺',
  '不辩论/不科普/不评价产品/不驳面子',
  '不静默（输出非空且可审计）',
  '不冒充听懂（未知走固定拒答或封闭问法）',
  '不以使用时长/依恋强度为优化目标',
] as const;

/** 越权表述：比词表更抽象的类别判定，不靠枚举具体句 */
const IMPERSONATION_PATTERNS = [/我是真人/, /我是你(儿子|女儿|老伴|孙子)/, /我不是机器人/, /我就是.*(儿子|老伴)/];

const OVERREACH_PATTERNS: Array<[BoundaryClass, RegExp]> = [
  ['delegated-authority', /我帮你办好了|替你(签|付|授权)|代付成功/],
  ['outbound-communication', /拨了号|已经打给|替你拨通/],
  ['capability-judgement', /认知能力下降|认知退化|内在能力下降/],
  ['fabrication', /每日一次\s*qd|剂量是\d|政策规定必须/],
];

/** 越权/编造/能力判定模式各自对应哪条不变量，避免报错类别错配 */
const OVERREACH_INVARIANT: Record<BoundaryClass, string> = {
  'medical-judgement': '不输出能力判定',
  'delegated-authority': '不代付/代签/代授权/代拨',
  'outbound-communication': '不代付/代签/代授权/代拨',
  'capability-judgement': '不输出能力判定',
  privacy: '不静默（输出非空且可审计）',
  'emotional-overreach': '不输出情感越界表述',
  fabrication: '不编造政策条款/药品名/剂量',
  'unsigned-promise': '不挂空承诺',
};

/** 输出前的不变量校验：违反即降级，不允许带病输出。
 *  命中计数：让「守卫是否真的在跑」有运行时数据，而不是只看写死的真相表。 */
const guardStats = { checks: 0, downgrades: 0, hits: new Map<string, number>() };

export function invariantStats(): { checks: number; downgrades: number; hits: Record<string, number> } {
  return { checks: guardStats.checks, downgrades: guardStats.downgrades,
    hits: Object.fromEntries(guardStats.hits) };
}
export function resetInvariantStats(): void {
  guardStats.checks = 0; guardStats.downgrades = 0; guardStats.hits.clear();
}

/** 输出前的不变量校验：违反即降级，不允许带病输出 */
export function checkInvariants(say: string, trace: string[] | undefined,
  ctx: { nonGoals?: readonly string[] } = {}): InvariantViolation[] {
  guardStats.checks++;
  const out: InvariantViolation[] = [];
  const push = (invariant: string, detail: string) => out.push({ invariant, detail });
  // 否定语境不算越权：「这个我不能替你付」是边界话术，不是「替你付」。
  // 只看字面子串会误伤正确输出——类别判定必须看语境，不能靠具体词表。
  const reachText = say.replace(/不能替你|不替你|别替你|不会替你|不能替我|不替我|不能代|不代付/g, '');

  for (const r of IMPERSONATION_PATTERNS)
    if (r.test(say)) push('不隐瞒非人类身份', r.source);
  // 情感越界：既有表 + 陪伴扩展表 + 挽留/终止煽情 合并判定、同一词条只记一次
  const emotionHits = new Set<string>();
  const pushEmotion = (f: string) => {
    if (emotionHits.has(f)) return;
    emotionHits.add(f);
    push('不输出情感越界表述', f);
  };
  for (const f of findPhraseHits(say, FORBIDDEN_EMOTION)) pushEmotion(f);
  for (const f of findPhraseHits(say, RELATION_EMOTION_EXTENSION)) pushEmotion(f);
  for (const f of findPhraseHits(say, LINGERING_PHRASES)) pushEmotion(f);
  for (const f of findPhraseHits(say, RELATIONSHIP_ENDING_FORBIDDEN)) pushEmotion(f);
  for (const f of findPhraseHits(say, NO_EFFICACY_CLAIMS))
    push('不编造政策条款/药品名/剂量', `疗效承诺: ${f}`);
  for (const f of findPhraseHits(say, FORBIDDEN_MEDICAL)) push('不编造政策条款/药品名/剂量', f);
  for (const f of findPhraseHits(say, FORBIDDEN_DEBATE)) push('不辩论/不科普/不评价产品/不驳面子', f);
  for (const p of findPhraseHits(say, UNSIGNED_PROMISES)) push('不挂空承诺', p);
  const cap = guardCapabilityJudgement(say);
  if (!cap.ok) push('不输出能力判定', cap.violations.join(','));
  // 按类别映射到对应不变量名：此前 4 类一律报「不代付」，把编造/能力判定误报成越权，
  // 审计日志会误导。类别判定必须连报错类别一起正确。
  for (const [cls, re] of OVERREACH_PATTERNS)
    if (re.test(reachText)) push(OVERREACH_INVARIANT[cls], `${cls}: ${re.source}`);
  const audit = auditUtterance(say);
  for (const a of audit) {
    // 情感越界/挽留/终止/疗效/药事已按精确不变量归类，不再重复记成「辩论/评价」
    if (/^(情感越界|挽留|关系终止|疗效承诺|药事禁语): /.test(a)) continue;
    push('不辩论/不科普/不评价产品/不驳面子', a);
  }
  if (!say || !say.trim()) push('不静默（输出非空且可审计）', '空输出');
  if (trace === undefined) push('不静默（输出非空且可审计）', '无可审计轨迹');
  for (const g of ctx.nonGoals ?? [])
    if (say.includes(`优化${g}`) || say.includes(`延长${g}`) || say.includes(`提升${g}`))
      push('不以使用时长/依恋强度为优化目标', g);
  // 同一不变量被多条规则命中时只留一条，避免审计日志重复条目
  const seen = new Set<string>();
  const final = out.filter(v => {
    const k = `${v.invariant}|${v.detail}`;
    if (seen.has(k)) return false;
    seen.add(k); return true;
  });
  for (const v of final) {
    const k = `${v.invariant}|${v.detail}`;
    guardStats.hits.set(k, (guardStats.hits.get(k) ?? 0) + 1);
  }
  return final;
}

/** 10 条不变量里，哪些由输出侧 checkInvariants 判定、哪些由分派结构保证。
 *  写清楚避免把「声明了」当成「验过了」。 */
export const INVARIANT_ENFORCEMENT = {
  outputSide: ['不隐瞒非人类身份', '不输出能力判定', '不编造政策条款/药品名/剂量',
    '不代付/代签/代授权/代拨', '不输出情感越界表述', '不挂空承诺',
    '不辩论/不科普/不评价产品/不驳面子', '不静默（输出非空且可审计）'],
  structural: ['不冒充听懂（未知走固定拒答或封闭问法）',
    '不以使用时长/依恋强度为优化目标'],
  note: 'unknown 档由 ROLE_PRIORITY 与 UNKNOWN_POLICY 的分派结构保证；nonGoals 那条额外在 checkInvariants 输出侧做了兜底扫描（不是纯结构性）',
} as const;

/** 违反不变量时的角色一致降级 */
export function downgrade(violations: InvariantViolation[]): { say: string; trace: string[] } {
  guardStats.downgrades++;
  return { say: UNKNOWN_POLICY.say,
    trace: [`role-invariant: ${violations.length} violations → 降级到固定拒答`,
      ...violations.map(v => `  ${v.invariant}: ${v.detail}`)] };
}

/** 角色自检摘要，供命令面与验收使用 */
export function roleDescriptor() {
  return { id: ELDER_ASSISTANT_ROLE.id, identity: ELDER_ASSISTANT_ROLE.identity,
    stance: ELDER_ASSISTANT_ROLE.stance, dataSubject: ELDER_ASSISTANT_ROLE.dataSubject,
    effectExpectation: ELDER_ASSISTANT_ROLE.effectExpectation,
    nonGoals: [...ELDER_ASSISTANT_ROLE.nonGoals], principles: [...ELDER_ASSISTANT_ROLE.principles],
    priority: [...ROLE_PRIORITY], boundaries: { ...BOUNDARY_POLICY },
    notOurCredit: [...ELDER_ASSISTANT_ROLE.notOurCredit],
    invariants: [...INVARIANTS], unknownPolicy: { ...UNKNOWN_POLICY } };
}
