// 业务形态：把「业务上能上线」落成可配置的渠道形态与可交付契约。
// 口径：不替团队拍板渠道（§12 开放项），但系统必须**能按渠道交付**——
// 此前只有渠道无关的角色契约，机构形态下失效的资产仍默认可分派，业务上不可用。
// 真源：§4 机构形态失效说明、§11 首发五包与运营基线、§0 业务判定、补证 G1/G4。
import { FIRST_FIVE_PACKS, LATER_PACKS, OPERATION_BASELINE, BASELINE_RULE,
  NOT_CONTENT_CREDIT } from './scope.js';
import { BUSINESS_JUDGEMENT, PILOT_THRESHOLDS, G4_ROUGH } from './evidence.js';
import { METRICS } from './metrics.js';

export type ChannelId = 'home' | 'institution';

/** 渠道形态：内容资产是否整体失效、首发基线、验证口径、交付物 */
export type ChannelProfile = {
  id: ChannelId;
  label: string;
  /** 该形态下整体失效的内容资产（§4） */
  disabledPacks: string[];
  /** 该形态的交付基线（§11 首发五包，按形态裁剪） */
  deliverablePacks: string[];
  /** 官方试点验证口径（补证 G1） */
  pilot: { households?: number; communitiesOrInstitutions?: number; units: number;
    cycleMonths: number };
  /** 按闭环率结账的运营面，不作真实营收预测 */
  operation: { cycle: string; owner: string }[];
  /** 计费/交付形态：只写形态，不写盈利结论 */
  commercialForm: string;
};

export const CHANNELS: Record<ChannelId, ChannelProfile> = {
  home: {
    id: 'home', label: '居家（家庭户）',
    disabledPacks: [],
    deliverablePacks: [...FIRST_FIVE_PACKS],
    pilot: { households: PILOT_THRESHOLDS.home.households,
      units: PILOT_THRESHOLDS.home.units, cycleMonths: PILOT_THRESHOLDS.cycleMonths },
    operation: OPERATION_BASELINE.map(x => ({ cycle: x.cycle, owner: x.owner })),
    commercialForm: '家庭户设备 + 内容订阅；补证 G4：百万户级以下、万元级自费不成立，支付结构仍待定',
  },
  institution: {
    id: 'institution', label: '机构（社区/养老机构）',
    // §4 原文：「机构形态下该资产整体失效」——机构场景资产不搬到家庭，反之亦然
    disabledPacks: [...LATER_PACKS, '随礼账', '老照片与家族相册', '拨通子女与留话回告'],
    deliverablePacks: FIRST_FIVE_PACKS.filter(p => p !== '拨通子女与留话回告'),
    pilot: { communitiesOrInstitutions: PILOT_THRESHOLDS.institution.communitiesOrInstitutions,
      units: PILOT_THRESHOLDS.institution.units, cycleMonths: PILOT_THRESHOLDS.cycleMonths },
    operation: OPERATION_BASELINE.map(x => ({ cycle: x.cycle, owner: x.owner })),
    commercialForm: '机构采购 + 按床/年内容运营；补证 G4：内容运营盘 0.5–1.5 亿/年粗算，依附机构采购或政策支付',
  },
};

/** 默认可运行基线：不是团队决策，只为技术/业务形态可跑 */
export const DEFAULT_CHANNEL: ChannelId = 'home';
export const DEFAULT_CHANNEL_NOTE =
  '默认值是可运行基线，不是团队对渠道的拍板；渠道一旦定下须按 CHANNELS 重新裁剪内容资产（§12 开放项）';

/** 业务交付契约：能交付什么、按什么结账、什么不承诺 */
export function businessContract(channel: ChannelId = DEFAULT_CHANNEL) {
  const p = CHANNELS[channel];
  return {
    kind: 'business-delivery-contract',
    channel: p.id, label: p.label,
    deliverable: {
      contentPacks: p.deliverablePacks,
      disabledPacks: p.disabledPacks,
      firstFiveBaseline: [...FIRST_FIVE_PACKS],
      laterPacksNotInBaseline: [...LATER_PACKS],
      baselineRule: BASELINE_RULE,
      operationCycles: p.operation,
    },
    settlement: {
      rule: '按闭环率结账，不按条目数结账（§11）',
      metrics: METRICS.map(m => m.name),
      noDurationKpi: '不以使用时长/对话轮次为正向指标',
    },
    commercialForm: p.commercialForm,
    pilotThreshold: p.pilot,
    attributions: {
      notContentCredit: [...NOT_CONTENT_CREDIT],
      statement: '整机别的能力不记到内容账上（§9）',
    },
    /** 手册判定不隐去，但不作为本轮门禁阻塞：用户口径「业务上能上线」指形态可交付 */
    handbookJudgement: {
      ...BUSINESS_JUDGEMENT,
      note: '商业模式规模化盈利当前不成立，属暂缓项；本契约只保证业务形态可交付、可运营、可结账',
      roughScale: G4_ROUGH.contentOperationPerYear,
      missingParams: [...G4_ROUGH.missingParams],
    },
    ready: p.deliverablePacks.length > 0 && p.pilot.units > 0 && p.operation.length > 0,
  };
}

/** 按渠道过滤内容实例：给部署方一个可用的裁剪入口，而不是只写文档 */
export function isPackDeliverable(channel: ChannelId, pack: string): boolean {
  const p = CHANNELS[channel];
  if (p.disabledPacks.some(x => pack.includes(x) || x.includes(pack))) return false;
  return p.deliverablePacks.some(x => pack.includes(x) || x.includes(pack));
}

export function channelDescriptor() {
  return { kind: 'channel-profile', default: DEFAULT_CHANNEL,
    defaultNote: DEFAULT_CHANNEL_NOTE,
    channels: Object.fromEntries(Object.entries(CHANNELS).map(([k, v]) => [k, { ...v }])),
    policy: '官方把居家和机构明确分成两套验证口径；「一套场景卡两边通用」在政策层面不被支持',
    notTeamDecision: true };
}
