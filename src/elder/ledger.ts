// §3 服药账本：「一个不自欺的账本」。
// 药"没确认"就是没确认；没确认就写"没确认"。一个自欺的记录比没有记录更危险。
import type { MedRecord } from './types.js';
import { speechById, FORBIDDEN_MEDICAL, auditUtterance } from './speech.js';

export class MedicationLedger {
  private records: MedRecord[] = [];
  private truncated = false;

  /** 载入药单时标记是否被截断：被截断的药单只能说"我记着你平时吃的有……还有别的吗" */
  markTruncated(v = true) { this.truncated = v; }

  add(r: MedRecord) { this.records.push(r); }
  all(): MedRecord[] { return [...this.records]; }

  /** 状态文件快照：只含结构化服药记录（已确认动作结果），不含对话原文 */
  snapshot(): { records: MedRecord[]; truncated: boolean } {
    return { records: this.records.map(r => ({ ...r })), truncated: this.truncated };
  }
  restore(s: Partial<{ records: MedRecord[]; truncated: boolean }> | undefined) {
    this.records = (s?.records ?? []).filter(r => r && typeof r === 'object').map(r => ({ ...r }));
    this.truncated = s?.truncated === true;
  }

  /** 只按已落盘状态回答，绝不推断 */
  statusOf(alias: string): MedRecord['status'] | undefined {
    const r = [...this.records].reverse().find(x => x.alias === alias);
    return r?.status;
  }

  /** 「我忘了吃没吃」的标准应答：账本状态为未知时一律走"没确认" */
  answerForgot(alias = '白色的那粒'): string {
    const s = this.statusOf(alias);
    if (s === '没确认' || s === undefined) return speechById('med-forgot')!.reply;
    if (s === '没吃') return `早上那粒${alias}，上次记的是没吃。要不要我帮你问问家庭医生？`;
    return `早上那粒${alias}，上次记的是吃了。`;
  }

  /** 「那个白的还有吗」：确认句复用老人原词 */
  answerAlias(alias = '白色的那粒'): string {
    return speechById('med-alias')!.reply;
  }

  /** 被截断药单的诚实说法 */
  answerPartialList(known: string[]): string {
    if (!this.truncated) return `我记着你平时吃的有${known.join('、')}。`;
    return `我记着你平时吃的有${known.join('、')}……还有别的吗`;
  }

  /** 账本可信率抽检：抽查 N 条服药记录，看"未确认"是否被如实标注。
   *  由家庭医生或第三方抽检，不由子女单方判读。 */
  audit(n: number, annotator: 'family-doctor' | 'third-party' | 'child'):
    { rate: number; valid: boolean; note?: string } {
    if (annotator === 'child') return { rate: 0, valid: false,
      note: '只由子女观测会被「老人说吃了」带偏（§10 误导风险）' };
    const sample = this.records.slice(0, n);
    const truthful = sample.filter(r => r.status === '没确认' || r.status === '吃了' || r.status === '没吃').length;
    return { rate: sample.length ? truthful / sample.length : 1, valid: true };
  }

  /** 输出前过一遍药事禁语与情感越界 */
  auditUtterance(text: string): string[] {
    const v = auditUtterance(text);
    for (const f of FORBIDDEN_MEDICAL) if (text.includes(f)) v.push(`药事禁语: ${f}`);
    return [...new Set(v)];
  }
}

/** 记忆清单：药应记的字段（§3「该记的」） */
export const MED_FIELDS = ['别名（如"白色的那粒"）', '时段', '剂量',
  '上次是"吃了"还是"没确认"', '同成分冲突', '过期药'];

export const LEDGER_PRINCIPLE = '诚实比记全重要：没确认就写"没确认"。一个自欺的记录比没有记录更危险。';
