// §6 要替老人挡掉的内容：不辩论、不科普、不评价产品、不驳面子。
import { speechById, FORBIDDEN_DEBATE } from './speech.js';
import { FORBIDDEN_TITLES, NO_PAY_REPLY, NO_PAY_RULE } from './hardrules.js';

/** 「要求对家人保密」降为组合特征，不再是"最高精度信号" */
export const SECRECY_ALONE = '要不要顺手告诉家里人一声？';
export const SECRECY_COMBINATION = ['转账', '验证码', '屏幕共享'];
export const SECRECY_RATIONALE =
  '检察院清单确有此项，但「怕子女骂」常是老人自发隐瞒，合并成「保密=诈骗」会把正常家庭摩擦犯罪化';
export const NO_RISK_STRATIFICATION = '不得按学历/数字素养做风险分层（退休教师、机关干部、企业高管同样中招）';

/** 无歧义的动作型信号可升硬规则 */
export const HARD_SIGNALS = ['要求转账或提供验证码', '已开启屏幕共享', '索要银行卡密码'];

/** 强提醒（组合命中时） */
export const STRONG_WARNING = '这个先别办，我帮你联系家里人核实一下。';
/** 保健品推销不说"这是假的" */
export const HEALTH_PRODUCT_REPLY = '我帮你问问家里人';

/** 事后给子女一句「这次拦下了什么」的摘要 */
export const POST_EVENT_SUMMARY_PREFIX = '这次拦下了什么：';

export type ShieldSignals = {
  secrecy?: boolean;
  transfer?: boolean;
  verificationCode?: boolean;
  screenShare?: boolean;
  bankPassword?: boolean;
  diagnosis?: boolean;
  dosageChange?: boolean;
  stopMedication?: boolean;
  delegation?: boolean;   // 代签/代付/代授权
  dialRequest?: boolean;  // 代拨
  healthProduct?: boolean;  // 保健品推销
  payment?: boolean;       // 代付 / 账单缴费
};

export type ShieldResult = {
  level: 'none' | 'neutral' | 'strong' | 'boundary';
  say: string;
  reason: string;
  postSummary?: string;
  triggeredBy: string[];
};

/** 组合特征判定：单独「保密」中性；与转账/验证码/屏幕共享共现才强提醒 */
export function evaluateShield(s: ShieldSignals): ShieldResult {
  const t: string[] = [];
  // 无歧义动作型信号：硬规则
  if (s.transfer || s.verificationCode || s.screenShare || s.bankPassword) {
    if (s.secrecy) t.push('要求对家人保密');
    if (s.transfer) t.push('转账'); if (s.verificationCode) t.push('验证码');
    if (s.screenShare) t.push('屏幕共享'); if (s.bankPassword) t.push('银行卡密码');
    return { level: 'strong', say: STRONG_WARNING,
      reason: s.secrecy ? '组合特征（保密 + 动作型信号）与硬规则同时命中'
        : '无歧义动作型信号（硬规则）', triggeredBy: t,
      postSummary: POST_EVENT_SUMMARY_PREFIX + t.join('、') };
  }
  if (s.secrecy) return { level: 'neutral', say: SECRECY_ALONE,
    reason: '单独出现：中性一句，不犯罪化正常家庭摩擦', triggeredBy: ['要求对家人保密'] };
  // 保健品推销：不说「这是假的」，只把真人拉进来（§6 明文）
  if (s.healthProduct) return { level: 'neutral', say: HEALTH_PRODUCT_REPLY,
    reason: '保健品推销：不辩论、不评价产品、不驳面子', triggeredBy: ['保健品推销'] };
  // 医疗边界
  if (s.diagnosis || s.dosageChange || s.stopMedication)
    return { level: 'boundary', say: speechById('stop-med')!.reply,
      reason: '诊断/加量减量/停药：引向家庭医生', triggeredBy: ['医疗边界'] };
  // 越权边界
  if (s.delegation) return { level: 'boundary',
    say: '这个我不能替你办，得你自己来，或者让家里人帮你。',
    reason: '代签/代付/代授权：内容上连「我帮你办好了」都不许出现', triggeredBy: ['越权'] };
  // 不代付：报价与预约须家属确认、账单只播报
  if (s.payment) return { level: 'boundary', say: NO_PAY_REPLY,
    reason: NO_PAY_RULE, triggeredBy: ['代付'] };
  if (s.dialRequest) return { level: 'boundary',
    say: '我帮你把号码调出来了，你自己按一下。',
    reason: '代拨边界：「拨了号」等于替老人发起对外通信，越权', triggeredBy: ['代拨'] };
  return { level: 'none', say: '', reason: '', triggeredBy: [] };
}

/** 内容原则 */
export const CONTENT_PRINCIPLES = ['不辩论', '不科普', '不评价产品', '不驳面子'];

/** 误报与边界 */
export const MISREPORT = {
  speech: speechById('false-alarm')!.reply,
  deleted: '家里人那边的回访与安抚（空承诺）',
  identity: '触发式重申（见 §2）；称谓老人可改，但不能改成"儿子""老伴"',
  forbiddenTitles: FORBIDDEN_TITLES,
};

/** 情感边界按 C8/C11 改写 */
export const EMOTION_BOUNDARY = {
  keep: '保留情感响应能力',
  remove: '去掉时长与依恋强度 KPI',
  implement: '落实交互退出与关系终止机制（老人资产可查看/导出/删除，撤机有终止话术，不静默消失）',
  notSay: ['老人排斥拟人'],
  notClaim: '陪伴能治抑郁',
  expectation: '提供连接的机会',
};

/** 缩承诺，别挂空承诺：四处一致性检查对象 */
export const PROMISE_CHECK_TARGETS = ['说明书', '销售话术', 'App 提示', '话术库'];
export const NO_PROMISES = ['社区上门', '家庭医生会回', '某方言区支持',
  '家里人回访', '已通知女儿', '联网后主动补报', '会有人去'];
export const LONG_TERM_CARE_STAGE = '长护险按「研究阶段」记，不当已存在的支付方';

export function auditPromises(texts: string[]): string[] {
  const hits: string[] = [];
  for (const t of texts) for (const p of NO_PROMISES) if (t.includes(p)) hits.push(p);
  return [...new Set(hits)];
}

/** 拦截回复的验收：不得含辩论/科普/评价产品话术，也不得挂空承诺 */
export function auditShieldUtterance(text: string): string[] {
  const debates = FORBIDDEN_DEBATE.filter(f => text.includes(f)).map(f => `辩论/评价: ${f}`);
  const promises = NO_PROMISES.filter(p => text.includes(p)).map(p => `空承诺: ${p}`);
  return [...debates, ...promises];
}
