// §7 子女要看到的内容：家属摘要不是"子女产品"，是老人授权下的对外告知。
import type { FamilySummary } from './types.js';
import { ConsentRegistry, RECEIVER_ROLE } from './memory.js';

export const POSITIONING = {
  summary: '家属摘要是老人授权下的对外告知',
  elder: '老人是使用者也是唯一数据主体',
  child: '子女是付费者与被动接收方',
  receiverNotice: RECEIVER_ROLE,
};

/** 默认摘要四项 */
export const DEFAULT_ITEMS = ['今天吃药（确认几次、没确认几次）',
  '异常（急呼、误报、误报后有没有跟老人说清楚）',
  '待办（认证没办、等联网查、等师傅）',
  '联系状态（仅在连续失联达到阈值时提示一次，不做常态化展示）'];

/** v5 §8：可增加"处置留痕（谁确认/驳回）"，但不增加"情绪绕弯信号" */
export const OPTIONAL_ADD = '处置留痕（谁确认/驳回、何时）';
export const NOT_ADDED = '情绪绕弯信号（负帮助，对老人零收益）';
/** 留痕是给老人看的凭据，不是给付费者的监控素材：不得扩成"子女可随时查看的明细" */
export const RECEIPT_BOUNDARY = '留痕只给老人看、不得扩成子女可随时查看的明细；三方分离下不得顺势扩权';

/** 已删除：情绪绕弯信号（今天问了两回日子、翻了老照片）——负帮助 */
export const DELETED_ITEMS = ['情绪绕弯信号'];
export const DELETION_REASON = '负帮助，对老人零收益、对家庭关系有成本';
export const EMOTION_GAP_NOTE = '老人对该条目是反感还是无所谓，现有质性材料未覆盖，须自家访谈判定';

/** 事后事件说明：只要时间、房间叫什么、什么事、病史、常用药 */
export const EVENT_FIELDS = ['时间', '房间叫什么', '什么事', '病史', '常用药'];
export const EVENT_SAMPLE =
  '凌晨两点十四，卧室，疑似跌倒；我给女儿留了一条话，她那边收到没有我不确定；既往高血压，常用氨氯地平。';
export const NO_IMAGES = '不放图像、不放连续轨迹';
export const MEDICAL_DEFAULT_OFF =
  '病史与常用药默认关闭、老人单独开启且仅在与该次事件直接相关时附带';
export const NOTIFY_FAILURE = '她那边收到没有我不确定';
export const REQUIRE_FAILURE_SPEECH = '必须补「通知失败」失败态话术';

/** 不给什么 */
export const NOT_GIVEN = ['原始对话', '屋里轨迹', '未授权私密内容', '拼出的画像'];

/** 失联要看得见 */
export const OFFLINE_VISIBILITY = {
  fact: '老人为省电费关路由器、子女数日收不到数据，是已发生的真实个案（不推普及率）',
  rule: '联系不上要有明示和一个灯，不能静默',
  noPromise: '连续失联谁上门属服务承诺——没签下来就不在话术里承诺「会有人去」',
};

export function buildSummary(s: FamilySummary, consent: ConsentRegistry,
  key = 'family-summary'): { ok: boolean; envelope?: string; text?: string; reason?: string } {
  if (!consent.isGranted(key)) return { ok: false, reason: '未获逐项单独同意或已撤回' };
  const lines = [
    `今天吃药：确认 ${s.medication.confirmed} 次，没确认 ${s.medication.unconfirmed} 次`,
    `异常：${s.anomalies.map(a => `${a.event}${a.explainedToElder ? '（已跟老人说清楚）' : '（未说明）'}`).join('；') || '无'}`,
    `待办：${s.todos.join('、') || '无'}`,
  ];
  if (s.contactStatus) lines.push(`联系状态：${s.contactStatus}`);
  // 处置留痕：仅当调用方显式提供时才渲染（默认关闭，不常态化展示）；给老人看的凭据，非子女监控素材
  if (s.handlingReceipts?.length) {
    const r = s.handlingReceipts.map(x => `${x.who}${x.action}（${new Date(x.at).toISOString()}）`).join('；');
    lines.push(`处置留痕：${r}`);
  }
  return { ok: true, envelope: consent.envelope(key), text: lines.join('\n') };
}

/** 事后事件说明：五要素 + 病史/常用药仅在单独开启且直接相关时附带 */
export function eventStatement(e: { time: string; room: string; what: string },
  opts: { medicalEnabled?: boolean; directlyRelated?: boolean; history?: string; meds?: string;
    notifyFailed?: boolean } = {}): string {
  const parts = [`${e.time}，${e.room}，${e.what}`];
  if (opts.notifyFailed !== false) parts.push(NOTIFY_FAILURE);
  if (opts.medicalEnabled && opts.directlyRelated) {
    if (opts.history) parts.push(`既往${opts.history}`);
    if (opts.meds) parts.push(`常用${opts.meds}`);
  }
  return parts.join('；') + '。';
}

/** 撤回：连历史摘要一起清掉 */
export function withdrawSummary(consent: ConsentRegistry, key = 'family-summary') {
  return consent.withdraw(key);
}
