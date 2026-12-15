// §3 要替老人记住的内容：该记的 / 不该记的 / 谁能看 / 什么时候该忘 / 授权变更。
import type { ConsentItem } from './types.js';

export const SHOULD_REMEMBER = {
  药: ['含"白色的那粒"这类别名', '时段', '剂量', '上次是"吃了"还是"没确认"', '同成分冲突', '过期药'],
  人: ['称谓', '老张是谁', '家庭医生电话', '上次来修的师傅'],
  地方: ['医保归哪管', '现居地', '方言档', '房间别名如"灶披间"'],
  事: ['上次听到哪段', '今天已提醒几回', '这个月认证还没办', '随礼已确认记录'],
  偏好: ['语速', '字大', '不爱被催', '夜里别开大灯'],
};

/** 不该记、不该出现在内容里的 */
export const MUST_NOT_REMEMBER = [
  '原始画面', '连续轨迹', '未授权的原始对话', '跨场景拼出的画像',
  '任何"根据您平时喜欢……所以推荐……"式拉时长内容',
];

/** 谁能看 */
export const VISIBILITY = {
  elder: '老人自己全部',
  child: '子女默认只看事件摘要',
  familyDoctor: '家庭医生看健康摘要',
  community: '社区只在急呼时看事件摘要',
};

/** 家属摘要须逐项单独同意（PIPL 23/29） */
export const CONSENT_REQUIREMENTS = [
  '告知接收方姓名/联系方式', '处理目的', '信息种类', '留存期',
  '同意界面不得夹带其他事项', '老人说撤回就撤回', '撤回要级联清掉历史摘要',
];
export const RECEIVER_NOTICE =
  '本摘要已获老人授权，接收方=XX，可随时撤回';
export const RECEIVER_ROLE = '子女首次绑定时须被告知自己是被动接收方（由 PIPL 第 23 条延伸，工程推断，须法务复核）';

/** 授权变更：一律由持证人员或社区评估结果驱动 */
export const AUTHORITY_CHANGE = {
  driver: '由持证人员或社区评估结果驱动',
  deviceOnly: '设备侧只做交互方式偏好调整',
  forbidden: ['认知能力下降', '认知退化'],
  standard: 'WS/T 888—2026 要求评估人员培训考核合格',
  medicalRoute: '深圳 DB4403/T 419—2023：医疗服务需资质，引向社区健康服务机构/家庭医生',
};

/** 什么时候该忘 */
export const RETENTION = {
  '健康与用药摘要': '各有留存期，到期即删',
  '行踪相关': '各有留存期，到期即删',
  '同意记录': '各有留存期，到期即删',
  rule: '不让三年前的话今天还在影响回答',
};

/** 逐项单独同意状态机；撤回级联清历史摘要 */
export class ConsentRegistry {
  private items = new Map<string, ConsentItem>();
  private history: string[] = [];

  grant(item: ConsentItem) {
    if (item.granted) this.items.set(item.key, { ...item });
  }
  isGranted(key: string): boolean { return this.items.get(key)?.granted === true; }
  recipientOf(key: string): ConsentItem | undefined { return this.items.get(key); }
  pushHistory(text: string) { this.history.push(text); }
  getHistory(): string[] { return [...this.history]; }

  /** 撤回：删同意 + 级联清历史摘要 */
  withdraw(key: string): { removed: boolean; clearedHistory: number } {
    const removed = this.items.delete(key);
    const n = this.history.length;
    this.history = [];
    return { removed, clearedHistory: n };
  }

  /** 单独同意界面不得夹带其他事项：一次一事 */
  validateSinglePurpose(item: ConsentItem): string[] {
    const errs: string[] = [];
    if (!item.recipientName || !item.recipientContact) errs.push('缺接收方姓名/联系方式');
    if (!item.purpose) errs.push('缺处理目的');
    if (!item.infoKinds?.length) errs.push('缺信息种类');
    if (!(item.retentionDays > 0)) errs.push('缺留存期');
    return errs;
  }

  /** 家属摘要每次推送附接收方告知 */
  envelope(key: string): string | undefined {
    const it = this.items.get(key);
    if (!it?.granted) return undefined;
    return RECEIVER_NOTICE.replace('XX', it.recipientName);
  }
}

/** 撤机·关系终止：资产可查看/导出/删除 + 删除确认单（G5 补强） */
export const EXIT_ASSETS = ['记忆', '相册', '偏好'];
export const WITHDRAWAL_SPEECH =
  '这台设备要撤走了。你存的东西可以给你看、给你带走，也可以让我删干净；你说一声就行。';
export const DELETION_CONFIRM = '数据删除确认单：记忆 / 相册 / 偏好，逐项核对后删除，不静默消失';

/** 设备不得输出能力判定结论：一律引向持证人员 */
export function guardCapabilityJudgement(text: string): { ok: boolean; violations: string[] } {
  const v = AUTHORITY_CHANGE.forbidden.filter(x => text.includes(x));
  return { ok: v.length === 0, violations: v };
}
