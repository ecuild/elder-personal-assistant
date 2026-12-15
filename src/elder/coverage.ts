// 最终报告 → 系统：逐条覆盖矩阵（只读）。
// 目的：把上一轮"抽查式启发归档"推进成**可穷举核查**——报告 7 节里每条可核查规则，
// 标清它落在哪一层、是已实现/已归档/已装配/须试点，还是本轮新补登记。
// 不新增话术、不新增内容包、不改分派、不改门禁；FROZEN 冻结的是话术条目/内容包/门禁判定，
// 装配层与只读归档层按既有 INSIGHT_VERDICT.assemblyChanged 继续收敛。
import type { EvidenceLevel } from './types.js';
import { FIRST_FIVE_PACKS, LATER_PACKS, DO_NOT, NOT_CONTENT_CREDIT,
  OPERATION_BASELINE, BASELINE_RULE } from './scope.js';
import { DIFFERENTIATION, NUMBER_RULINGS, OPEN_ITEMS, G4_ROUGH, BUSINESS_JUDGEMENT,
  ARCHITECTURE_ASSUMPTIONS } from './evidence.js';
import { METRICS, NO_KPI, CONTENT_INCIDENTS } from './metrics.js';
import { SCOPE_INDEX, ACCEPTANCE_COMMANDS } from './final.js';
import { FOUR_SENTENCES, CONTRASTS, OPEN_SOURCE_RULING, PILOT_LAST_GRID,
  NEGATIVE_INDEX, INSIGHT_VERDICT } from './insight.js';
import { releaseDecision } from './release.js';
import { EVIDENCE_CUTOFF } from './types.js';

export type CoverStatus = 'landed' | 'archived' | 'assembled' | 'open' | 'added';

export type CoverRow = {
  id: string; section: string; claim: string;
  status: CoverStatus; landing: string; caveat?: string;
};

/** 报告 7 节完整节名（矩阵内统一用短节名，便于分组核查） */
export const REPORT_SECTIONS = [
  { id: '§1', title: '先把人放进来' },
  { id: '§2', title: '四句人话，各自靠什么兑现' },
  { id: '§3', title: '真正解决问题：首批只做五件，做到零缺陷' },
  { id: '§4', title: '调研精华尽数在此：不再犯的错' },
  { id: '§5', title: '别在错的地方使劲：能力边界与商业口径' },
  { id: '§6', title: '最后一格：20–30 户，问什么、看什么、什么时候停' },
  { id: '§7', title: '一句话收尾' },
] as const;

/** 报告 7 节逐条覆盖矩阵。open 表示报告明确「文档答不上来」/须试点，不可由代码填。 */
export const REPORT_COVERAGE: CoverRow[] = [
  // §1 先把人放进来
  { id: 'R1.1', section: '§1', claim: '合成场景声明：陈阿姨/户型/时点均为设定，不得当证据引用',
    status: 'archived', landing: 'insight.ts REPORT_ALIGNMENT.sceneDeclaration + evidence_guard.ts',
    caveat: '守卫可拒绝误引' },
  { id: 'R1.2', section: '§1', claim: '清晨「我忘了吃没吃」→ 没确认话术，三禁（应该吃了吧/补一粒吧/没事的）',
    status: 'landed', landing: 'speech.ts / ledger.ts / role_runtime.ts 分派 + audit 原话验收' },
  { id: 'R1.3', section: '§1', claim: '可信来自「谁确认过」，不来自「模型更准」',
    status: 'archived', landing: 'FOUR_SENTENCES[0].mechanism + CONTRASTS[0]' },
  { id: 'R1.4', section: '§1', claim: '绕弯信号促成真人连接、不进家属摘要；身份触发式重申',
    status: 'landed', landing: 'runtime.ts / speech.ts IDENTITY_RESTATE / family.ts NO_EMOTION_IN_SUMMARY',
    caveat: '绕弯孤独信号为推演，须自家验证' },
  { id: 'R1.5', section: '§1', claim: 'LOVOT RCT / Hyodol 11000 台 / 织帽子：情感前提反转',
    status: 'landed', landing: 'evidence.ts ANTHROPOMORPHISM_SUPPORT + NEGATIVE_INDEX[0]' },
  { id: 'R1.6', section: '§1', claim: '午后「说法没被收录」≠ 发音差 ≠ 模型不够大；封闭 intent、槽位 ≤3、第三次换手',
    status: 'assembled', landing: 'utterance.ts classifyMiss / AliasRegistry / 等价路径 + CLOSED_QUESTIONS',
    caveat: '第三次换手是等价路径不是失败降级' },
  { id: 'R1.7', section: '§1', claim: '连续三次「请再说一遍」是内容事故',
    status: 'assembled', landing: 'incidents.ts IncidentTracker + metrics.ts CONTENT_INCIDENTS' },
  { id: 'R1.8', section: '§1', claim: '投入顺序：先补说法与别名，再考虑模型（央广网/HA/S2P 证据）',
    status: 'added', landing: 'REPORT_RESIDUE.INPUT_ORDER' },
  { id: 'R1.9', section: '§1', claim: '保密仅作组合特征；单独中性、组合强提醒、四不、保健品中性',
    status: 'landed', landing: 'shield.ts SECRECY_ALONE / SECRECY_COMBINATION / FORBIDDEN_DEBATE / HEALTH_PRODUCT_REPLY' },
  { id: 'R1.10', section: '§1', claim: '傍晚：房间别名 + 设备台账 + 上次维修记录、不追问三连、不代付',
    status: 'landed', landing: 'content.ts REPAIR / speech.ts 不追问三连 / NO_PAY_RULE' },
  { id: 'R1.11', section: '§1', claim: '夜里：轻一声/移动前出声/不亮大灯/不推 500 步/非视觉传感/不凑近不上摄像头',
    status: 'landed', landing: 'scope.ts NIGHT_RULES + LIGHT_IS_HARDWARE + incidents.ts HARASSMENT_BUDGET' },
  { id: 'R1.12', section: '§1', claim: '误报必补那句、不承诺回访；留痕是给老人看的凭据不是监控素材',
    status: 'assembled', landing: 'incidents.ts falseAlarm() + speech.ts 误报安抚 + NO_PROMISES' },
  { id: 'R1.13', section: '§1', claim: '误报「狼来了」升级为设计第一原则；确认音/0.5s/可静音可贪睡/当场降档',
    status: 'added', landing: 'REPORT_RESIDUE.NO_HARASS_DEFAULTS' },
  { id: 'R1.14', section: '§1', claim: '低使用率：怕费电/怕麻烦女儿/「给孩子用的吧」；许可式话术三句',
    status: 'landed', landing: 'speech.ts NOT_FOR_ME_EXTRA + 点不坏式恐惧消除 ONLY_HARD_RULE' },
  { id: 'R1.15', section: '§1', claim: '低使用率到底是「不好用」还是「不敢用」，只有她家那台机器知道',
    status: 'open', landing: 'PILOT_LAST_GRID.mustAsk（问法已登记，答案不可由代码填）',
    caveat: '报告明确：若主因是后者，以降低操作门槛为轴的适老化内容打偏靶心' },
  { id: 'R1.16', section: '§1', claim: '「你说关就关」+ 撤机流程（不静默消失、资产导出删除、删除确认单）',
    status: 'landed', landing: 'speech.ts WITHDRAWAL_SPEECH / EXIT_PHRASES / EXIT_ASSETS / DELETION_CONFIRM' },
  { id: 'R1.17', section: '§1', claim: '卡住的地方一致：谁、多久、长什么样、她愿不愿意',
    status: 'added', landing: 'REPORT_RESIDUE.LAST_GRID_SHAPE' },
  { id: 'R1.18', section: '§1', claim: '文档答不上来：卡片印「氨氯地平片」还是「白色的那粒」',
    status: 'open', landing: 'CARD_VOICE_RULE 仅锁「嘴里和卡片同一个叫法」', caveat: '自家 A/B 项' },
  { id: 'R1.19', section: '§1', claim: '文档答不上来：新叫法/李师傅换王师傅，谁在多久内录进去',
    status: 'open', landing: 'OPERATION_BASELINE 别名与高频说法收录行（周期已登记，真机流程未跑）',
    caveat: '报告明说「真机流程没跑过」；收录责任人与时限须试点定版，不可由代码拍板' },
  { id: 'R1.20', section: '§1', claim: '文档答不上来：女儿赶不赶得来、拉家属进场后谁在场',
    status: 'open', landing: 'NOT_CONTENT_CREDIT 服务体系 + PILOT_LAST_GRID.whoPresent',
    caveat: '这是服务体系，不是话术' },
  { id: 'R1.21', section: '§1', claim: '文档答不上来：留痕会不会又变回监控',
    status: 'open', landing: 'evidence.ts 三方分离 + CONSENT_REQUIREMENTS 逐项单独同意与撤回',
    caveat: '无同时最优解，缓不缓得住要问她' },

  // §2 四句人话
  { id: 'R2.1', section: '§2', claim: '四句人话各自兑现机制 + 证据等级，不一律说成已证实',
    status: 'archived', landing: 'insight.ts FOUR_SENTENCES（4 条带 EvidenceLevel + note）' },
  { id: 'R2.2', section: '§2', claim: '四件差异化：后两件有对比支撑、前两件仍是强逻辑推断',
    status: 'landed', landing: 'evidence.ts DIFFERENTIATION + NEGATIVE_INDEX 相关条' },
  { id: 'R2.3', section: '§2', claim: '刻意不做 8 条（不弹广告/不自动续播/不用推荐拉时长/不冒充亲属/不搞数字亲人/不代签代付代授权/不输出能力下降判定/不用时长轮次做正向 KPI）',
    status: 'added', landing: 'REPORT_RESIDUE.DELIBERATE_NOT_DO（补齐 scope.ts DO_NOT 未逐条覆盖的 5 条）' },

  // §3 五包
  { id: 'R3.1', section: '§3', claim: '五包之外一律不做，按信任基线立项不按功能数立项',
    status: 'landed', landing: 'scope.ts FIRST_FIVE_PACKS / LATER_PACKS / OUT_OF_FIRST_RELEASE',
    caveat: 'N1：后续包默认开启与 §11 首发基线相悖，已登记为需求侧偏差' },
  { id: 'R3.2', section: '§3', claim: '五包各「什么算做到 / 什么情况停」',
    status: 'landed', landing: 'hardrules.ts HARD_RULES / metrics.ts CONTENT_INCIDENTS / incidents.ts STOP_ON_INCIDENT' },
  { id: 'R3.3', section: '§3', claim: '生成式只把确定事实说成人话；≥90% 需求=确定性+可复述+不越权',
    status: 'added', landing: 'REPORT_RESIDUE.GENERATIVE_SCOPE' },
  { id: 'R3.4', section: '§3', claim: '之后才上 4 项；戏曲「点得动即通过」、投入上限够用即可',
    status: 'landed', landing: 'scope.ts OPERA_INVESTMENT_CAP / LATER_PACKS / content.ts 验收口径' },
  { id: 'R3.5', section: '§3', claim: '六项停止主动投入 + 温州 3271 份问卷 65.18%',
    status: 'landed', landing: 'content.ts STOP_PROACTIVE / STOP_RULE + evidence.ts 温州问卷条' },
  { id: 'R3.6', section: '§3', claim: '五指标（不用时长轮次）；开源侧给得出信号给不出意义；依从率高 ≠ 一句话点得动',
    status: 'landed', landing: 'metrics.ts METRICS / NO_KPI / NO_KPI_REASON + insight.ts PILOT_LAST_GRID' },

  // §4 不再犯的错
  { id: 'R4.1', section: '§4', claim: '8 条被推翻/降级的前提',
    status: 'archived', landing: 'insight.ts NEGATIVE_INDEX + evidence.ts NUMBER_RULINGS',
    caveat: '详细口径以 evidence.ts 为准' },
  { id: 'R4.2', section: '§4', claim: '四组反差锁死「把单一数字写成基线承诺就是抬高证据等级」',
    status: 'archived', landing: 'insight.ts CONTRASTS + CONTRAST_DISCIPLINE + evidence_guard.ts guardClaim' },
  { id: 'R4.3', section: '§4', claim: '开源三轮结论：能替工程件、替不掉内容件；九项必须自研；刻意不吸收；GPL copyleft 替换位',
    status: 'archived', landing: 'insight.ts OPEN_SOURCE_RULING' },
  { id: 'R4.4', section: '§4', claim: '三方分离是结构产物，无同时最优解，只能靠同意+撤回缓解',
    status: 'landed', landing: 'evidence.ts 三方分离 + needs.ts N5 口径 + CONSENT_REQUIREMENTS' },
  { id: 'R4.5', section: '§4', claim: '弃用主因不是「不够聪明」：意图覆盖不足/误报/唤醒词/菜单套层/价格与付费者分离',
    status: 'added', landing: 'REPORT_RESIDUE.ABANDON_CAUSES' },
  { id: 'R4.6', section: '§4', claim: '投入压在信任类零缺陷，留存类「点得动即通过」',
    status: 'added', landing: 'REPORT_RESIDUE.INVESTMENT_SPLIT' },

  // §5 能力边界与商业口径
  { id: 'R5.1', section: '§5', claim: '整机 vs 模块：非实时/可失败/可降级/被动调用，由 OS 统一仲裁',
    status: 'assembled', landing: 'os_queue.ts OSBroadcastQueue + bridge.ts moduleOutput / s0Event' },
  { id: 'R5.2', section: '§5', claim: '播报不是 agent 输出：S0>S1>S2>S3>S4 抢占，写好的话可能一句都不播',
    status: 'assembled', landing: 'os_queue.ts submit() 抢占 + suppressed() 留痕；elder broadcast 可验' },
  { id: 'R5.3', section: '§5', claim: 'S0 急呼完全旁路生成模型；AGENTS.md 不是全局宪法；可承担度按模块重算',
    status: 'assembled', landing: 'os_queue.ts osS0Event(driverCalls=0) / CAPABILITY_SPLIT + MODULE_BOUNDARY.B3/B4' },
  { id: 'R5.4', section: '§5', claim: '双轴评分 5 个错位格全是制度要求真人在环，没有一个是模型不够强',
    status: 'added', landing: 'REPORT_RESIDUE.SERVICE_NOT_RESEARCH_SCORES' },
  { id: 'R5.5', section: '§5', claim: '商业：36 项支付目录不含设备、月租 250 进入又退出、内容运营盘 0.5–1.5 亿/年、五项决定性参数公开为零',
    status: 'landed', landing: 'evidence.ts LONG_TERM_CARE / G4_ROUGH / BUSINESS_JUDGEMENT + channel.ts commercialForm' },
  { id: 'R5.6', section: '§5', claim: '跨形态竞争：智能电视 21 家 28 款、家庭医生签约强化挤压能力判定与用药建议空间',
    status: 'landed', landing: 'evidence.ts INCUMBENT_SUPPLY / INCUMBENT_CONCLUSION' },
  { id: 'R5.7', section: '§5', claim: '十项开放项最承重只有渠道与支付方，是开模/量产/签服务承诺前唯一真正不可逆决策',
    status: 'added', landing: 'REPORT_RESIDUE.IRREVERSIBLE_TWO' },

  // §6 最后一格
  { id: 'R6.1', section: '§6', claim: '最小不可逆前提 + 小批量可回退实物；改一句老人话术成本低到每周改',
    status: 'archived', landing: 'insight.ts PILOT_LAST_GRID.stance' },
  { id: 'R6.2', section: '§6', claim: '必问一题：没听清 vs 没收录说法',
    status: 'assembled', landing: 'utterance.ts classifyMiss + PILOT_LAST_GRID.mustAsk' },
  { id: 'R6.3', section: '§6', claim: '看四件事、每周改什么、谁在场、什么时候停',
    status: 'archived', landing: 'insight.ts PILOT_LAST_GRID + last_grid.ts claimPilotMetric fail-closed' },
  { id: 'R6.4', section: '§6', claim: '话术与意图验收须含照护/临床侧参与，不只由工程与家属判读',
    status: 'added', landing: 'REPORT_RESIDUE.CLINICAL_ACCEPTANCE' },
  { id: 'R6.5', section: '§6', claim: '第二项配套实测：误报剂量—弃用拐点 + 家属摘要条目的老人/子女取舍分歧',
    status: 'archived', landing: 'insight.ts PILOT_LAST_GRID.companionTest + weeklyChange' },
  { id: 'R6.6', section: '§6', claim: '每一次修正都是换了一个与现实接触的角度，不是少读一份文献',
    status: 'added', landing: 'REPORT_RESIDUE.CONTACT_ANGLE' },

  // §7 收尾
  { id: 'R7.1', section: '§7', claim: '报告是「一份能被陈阿姨推翻的清单」',
    status: 'open', landing: 'PILOT_LAST_GRID.lastGrid', caveat: '最后一格得由她来填' },
  { id: 'R7.2', section: '§7', claim: '被推翻的四件事：数字写得比证据确定 / 推演写成需求 / 工程决策写成行业惯例 / 承载层当成业务本身',
    status: 'added', landing: 'REPORT_RESIDUE.FOUR_OVERTHROWS' },
  { id: 'R7.3', section: '§7', claim: '留下四句 + 五包零缺陷 + 负面清单 + 写明不拍板的开放项 + 一台允许每周改的机器',
    status: 'landed', landing: 'FOUR_SENTENCES / FIRST_FIVE_PACKS / NEGATIVE_INDEX / OPEN_ITEMS / OPERATION_BASELINE' },
];

/** 本轮补登记的残余条目（报告有可核查规则、此前系统完全没登记） */
export const REPORT_RESIDUE = {
  INPUT_ORDER: {
    claim: '投入顺序是先补说法与别名，再考虑模型',
    evidence: ['央广网田野「小丽你给我唱首歌」无反应、只认「小丽我想听歌」',
      'Home Assistant 官方：用自定义句子补，而不是指望本地模型听懂所有口语',
      'Speech-to-Phrase 只认封闭子集，购物清单/给定时器命名/广播开箱不可用'],
    reading: '午后接不住是「说法没被收录」，不是发音差、不是模型不够大',
    level: 'industry-observation' as EvidenceLevel,
  },
  NO_HARASS_DEFAULTS: {
    claim: '「不烦我」是一组可实现的默认行为 + 一组可测信号，不是态度',
    defaults: ['同区域动作只播一声确认音', 'TTS 流式首声约 0.5s', '提示音替代播报',
      '可静音可贪睡', '当场降档并明说「那我先不提了」'],
    principle: '误报的「狼来了」效应应升级为设计第一原则，不是体验瑕疵',
    level: 'industry-observation' as EvidenceLevel,
  },
  LAST_GRID_SHAPE: {
    claim: '卡住的地方出奇一致：谁、多久、长什么样、她愿不愿意',
    items: ['别名谁录', '同意界面长什么样', '女儿赶不赶得来', '留痕会不会变回监控',
      '卡片印哪个字', '第二天还让不让它开着'],
    reading: '书桌前补不齐这一格；统一指向真实试点而非代码',
  },
  DELIBERATE_NOT_DO: {
    claim: '刻意不做的，和要做的同样重要；边界画在哪一步比功能做多少更重要',
    items: ['不弹广告', '不自动续播到陌生内容', '不用推荐拉时长', '不冒充亲属',
      '不搞数字亲人', '不代签代付代授权', '不输出「内在能力下降」判定',
      '不用使用时长与对话轮次做正向 KPI'],
    note: '伦理指引禁止以延长时长/增强依恋为优化目标；时长上升可能是「老人被困住了」',
    existingDoNot: [...DO_NOT],
  },
  GENERATIVE_SCOPE: {
    claim: '这五包里，生成式只负责把确定的事实说成人话',
    reading: '能做 ≥90% 的需求清一色是「确定性 + 可复述 + 不越权」，这正是它们被选中的原因',
  },
  ABANDON_CAUSES: {
    claim: '弃用主因不是「不够聪明」，是「我想让它做的事它没做到，还老在旁边烦我」',
    causes: ['意图覆盖不足', '误报', '唤醒词', '菜单套层', '价格与付费者分离'],
    note: '在开源失败案例与产品级对标里反复出现',
  },
  INVESTMENT_SPLIT: {
    claim: '投入压在信任类零缺陷，留存类「点得动即通过」',
    note: '与 BASELINE_RULE「按闭环率结账、不按条目数结账」同构',
  },
  SERVICE_NOT_RESEARCH_SCORES: {
    claim: '双轴评分错位格全是制度要求真人在环，没有一个是模型不够强',
    scores: [
      { item: '误报信任修复', content: 35, wholeDevice: 90 },
      { item: '漏服处置', content: 20, wholeDevice: 90 },
      { item: '授权转移', content: 25, wholeDevice: 80 },
      { item: '资金追回', content: 10, wholeDevice: 80 },
      { item: '方言', content: 70, wholeDevice: 100 },
    ],
    reading: '它们属于服务承诺，不属于研发排期',
    landing: 'os_queue.ts SERVICE_NOT_RESEARCH（名称已登记，本轮补数字与读法）',
  },
  IRREVERSIBLE_TWO: {
    claim: '十项开放项里最承重的只有两项：渠道与支付方',
    reading: '它们是开模、量产、签服务承诺之前唯一真正不可逆的决策；其余大半是试点要回答的问题，不是开工前提',
    openItemsCount: OPEN_ITEMS.length,
    missingParams: [...G4_ROUGH.missingParams],
  },
  CLINICAL_ACCEPTANCE: {
    claim: '话术与意图验收须含照护/临床侧参与，不只由工程与家属判读',
    whoPresent: [...PILOT_LAST_GRID.whoPresent],
    note: '与「账本可信率由家庭医生或第三方抽检，不由子女单方判读」同源',
  },
  CONTACT_ANGLE: {
    claim: '每一次修正都不是因为少读一份文献，而是换了一个与现实接触的角度',
    examples: ['情感前提反转', '34.5%→35.0%', '0.54 是规划值', '38% 的限定',
      '身份类需求被判为推演', '保密降级', '方言从「语料空白」改写成「县级对齐缺口」'],
    reading: '有几条只有真机上老人一句「你给我唱首歌」接不住时才会浮出来',
  },
  FOUR_OVERTHROWS: [
    { item: '把数字写得比证据确定', landing: 'NUMBER_RULINGS + CONTRAST_DISCIPLINE' },
    { item: '把推演写成需求', landing: 'DIFFERENTIATION 强逻辑推断 + NEGATIVE_INDEX' },
    { item: '把工程决策写成行业惯例', landing: 'ARCHITECTURE_ASSUMPTIONS.level = engineering-assumption' },
    { item: '把承载层当成业务本身', landing: 'MODULE_BOUNDARY + NOT_CONTENT_CREDIT' },
  ],
} as const;

/** 覆盖判定：只依据矩阵事实，不做乐观推断 */
export function reportCoverage() {
  const by = (s: CoverStatus) => REPORT_COVERAGE.filter(r => r.status === s);
  const gate = releaseDecision();
  return {
    kind: 'final-report-coverage',
    evidenceCutoff: EVIDENCE_CUTOFF,
    scope: 'read-only：报告 7 节 → 系统落点的可穷举覆盖审计，不是功能清单',
    total: REPORT_COVERAGE.length,
    byStatus: { landed: by('landed').length, archived: by('archived').length,
      assembled: by('assembled').length, added: by('added').length, open: by('open').length },
    sections: REPORT_SECTIONS.map(x => ({ ...x })),
    bySection: Object.fromEntries([...new Set(REPORT_COVERAGE.map(r => r.section))]
      .map(s => [s, REPORT_COVERAGE.filter(r => r.section === s).length])),
    /** 排除 open 后，每条都必须有落点 */
    uncovered: REPORT_COVERAGE.filter(r => r.status !== 'open' && (!r.claim || !r.landing)).map(r => r.id),
    openRows: by('open').map(r => ({ id: r.id, claim: r.claim, caveat: r.caveat ?? '' })),
    addedRows: by('added').map(r => ({ id: r.id, claim: r.claim, landing: r.landing })),
    residueGroups: Object.keys(REPORT_RESIDUE).length,
    assemblies: INSIGHT_VERDICT.assemblies.length,
    alignment: {
      firstFivePacks: FIRST_FIVE_PACKS.length, laterPacks: LATER_PACKS.length,
      differentiation: DIFFERENTIATION.length, metrics: METRICS.length,
      noKpi: NO_KPI.length, incidents: CONTENT_INCIDENTS.length,
      numberRulings: NUMBER_RULINGS.length, openItems: OPEN_ITEMS.length,
      operationBaseline: OPERATION_BASELINE.length, notContentCredit: NOT_CONTENT_CREDIT.length,
      contrasts: CONTRASTS.length, negativeIndex: NEGATIVE_INDEX.length,
      mustSelfBuild: OPEN_SOURCE_RULING.mustSelfBuild.length,
      scopeIndex: SCOPE_INDEX.length, acceptanceCommands: ACCEPTANCE_COMMANDS.length,
      baselineRule: BASELINE_RULE,
      architectureLevel: ARCHITECTURE_ASSUMPTIONS.level,
      businessNotEstablished: BUSINESS_JUDGEMENT.businessModelNotEstablished,
      launchGate: { launchable: gate.launchable, deferred: gate.deferredCount },
    },
    verdict: {
      coverageNature: '覆盖性质可核查，不是「覆盖完成」',
      openCannotBeCoded: 'open 行是报告明确「文档答不上来」/须试点，不可由代码填；与 scorable:false 同构',
      frozenUnchanged: INSIGHT_VERDICT.frozenStatusUnchanged && INSIGHT_VERDICT.assemblyChanged,
      note: '本轮只补只读登记与覆盖矩阵；不改话术、内容包、分派、门禁、评分与暂缓项',
    },
  };
}
