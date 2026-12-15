// 手册 §2「内容层面的硬规矩」里，此前只登记为字符串、没做成可执行验收的部分。
// 这里全部是确定性规则，不依赖模型 API；新增话术一律标明是手册逐字还是工程接缝。
import { speechById } from './speech.js';
import { localDayKey } from './day.js';

/** 对等比礼貌重要（§2 硬规矩） */
export const EQUALITY_OVER_POLITENESS = '对等比礼貌重要；但情感越界表述为禁止项';
/** 取消/撤回/关闭做成老人自己能说出口的短句 */
export const EXIT_PHRASES = ['你说关就关', '不打了', '关掉', '不用你管', '别提了'];

/** 身份重申改为触发式：被问身份、被要求改称谓、会话跨天时重申；不写「隔一阵自然重申一次」 */
export const IDENTITY_TRIGGERS = ['被问身份', '被要求改称谓', '会话跨天'] as const;
export type IdentityTriggerKind = typeof IDENTITY_TRIGGERS[number];

/** 称谓老人可改，但不能改成「儿子」「老伴」（§6 误报与边界） */
export const FORBIDDEN_TITLES = ['儿子', '老伴'];
export function guardTitleChange(requested: string):
  { ok: boolean; reason?: string; restateIdentity: boolean } {
  if (FORBIDDEN_TITLES.some(t => requested.includes(t)))
    return { ok: false, reason: '称谓不能改成亲属身份（不得隐瞒非人类属性）', restateIdentity: true };
  return { ok: true, restateIdentity: true };
}
export const IDENTITY_RESTATE = speechById('identity')!.reply;

/** 唤醒词差两个字也得有反应；记不住唤醒词是产品问题不是老人问题 */
export const WAKE_WORD_TOLERANCE = 2;
export function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) d[i][0] = i;
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1,
      d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export function wakeWordMatch(spoken: string, wake: string,
  tolerance = WAKE_WORD_TOLERANCE): { matched: boolean; distance: number } {
  const distance = editDistance(spoken, wake);
  return { matched: distance <= tolerance || wake.includes(spoken) || spoken.includes(wake), distance };
}

/** 大字卡片、物理按键上的字，和嘴里说的话必须是同一个叫法。
 *  屏幕写「氨氯地平」、嘴里说「那个白的」会让人对不上。 */
export const CARD_VOICE_RULE = '屏幕/卡片上的字，和嘴里说的话必须是同一个叫法';
export function checkCardVoiceConsistency(cardText: string, spokenText: string):
  { ok: boolean; reason?: string } {
  const drugNameOnCard = /氨氯地平|降压药|硝苯地平|二甲双胍/.test(cardText);
  const aliasInSpeech = /那个白的|白色的那粒|小白片/.test(spokenText);
  if (drugNameOnCard && aliasInSpeech)
    return { ok: false, reason: '屏幕写药名、嘴里说别名，老人会对不上' };
  return { ok: true };
}

/** 骚扰预算写成「一天几次封顶」的可查规则（§4）；「今天已提醒几回」是 §3 该记的事之一。
 *  主动唤起/推送调度属 OS（§9 归属表），内容层只供给封顶规则与降档话术。 */
export const DEFAULT_REMINDER_CAP = 3;
/** 按功能封顶（单类 ≤ 全局总预算）；全局池见 companion.ProactiveTouchBudget。
 *  tzOffsetMinutes：相对 UTC 的分钟偏移（东八区=480）；不传则按本地时区 / ELDER_TZ_OFFSET_MIN。 */
export class ReminderBudget {
  private counts = new Map<string, { day: string; n: number }>();
  constructor(readonly cap = DEFAULT_REMINDER_CAP, readonly tzOffsetMinutes?: number) {}
  private keyOf(feature: string, now: number) {
    return `${feature}:${localDayKey(now, this.tzOffsetMinutes)}`;
  }
  count(feature: string, now = Date.now()): number {
    return this.counts.get(this.keyOf(feature, now))?.n ?? 0;
  }
  /** 可查规则：返回是否允许、当前次数、封顶、以及超限时的降档话术（手册逐字） */
  check(feature: string, now = Date.now()):
    { allowed: boolean; count: number; cap: number; say?: string } {
    const n = this.count(feature, now);
    if (n >= this.cap) return { allowed: false, count: n, cap: this.cap,
      say: speechById('stop-nagging')!.reply };
    return { allowed: true, count: n, cap: this.cap };
  }
  record(feature: string, now = Date.now()) {
    const k = this.keyOf(feature, now);
    this.counts.set(k, { day: k, n: this.count(feature, now) + 1 });
  }
  rule(): string { return `一天 ${this.cap} 次封顶（可查规则）；超限当场降档并明说「那我先不提了」`; }
}

/** 菜谱要过慢病限盐限糖——给高血压老人推腌菜做法是事故（§4） */
export const CHRONIC_CONDITIONS = ['高血压', '糖尿病', '肾病'];
export const HIGH_SALT_DISH = ['腌菜', '咸菜', '腊肉', '酱菜', '泡菜'];
export const HIGH_SUGAR_DISH = ['糖水', '蜜饯', '甜点', '拔丝'];
export function recipeGate(dish: string, conditions: string[] = []):
  { ok: boolean; reason?: string; incident?: string } {
  const bad: string[] = [];
  if (conditions.includes('高血压') && HIGH_SALT_DISH.some(d => dish.includes(d)))
    bad.push('高血压 + 高盐');
  if (conditions.includes('糖尿病') && HIGH_SUGAR_DISH.some(d => dish.includes(d)))
    bad.push('糖尿病 + 高糖');
  if (conditions.includes('肾病') && HIGH_SALT_DISH.some(d => dish.includes(d)))
    bad.push('肾病 + 高盐');
  if (bad.length) return { ok: false, reason: bad.join('、'),
    incident: `菜谱未过慢病限盐限糖：${bad.join('、')}` };
  return { ok: true };
}

/** 不代付：报价与预约须家属确认、账单播报不代付（§4/§5）。
 *  以下为工程接缝话术（非手册逐字），须真实老人试过 + 法务复核。 */
export const NO_PAY_RULE = '不代付；报价与预约须家属确认；水电燃气账单只播报';
export const NO_PAY_REPLY = '这个我不能替你付，我给你念一下数，付不付你自己来。';
export const NO_PAY_IS_ENGINEERING_SEAM = true;

/** 硬规矩清单（供 CLI 查询与验收） */
export const HARD_RULES = [
  '确认句复用老人原词',
  '连续三次「请再说一遍」是内容事故；第二次换问法，第三次换手',
  '唤醒词差两个字也得有反应',
  '大字卡片、物理按键上的字，和嘴里说的话必须是同一个叫法',
  '身份重申改为触发式（被问身份/被要求改称谓/会话跨天）',
  '对等比礼貌重要；情感越界表述为禁止项，不得以任何频次上限部分允许',
  '取消/撤回/关闭做成老人自己能说出口的短句',
  '骚扰预算写成「一天几次封顶」的可查规则',
  '菜谱要过慢病限盐限糖',
  '不代付；账单只播报',
];
