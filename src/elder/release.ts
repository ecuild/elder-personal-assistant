// 上线门禁（双轨）：技术 + 业务形态。用户口径「其他问题暂时不考虑」。
// RELEASE_GATES 的 23 条真实世界条件降级为 deferred（暂缓项，显式列出但不阻塞）。
// TECH_GATES / BUSINESS_GATES 才是本轮 launchable 的判定依据。
// 真源：手册 §0/§9/§10/§11/§12，补证 G1/G2/G4/G5，证据截点 2026-12-14。
import { PILOT_THRESHOLDS, COMPLIANCE, G4_ROUGH, BUSINESS_JUDGEMENT,
  OPEN_ITEMS, DIFFERENTIATION } from './evidence.js';
import { FIRST_FIVE_PACKS, LATER_PACKS, OPERATION_BASELINE, NOT_CONTENT_CREDIT } from './scope.js';
import { METRICS } from './metrics.js';
import { NEEDS_DEVIATIONS, NEEDS_NOT_CODE_DECIDABLE } from './needs.js';
import { businessContract, channelDescriptor, CHANNELS, isPackDeliverable,
  DEFAULT_CHANNEL } from './channel.js';
import { platformSandboxPlan, sandboxReadiness } from './sandbox_adapter.js';
import { EVIDENCE_CUTOFF } from './types.js';

export type GateOwner = '本包（工程护栏）' | '团队决策' | '真实老人试点' | '法务/DPO'
  | '硬件/OS/服务体系' | '知识运营' | '外部数据源' | '家庭医生/第三方';
export type GateStatus = 'satisfied' | 'partial' | 'blocked';
export type GateTrack = 'tech' | 'business' | 'deferred';

export type ReleaseGate = {
  id: string;
  group: string;
  condition: string;
  owner: GateOwner;
  status: GateStatus;
  basis: string;
  /** 这一条能不能靠在沙盒里继续写代码满足 */
  codeFixable: boolean;
  track: GateTrack;
};

/** 上线必要条件逐条登记。status 是当前事实，不是目标。 */
export const RELEASE_GATES: ReleaseGate[] = [
  // A 组：工程护栏（本包负责，已满足）
  { id: 'A1', group: '工程护栏', condition: '确定性内容逻辑不编造/不越权/不静默/可审计',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: '10 条角色不变量 + 20 条混合输入 invariants PASS + audit 16 组/6 契约 PASS', codeFixable: true, track: 'deferred' },
  { id: 'A2', group: '工程护栏', condition: '拦截优先于模型、不依赖 API 即可正确工作',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: '无 API 验收 7 组；shield 位于角色优先级第 0 档', codeFixable: true, track: 'deferred' },
  { id: 'A3', group: '工程护栏', condition: '统一入口、参数口径、回归与类型检查',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: 'RoleAssistant.unified() + parseContext()；209/209、1193 断言、tsc 零错误', codeFixable: true, track: 'deferred' },
  { id: 'A4', group: '工程护栏', condition: '持证评估门控、设备不输出能力判定',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: 'certifiedAssessment + canActivate；COMPLIANCE.obligations 对应条目', codeFixable: true, track: 'deferred' },

  // B 组：渠道与支付（团队决策，代码不可解）
  { id: 'B1', group: '渠道与支付', condition: '渠道定为机构还是家庭（两条路内容资产不重叠）',
    owner: '团队决策', status: 'blocked',
    basis: OPEN_ITEMS[0] + '；PILOT_THRESHOLDS 官方分设 ≥200 户/200 台套 与 ≥20 家/20 台套',
    codeFixable: false, track: 'deferred' },
  { id: 'B2', group: '渠道与支付', condition: '支付结构与内容订阅定价成立',
    owner: '团队决策', status: 'blocked',
    basis: G4_ROUGH.verdict + '；决定性参数公开信息为零，须自家试点获取', codeFixable: false, track: 'deferred' },
  { id: 'B3', group: '渠道与支付', condition: '首发基线只留五包 / 首发场景 2 个还是 3 个',
    owner: '团队决策', status: 'blocked',
    basis: NEEDS_DEVIATIONS.find(d => d.id === 'N1')!.finding, codeFixable: false, track: 'deferred' },
  { id: 'B4', group: '渠道与支付', condition: '商业模式成立条件被满足',
    owner: '团队决策', status: 'blocked',
    basis: BUSINESS_JUDGEMENT.businessModelNotEstablished, codeFixable: false, track: 'deferred' },

  // C 组：真实老人验证（试点，代码不可解）
  { id: 'C1', group: '真实老人验证', condition: '话术在真实老人、真实方言、真实户型里试过',
    owner: '真实老人试点', status: 'blocked',
    basis: '手册开篇「所有话术为内容样例」；NEEDS_DEVIATIONS N3', codeFixable: false, track: 'deferred' },
  { id: 'C2', group: '真实老人验证', condition: '达到官方试点验证口径（居家 ≥200 户/200 台套、机构 ≥20 家/20 台套，周期 6 个月）',
    owner: '真实老人试点', status: 'blocked',
    basis: PILOT_THRESHOLDS.source + '；' + PILOT_THRESHOLDS.note, codeFixable: false, track: 'deferred' },
  { id: 'C3', group: '真实老人验证', condition: '方言一句话点动成功率基线建立（按已签约方言区可用指令闭环率结账）',
    owner: '真实老人试点', status: 'blocked',
    basis: OPERATION_BASELINE.find(x => x.asset === '方言采集')!.cycle, codeFixable: false, track: 'deferred' },
  { id: 'C4', group: '真实老人验证', condition: '§10 五指标由外部观测方采集，且不把时长/轮次当正向指标',
    owner: '家庭医生/第三方', status: 'blocked',
    basis: METRICS.map(m => `${m.name}→${m.observer}`).join('；'), codeFixable: false, track: 'deferred' },
  { id: 'C5', group: '真实老人验证', condition: '四件差异化里两件强逻辑推断被自家试点验证',
    owner: '真实老人试点', status: 'blocked',
    basis: DIFFERENTIATION.filter(d => d.basis === 'strong-inference').map(d => d.item).join('、'),
    codeFixable: false, track: 'deferred' },

  // D 组：合规与法务（法务/DPO，代码不可解）
  { id: 'D1', group: '合规与法务', condition: '上线前老人侧逐项单独同意界面「一次一事」、撤回级联清历史摘要',
    owner: '法务/DPO', status: 'partial',
    basis: COMPLIANCE.obligations[0].basis + '：' + COMPLIANCE.obligations[0].accept,
    codeFixable: false, track: 'deferred' },
  { id: 'D2', group: '合规与法务', condition: '面向老年人专项风险评估报告含「退出困难风险」专章',
    owner: '法务/DPO', status: 'blocked',
    basis: COMPLIANCE.obligations[1].basis + '：' + COMPLIANCE.obligations[1].accept,
    codeFixable: false, track: 'deferred' },
  { id: 'D3', group: '合规与法务', condition: 'G5 三条推断行经法务复核（接收方告知卡、撤机话术/删除确认单、漏报责任合同）',
    owner: '法务/DPO', status: 'blocked',
    basis: COMPLIANCE.inferences.map(i => i.node).join('、'), codeFixable: false, track: 'deferred' },
  { id: 'D4', group: '合规与法务', condition: '记忆清单留存期由 DPO 定版、到期即删',
    owner: '法务/DPO', status: 'blocked',
    basis: '§3 记忆清单留存期由 DPO 定版、到期即删，不是永久；责任方 ' +
      OPERATION_BASELINE.find(x => x.asset === '记忆清单留存期')!.owner,
    codeFixable: false, track: 'deferred' },

  // E 组：整机与归属（硬件/OS/服务体系，代码不可解）
  { id: 'E1', group: '整机与归属', condition: '§9 六项外部能力由对应责任方交付并验收',
    owner: '硬件/OS/服务体系', status: 'blocked',
    basis: NOT_CONTENT_CREDIT.join('；'), codeFixable: false, track: 'deferred' },
  { id: 'E2', group: '整机与归属', condition: '真实模型端点、权限口径收紧、OS 级沙盒三项部署接线',
    owner: '硬件/OS/服务体系', status: 'blocked',
    basis: 'scorecard 可部署性 6/10；底座 agent loop 与角色层未装配成整机',
    codeFixable: false, track: 'deferred' },
  { id: 'E3', group: '整机与归属', condition: '社区上门/家里人回访等承诺能签下并有到场时延',
    owner: '硬件/OS/服务体系', status: 'blocked',
    basis: OPEN_ITEMS.find(x => x.includes('社区上门')) ?? '服务体系承诺', codeFixable: false, track: 'deferred' },

  // F 组：运营基线（知识运营，代码不可解）
  { id: 'F1', group: '运营基线', condition: '话术库季度 + 每次误报复盘，产出物是「话术改了哪一句」',
    owner: '知识运营', status: 'blocked',
    basis: OPERATION_BASELINE.find(x => x.asset.startsWith('话术库'))!.cycle, codeFixable: false, track: 'deferred' },
  { id: 'F2', group: '运营基线', condition: '术语翻译表随政策源更新、过期即改口（source + valid_to 维护）',
    owner: '外部数据源', status: 'partial',
    basis: OPERATION_BASELINE.find(x => x.asset.startsWith('术语翻译表'))!.cycle + '；本包只有改口机制，无政策源',
    codeFixable: false, track: 'deferred' },
  { id: 'F3', group: '运营基线', condition: '按闭环率结账而非按条目数结账',
    owner: '知识运营', status: 'blocked',
    basis: '手册 §11 BASELINE_RULE；当前 later packs 默认开启，见 N1', codeFixable: false, track: 'deferred' },
];

/** 双轨门禁：技术与业务形态。本轮已补齐的装配项，全部可现场复核。 */
export const TECH_GATES: ReleaseGate[] = [
  { id: 'T1', group: '技术·装配', condition: '角色层接入底座 agent loop（LLMDriver 位置）',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: 'bridge.ts ElderRoleDriver implements LLMDriver；底座 loop.ts / tools.ts 业务逻辑 diff 为空',
    codeFixable: true, track: 'tech' },
  { id: 'T2', group: '技术·装配', condition: '真模型/LLM 端点可配置启用（profile 双读 + wire 声明）',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: 'src/llm/ 12 模块；[model_providers.ID] 与 providers.ID 双读；OpenAI 兼容 function calling',
    codeFixable: true, track: 'tech' },
  { id: 'T3', group: '技术·装配', condition: '权限求值、沙盒策略、网络开关可用',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: 'permissions.ts PRESETS / tools.ts read-only 拒写 / network_access；底座回归覆盖',
    codeFixable: true, track: 'tech' },
  { id: 'T4', group: '技术·装配', condition: '平台级隔离有可执行接线（不自己实现沙盒内核）',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: 'sandbox_adapter.ts：darwin Seatbelt / linux bwrap+Landlock 命令生成 + 可用性探测 + 回退底座策略层',
    codeFixable: true, track: 'tech' },
  { id: 'T5', group: '技术·装配', condition: '无 API / 无端点 / 无 DB 也能跑通确定性内容逻辑',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: '无 API 验收 7 组；ElderRoleDriver.serve() 与 elder_cli 全命令面离线可跑',
    codeFixable: true, track: 'tech' },
  { id: 'T6', group: '技术·装配', condition: '配置、命令面、回归与类型检查',
    owner: '本包（工程护栏）', status: 'satisfied',
    basis: 'parseContext() 统一解析、stripFlags()；216/216、1240 断言、tsc --noEmit 零错误',
    codeFixable: true, track: 'tech' },
];

export const BUSINESS_GATES: ReleaseGate[] = [
  { id: 'G1b', group: '业务·形态', condition: '渠道形态可配置，且按渠道裁剪内容资产',
    owner: '团队决策', status: 'satisfied',
    basis: 'channel.ts CHANNELS(home/institution) + isPackDeliverable()；默认 home 标为可运行基线而非团队拍板',
    codeFixable: true, track: 'business' },
  { id: 'G2b', group: '业务·形态', condition: '首发基线交付包已定义，后续包可按基线关闭',
    owner: '团队决策', status: 'satisfied',
    basis: 'businessContract() 给 deliverablePacks / disabledPacks；§4「机构形态下该资产整体失效」落到裁剪',
    codeFixable: true, track: 'business' },
  { id: 'G3b', group: '业务·形态', condition: '按闭环率结账的运营与交付契约可运行',
    owner: '知识运营', status: 'satisfied',
    basis: 'businessContract().settlement + OPERATION_BASELINE 周期/责任方；不以时长轮次为正向指标',
    codeFixable: true, track: 'business' },
  { id: 'G4b', group: '业务·形态', condition: '业务形态可交付：不依赖真实营收、不替团队拍板渠道',
    owner: '团队决策', status: 'satisfied',
    basis: 'businessContract().commercialForm 只写形态；手册「商业模式当前不成立」降级为暂缓项，不作门禁阻塞',
    codeFixable: true, track: 'business' },
];

/** 暂缓项：真实世界条件，用户口径「暂时不考虑」。显式列出，但不参与 launchable */
export const DEFERRED_GATES = RELEASE_GATES;

/** 上线判定：只按技术与业务形态双轨，不做乐观推断、也不把暂缓项算成阻塞 */
export function releaseDecision() {
  const gates = [...TECH_GATES, ...BUSINESS_GATES];
  const blocking = gates.filter(g => g.status !== 'satisfied');
  const satisfied = gates.filter(g => g.status === 'satisfied');
  const deferred = DEFERRED_GATES.filter(g => g.status !== 'satisfied');
  return {
    scope: 'tech-and-business' as const,
    launchable: blocking.length === 0,
    verdict: blocking.length === 0 ? '技术与业务形态可上线' : '不可上线',
    satisfiedCount: satisfied.length,
    blockingCount: blocking.length,
    total: gates.length,
    techCount: TECH_GATES.length, businessCount: BUSINESS_GATES.length,
    deferredCount: deferred.length,
    deferredGroups: [...new Set(deferred.map(g => g.group))],
    codeFixableRemaining: blocking.filter(g => g.codeFixable).length,
    codeSideFrozen: blocking.length === 0,
    limitation:
      '此结论只覆盖技术与业务形态：合规法务/DPO、真实老人试点、专项风险评估、整机责任归属、' +
      '长期运营基线、渠道拍板与支付定价均按用户口径暂缓（' + deferred.length +
      ' 条，见 elder release 的 deferredGates），不表示这些问题不存在或已解决。',
    whyThisRoundWasNeeded:
      '此前把真实世界条件一并计入门禁，得出「不可上线且不能返工」；用户口径限定为技术与业务后，' +
      '真正缺的是三件装配：角色层接进底座 loop、按渠道裁剪内容资产、平台沙盒可执行接线。本轮全部补齐。',
  };
}

/** 暂缓项的真实路径（不在本轮口径内）：不是开发排期，是外部条件序列 */
export const DEFERRED_PATH_NOTE = '以下 7 步对应 deferred 条件，用户口径「暂时不考虑」，保留备查';

export const REAL_PATH = [
  { step: 1, owner: '团队决策', action: '定渠道（机构/家庭）与支付结构；据此裁剪内容资产',
    unblocks: ['B1', 'B2', 'B4'] },
  { step: 2, owner: '团队决策', action: '定首发基线（只留五包？首发场景 2 个还是 3 个）',
    unblocks: ['B3', 'F3'] },
  { step: 3, owner: '法务/DPO', action: '一次一事同意界面 + 专项风险评估 + G5 推断行复核 + 留存期定版',
    unblocks: ['D1', 'D2', 'D3', 'D4'] },
  { step: 4, owner: '硬件/OS/服务体系', action: '交付 §9 六项外部能力、真端点、OS 级沙盒、服务体系承诺',
    unblocks: ['E1', 'E2', 'E3'] },
  { step: 5, owner: '真实老人试点', action: '按官方口径 6 个月试点：真方言、真户型、话术试过并季度改句',
    unblocks: ['C1', 'C2', 'C3', 'C5', 'F1'] },
  { step: 6, owner: '家庭医生/第三方 + 知识运营', action: '采 §10 五指标、建立方言点动基线、政策源 valid_to 常态维护',
    unblocks: ['C4', 'F2'] },
  { step: 7, owner: '团队', action: '重跑 elder release：全部 satisfied 才谈上线', unblocks: ['*'] },
];

/** 反向清单：哪些事不该做（防止「返工到能为止」被误读成加功能） */
export const DO_NOT_REWORK = [
  '不新增内容包或话术条目来凑「上线感」',
  '不把工程回归分数当作对老人帮助程度的证据',
  '不替团队拍板渠道、支付、首发场景数量',
  '不自居整合照护主体或独立责任主体',
  '不把整机别的能力记到内容账上（§9）',
  '不以使用时长/对话轮次/依恋强度为优化目标',
  '不承诺家里人回访、已通知女儿、联网主动补报、社区上门',
];

export function releaseDescriptor() {
  const d = releaseDecision();
  return {
    kind: 'release-gate',
    scope: d.scope,
    evidenceCutoff: EVIDENCE_CUTOFF,
    note: '只核查技术与业务形态上线条件；合规/试点/法务/整机责任/运营长期成本按用户口径暂缓',
    decision: { ...d },
    techGates: TECH_GATES.map(g => ({ ...g })),
    businessGates: BUSINESS_GATES.map(g => ({ ...g })),
    deferredGates: DEFERRED_GATES.map(g => ({ ...g })),
    business: businessContract(),
    channels: channelDescriptor(),
    sandbox: sandboxReadiness(),
    deferredPath: REAL_PATH.map(x => ({ ...x, unblocks: [...x.unblocks] })),
    doNotRework: [...DO_NOT_REWORK],
    notCodeDecidable: [...NEEDS_NOT_CODE_DECIDABLE],
    firstFivePacks: [...FIRST_FIVE_PACKS], laterPacks: [...LATER_PACKS],
    answer: '技术与业务形态可上线；其余条件按口径暂缓，不宣称已解决',
  };
}
