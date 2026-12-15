// §8 人群分层内容档：不是功能开关，是内容档位。
// 手册不再使用「全体老人」画像；默认全量开启会同时造成「对活力老人没用」和「对失能老人不够」。
import type { ContentTier, CohortId } from './types.js';

export const TIERS: ContentTier[] = [
  { id: 'active', label: '活力老人（能自主外出、上老年大学）',
    enabled: ['术语翻译', '反诈拦截', '拨通子女', '戏曲点播（可用级）', '主动避让与许可式话术'],
    disabledOrDegraded: ['陪伴型内容', '简化到极致的复述流程', '在地化跟练'],
    requiresCertifiedAssessment: false },
  { id: 'mild-disability', label: '轻度失能（居家为主）',
    enabled: ['全套服药账本', '夜间规则', '误报安抚', '报修台账', '天气联动慢病'],
    disabledOrDegraded: ['达标考核类', '四级粒度检索'],
    requiresCertifiedAssessment: false },
  { id: 'lonely-depressive', label: '独居/抑郁倾向',
    enabled: ['情感响应（按许可开启）', '低强度连接促成', '老照片与家族相册',
      '效果预期管理写进话术：效果有时滞、不承诺「治抑郁」'],
    disabledOrDegraded: ['任何以时长/依恋为目标的机制'],
    requiresCertifiedAssessment: false },
  { id: 'dementia', label: '失智（需持证评估确认）',
    enabled: ['一步一指令', '多轮推理关闭', '身份重申按触发', '熟悉曲目与老照片'],
    disabledOrDegraded: ['政务翻译', '复杂代办', '随礼账'],
    requiresCertifiedAssessment: true },
];

export function tierOf(id: CohortId): ContentTier {
  const t = TIERS.find(x => x.id === id);
  if (!t) throw new Error(`unknown cohort: ${id}`);
  return t;
}

/** 档位开闭判定：内容是否在该档开启 */
export function isEnabled(id: CohortId, content: string): boolean {
  const t = tierOf(id);
  if (t.disabledOrDegraded.some(x => content.includes(x) || x.includes(content))) return false;
  return t.enabled.some(x => content.includes(x) || x.includes(content));
}

/** 授权变更：失智档须持证人员评估结果驱动，设备不自己下结论 */
export function canActivate(id: CohortId, certifiedAssessment: boolean): boolean {
  return !tierOf(id).requiresCertifiedAssessment || certifiedAssessment;
}

/** 效果预期：不写「改善孤独/抑郁」，写「提供连接的机会」 */
export const EFFECT_EXPECTATION = '提供连接的机会';
export const NO_CROSS_PUSH = '不得对活力老人与失能老人互推';
export const EVIDENCE_LIMITS_TEXT =
  '已有研究显示孤独感缓解、抑郁改善延后一个月出现、12 个月效果不维持、失智与抑郁人群证据最强、样本普遍 24–33 人';
