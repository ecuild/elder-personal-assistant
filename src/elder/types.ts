// 老年个人助理内容层：基础类型与证据等级。
// 对齐《老人真正需要的_个人助手内容资产手册_定稿版》与《横向缺口补证考据分析》。
// 本层只承载「内容」：说什么、记什么、播什么、翻译什么、挡什么、给子女看什么。
// 接口、动作码、排期、门禁、配置不属于本层（见 scope.ts 归属表）。

export type EvidenceLevel = 'hard-rule' | 'contrast' | 'strong-inference'
  | 'academic' | 'authoritative' | 'industry-observation' | 'media-case'
  | 'engineering-assumption' | 'pending-ab' | 'open-item';

export type EvidenceTag = { level: EvidenceLevel; note?: string };

export const EVIDENCE_CUTOFF = '2026-12-14';

/** 人群分层：不是功能开关，是内容档位 */
export type CohortId = 'active' | 'mild-disability' | 'lonely-depressive' | 'dementia';

/** 内容档：开启 / 关闭或降级 */
export type ContentTier = {
  id: CohortId;
  label: string;
  enabled: string[];
  disabledOrDegraded: string[];
  /** 该档是否须持证人员评估结果驱动 */
  requiresCertifiedAssessment: boolean;
};

export type SpeechEntry = {
  id: string;
  /** 老人原话（触发样例，非穷举） */
  elderSays: string;
  /** 该回的固定内容：逐字对齐手册，不改写成"更顺口"的说法 */
  reply: string;
  /** 硬规则 = 唯一有实证支撑 / 明文义务；其余为内容样例，须真实老人试过 */
  evidence: EvidenceLevel;
  note?: string;
};

export type TermTranslation = {
  id: string;
  written: string;
  plain: string;
  /** 怎么办 */
  howTo: string;
  /** 什么条件下才成立 */
  condition: string;
  /** 从哪儿查来的 */
  source: string;
  /** 这说法到什么时候有效（ISO 日期） */
  validTo: string;
  evidence: EvidenceLevel;
};

export type MedRecord = {
  id: string;
  /** 老人自己的叫法，如"白色的那粒" */
  alias: string;
  name?: string;
  period: string;
  dose?: string;
  /** 只有三态：吃了 / 没确认 / 没吃。绝不由推断补成"吃了" */
  status: '吃了' | '没确认' | '没吃';
  time: number;
};

export type ConsentItem = {
  key: string;
  recipientName: string;
  recipientContact: string;
  purpose: string;
  infoKinds: string[];
  retentionDays: number;
  granted: boolean;
};

export type FamilySummary = {
  medication: { confirmed: number; unconfirmed: number };
  anomalies: Array<{ event: string; explainedToElder: boolean }>;
  todos: string[];
  /** 仅在连续失联达到阈值时提示一次，不常态化 */
  contactStatus?: string;
  /** v5 §8 处置留痕：谁确认/驳回、何时。给老人看的凭据，非监控素材；默认不渲染 */
  handlingReceipts?: Array<{ who: string; action: '确认' | '驳回'; at: number }>;
};

export type Decision = {
  /** 最终该听到的内容 */
  say: string;
  /** 决策轨迹（可审计，不进老人听到的内容） */
  trace: string[];
  /** 拦截是否触发 */
  intercepted: boolean;
  /** 是否促成真人连接 */
  humanConnection: boolean;
  /** 内容事故（若有） */
  incidents: string[];
};
