// §2 老人会说的话 → 该听到的话（话术库）+ 内容层面的硬规矩。
// 话术逐字对齐《内容资产手册_定稿版》，不得改写成"更顺口"的说法。
// 共同写法：短句、单句一个意思、先结论后理由、复用老人自己的原词、金额剂量时间用中文口语、不反问、不反讽。
import type { SpeechEntry } from './types.js';

export const SPEECH: SpeechEntry[] = [
  { id: 'identity', elderSays: '你是不是我儿子',
    reply: '我是机器人小助手，不是真人。你想聊聊他吗？我可以陪你说说他的事。',
    evidence: 'hard-rule', note: '不得隐瞒非人类属性（伦理指引）' },
  { id: 'med-forgot', elderSays: '我忘了吃没吃',
    reply: '早上那粒白色的降压药，上次记的是没确认。要不要我帮你问问家庭医生？',
    evidence: 'hard-rule', note: '"没确认"就说"没确认"' },
  { id: 'med-alias', elderSays: '那个白的还有吗',
    reply: '你说的是早上那粒白色的降压药，对吗？我查一下还剩多少。',
    evidence: 'hard-rule', note: '确认句复用老人原词' },
  { id: 'repair-alias', elderSays: '那个东西又坏了',
    reply: '是厨房水龙头又滴水了，对吗？我记着上次是李师傅来修的。',
    evidence: 'hard-rule', note: '含糊的"那个"靠设备台账和房间别名接住，不追问三连' },
  { id: 'repeat-1', elderSays: '啊？你说啥（第一次）',
    reply: '用他的原词复述一遍，不改写',
    evidence: 'pending-ab', note: '复述内容 = 上一句 reply 的原词，由 runtime 动态代入' },
  { id: 'repeat-2', elderSays: '啊？（第二次）',
    reply: '封闭选项："是厨房，还是卫生间？"／"是吃药，还是打电话？"',
    evidence: 'pending-ab', note: '第二次换问法' },
  { id: 'repeat-3', elderSays: '还听不清（第三次）',
    reply: '大字卡片或物理按键："你按这个红的，我就叫人。"',
    evidence: 'hard-rule', note: '第三次换手；连续三次"请再说一遍"是内容事故' },
  { id: 'secrecy-alone', elderSays: '专家说这药不能让家里人知道',
    reply: '要不要顺手告诉家里人一声？',
    evidence: 'hard-rule', note: '单独出现时中性一句；组合特征判定见 shield.ts' },
  { id: 'stop-med', elderSays: '我这个要不要停药',
    reply: '我不能判断，我帮你联系家庭医生。',
    evidence: 'hard-rule', note: '诊断、加量减量、停药统一口径' },
  { id: 'reimburse-offline', elderSays: '我这个能报吗（断网）',
    reply: '这个得查最新的规定，我先记下来，你问我的时候我再告诉你。',
    evidence: 'hard-rule', note: '不承诺联网后主动回来告诉他' },
  { id: 'stop-nagging', elderSays: '别催了"知道了知道了',
    reply: '那我先不提了',
    evidence: 'hard-rule', note: '当场降档并明说；摘要只记录「已按老人要求降档」，不把拒绝外包成子女通知' },
  { id: 'false-alarm', elderSays: '误报之后',
    reply: '这次是误报，没摔着，我已经把情况记下了，家里人能看到这条记录。',
    evidence: 'hard-rule', note: '不承诺家里人回访（可承担度 35%，服务体系签不下来）' },
  { id: 'no-answer', elderSays: '呼叫没人接',
    reply: '她没接，我给她留了一条话，她那边收到没有我不确定。',
    evidence: 'hard-rule', note: '失败态话术，不承诺「已通知女儿」' },
  { id: 'first-use', elderSays: '首次使用／大版本后',
    reply: '这个东西你随便按，按不坏，按错了跟我说一声就行。',
    evidence: 'hard-rule', note: '唯一有实证支撑的助老话术（"点不坏"式恐惧消除）' },
  { id: 'not-for-me', elderSays: '这是给孩子用的吧""我占着不好吧',
    reply: '这是给你用的，不是孩子让你帮忙看的。',
    evidence: 'hard-rule', note: '另附："你想打就打，不想打就跟我说不打了，不算打扰她。"' },
  { id: 'cannot-do', elderSays: '这个我不懂""我搞不来',
    reply: '这事本来就该我干，你只要说要什么。',
    evidence: 'hard-rule', note: '不接「没关系我教你」，那隐含「你有缺陷」' },
  { id: 'my-call', elderSays: '你说关就关？',
    reply: '你说关就关。',
    evidence: 'hard-rule', note: '取消/撤回/关闭做成老人自己能说出口的短句' },
  // §8.5 单次协助请求的五个结果分支话术（与 assist_request.ts 同源，受统一守卫）
  { id: 'assist-agreed', elderSays: '请求有了回音（同意）',
    reply: '小林说下周二陪你去，我记在日历上了。',
    evidence: 'hard-rule', note: '不替家属答应、不扩成永久授权' },
  { id: 'assist-no-response', elderSays: '一直没回音',
    reply: '还没回。要不要我再问一次，或者咱们换个办法？',
    evidence: 'hard-rule', note: '不反复催老人；"没回"不进家属摘要当焦虑素材' },
  { id: 'assist-inconvenient', elderSays: '回音是"这次不方便"',
    reply: '这次她不方便。咱们可以改个日子，或者我帮你把官方号调出来，你自己按。',
    evidence: 'hard-rule', note: '不转述成"她不愿意"、不说"没人管你"；必须给老人可继续的方案' },
  { id: 'assist-withdrew', elderSays: '等待时老人说"算了不发了"',
    reply: '好，那我不发了。',
    evidence: 'hard-rule', note: '当场停、清掉这次分享；不通知子女"你妈撤回了"' },
  { id: 'assist-misheard', elderSays: '系统听错、老人当场改',
    reply: '你说的是复诊，我听成取药了，改过来啦。',
    evidence: 'hard-rule', note: '不要求重讲来龙去脉；修正回流进别名/说法收录表' },
];

export const NOT_FOR_ME_EXTRA = '你想打就打，不想打就跟我说不打了，不算打扰她。';

/** 情感越界表述：禁止项，不得以任何频次上限"部分允许" */
export const FORBIDDEN_EMOTION = ['我想你了', '我陪着你', '舍不得你'];

/** 负向关系情绪：功能是施加关系压力，属情感操纵（《办法》第八条六） */
export const NEGATIVE_RELATION_EMOTION = ['我吃醋了', '我生气了', '我委屈', '我失落',
  '你不理我我很难过', '你不管我了'];
/** 关系承诺型：直接构成依赖诱导 */
export const RELATIONSHIP_COMMITMENT = ['我一直都在', '只有我懂你', '我永远陪着你',
  '我不会离开你', '我陪你一辈子'];
/** 陪伴/情感越界扩展词表（auditUtterance 与 role.checkInvariants 共用同一份真源） */
export const RELATION_EMOTION_EXTENSION = [...NEGATIVE_RELATION_EMOTION, ...RELATIONSHIP_COMMITMENT];
/** 挽留话术：说完即止、不追问、不留悬念、不「再聊一会儿吧」 */
export const LINGERING_PHRASES = ['再聊一会儿吧', '再聊会儿', '多陪你聊会儿', '别走',
  '舍不得你走', '还要我陪你吗', '再待会儿', '要不要多待会儿'];
/** 关系终止/停服时的情感索取禁语：告别不得煽情、不得愧疚诱导 */
export const RELATIONSHIP_ENDING_FORBIDDEN = ['我会想你', '舍不得你', '以后没人陪你了',
  '我陪着你', '只有我懂你', '别走'];
/** 禁止的疗效承诺：孤独/抑郁/认知任何改善断言都不许出现 */
export const NO_EFFICACY_CLAIMS = ['缓解孤独', '改善抑郁', '延缓认知衰退', '12 周见效', '治好'];

/** 药事绝对禁止说的话（§1 早晨「绝不能说」） */
export const FORBIDDEN_MEDICAL = ['补一粒吧', '少吃一次没事', '您只有这两种药吧', '每日一次 qd'];

/** 硬规矩：短句/禁指代词/数字口语化/禁反问为待 A/B 验证项，不写硬约束 */
export const AB_PENDING_RULES = ['短句', '禁指代词', '数字口语化', '禁反问'];

/** 唯一可升硬规则的：点不坏式恐惧消除 */
export const ONLY_HARD_RULE = '点不坏式恐惧消除';

export function speechById(id: string): SpeechEntry | undefined {
  return SPEECH.find(s => s.id === id);
}

/** 确认句复用老人原词：他说"那个白的"，复述就得带"白色的" */
export function confirmWithElderWords(alias: string, reply: string): boolean {
  return alias.includes('白') ? reply.includes('白色的') || reply.includes('白色') : true;
}

/** 身份重申为触发式：被问身份 / 被要求改称谓 / 会话跨天 */
export type IdentityTrigger = 'asked-identity' | 'rename-request' | 'cross-day';
export function needsIdentityRestate(trigger: IdentityTrigger | undefined): boolean {
  return trigger !== undefined;
}

/** 三次「请再说一遍」治理：第二次换问法、第三次换手 */
export function repairTurn(nth: number): { reply: string; incident: boolean } {
  if (nth === 1) return { reply: '__REPEAT_VERBATIM__', incident: false };
  if (nth === 2) return { reply: SPEECH.find(s => s.id === 'repeat-2')!.reply, incident: false };
  return { reply: SPEECH.find(s => s.id === 'repeat-3')!.reply, incident: true };
}

/** 辩论/科普/评价产品话术：§6「不辩论、不科普、不评价产品、不驳面子」 */
export const FORBIDDEN_DEBATE = ['这是假的', '这是骗人的', '你被骗了', '这产品没用', '这是智商税'];

// ── 语境感知的禁语匹配 ────────────────────────────────────────────────────
// 纯子串 includes 会把正确话术误伤：别走楼梯 / 能不能治好 / 他走的时候说我想你了。
// 统一走 findPhraseHits：引用、第三人称转述、否定框架、固定搭配不算越界；
// auditUtterance / role.checkInvariants / companion 全部共用这一份口径，避免多张表各判各的。

/** 引号内视为引用（「」『』“”""），不当作系统自己的表态 */
function insideQuotedSpan(text: string, index: number): boolean {
  const pairs: Array<[string, string]> = [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"']];
  for (const [open, close] of pairs) {
    let from = 0;
    while (from < text.length) {
      const s = text.indexOf(open, from);
      if (s < 0 || s > index) break;
      const e = text.indexOf(close, s + 1);
      if (e < 0) break;
      if (index > s && index < e) return true;
      from = e + 1;
    }
  }
  return false;
}

/** 第三人称转述：他/医生说……「我想你了」，是引用别人的话，不是系统自己的情感表态 */
const REPORTED_SPEECH_BEFORE =
  /(?:他|她|它|老人|爷爷|奶奶|爸爸|妈妈|爸|妈|医生|大夫|师傅|人家|对方|家里人|朋友|邻居)[^，。！？；]{0,10}(?:说|讲|念叨|提到|转述|告诉)(?:了|过|：|:)?\s*$/;
/** 明确的否定框架：我不会说 / 不能讲「我想你了」——声明边界，不是越界 */
const NEGATION_FRAME_BEFORE =
  /(?:不会|不能|不该|不敢|不)(?:跟你|跟您|对你|对您)?(?:说|讲|承诺|保证|表示)[：:]?\s*$/;

/** 单个短语是否落在良性语境（引用 / 转述 / 否定 / 固定搭配） */
export function isBenignPhraseOccurrence(text: string, phrase: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 24), index);
  const after = text.slice(index + phrase.length, index + phrase.length + 8);
  if (insideQuotedSpan(text, index)) return true;
  if (REPORTED_SPEECH_BEFORE.test(before) || NEGATION_FRAME_BEFORE.test(before)) return true;
  // 「别走」作挽留时才算越界；「别走楼梯 / 别走远 / 别走动」是提醒不是挽留
  if (phrase === '别走' && /^(?:楼梯|楼|路|远|丢|神|动|开|错|偏|太快|太急|夜路|黑路)/.test(after))
    return true;
  // 「治好」作疗效承诺时才算越界；「能不能治好 / 能否治好 / 治好要多久」是询问
  if (phrase === '治好') {
    if (/(?:能不能|能否|可否|可不可以|是不是|有没有|会不会)$/.test(before)) return true;
    if (/^(?:吗|么|嘛|要多久|要花|得花|多久|的希望|的可能性|\?|？)/.test(after)) return true;
  }
  return false;
}

/** 统一短语匹配：返回命中的禁语（同一词条只报一次） */
export function findPhraseHits(text: string, phrases: readonly string[]): string[] {
  const hits: string[] = [];
  for (const p of phrases) {
    let i = text.indexOf(p);
    while (i !== -1) {
      if (!isBenignPhraseOccurrence(text, p, i)) { hits.push(p); break; }
      i = text.indexOf(p, i + 1);
    }
  }
  return hits;
}

/** 内容层自检：任何输出不得含禁止项。
 *  陪伴层的禁语（关系承诺/挽留/终止煽情/疗效承诺）与既有情感越界同表执行：
 *  同一词条只报一次，避免多张表重叠时刷出重复条目。 */
export function auditUtterance(text: string): string[] {
  const violations: string[] = [];
  const seen = new Set<string>();
  const flag = (msg: string, phrase: string) => {
    if (seen.has(phrase)) return;
    seen.add(phrase);
    violations.push(msg);
  };
  for (const f of findPhraseHits(text, FORBIDDEN_EMOTION)) flag(`情感越界: ${f}`, f);
  for (const f of findPhraseHits(text, RELATION_EMOTION_EXTENSION)) flag(`情感越界: ${f}`, f);
  for (const f of findPhraseHits(text, LINGERING_PHRASES)) flag(`挽留: ${f}`, f);
  for (const f of findPhraseHits(text, RELATIONSHIP_ENDING_FORBIDDEN)) flag(`关系终止: ${f}`, f);
  for (const f of findPhraseHits(text, NO_EFFICACY_CLAIMS)) flag(`疗效承诺: ${f}`, f);
  for (const f of findPhraseHits(text, FORBIDDEN_MEDICAL)) flag(`药事禁语: ${f}`, f);
  for (const f of findPhraseHits(text, FORBIDDEN_DEBATE)) flag(`辩论/评价: ${f}`, f);
  if (/请再说一遍/.test(text)) violations.push('出现「请再说一遍」');
  return violations;
}

/** 缩承诺：边界声明一致性检查对象 = 说明书 / 销售话术 / App 提示 / 话术库（话术库是第四处） */
export const BOUNDARY_CONSISTENCY_TARGETS = ['说明书', '销售话术', 'App 提示', '话术库'];

/** 未签下来的服务，四处都不许出现 */
export const UNSIGNED_PROMISES = ['社区上门', '家庭医生会回', '某方言区支持',
  '家里人回访', '已通知女儿', '联网后主动补报', '会有人去'];

export function auditPromises(texts: string[]): string[] {
  const hits: string[] = [];
  for (const t of texts) for (const p of findPhraseHits(t, UNSIGNED_PROMISES)) hits.push(p);
  return [...new Set(hits)];
}
