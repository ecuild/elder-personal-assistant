// 最终报告启发归档：只读，把《中国老年人个人助理_最终报告》里能收紧系统的部分收口。
// 关键判定：这份报告给的是**边界与证据等级纪律**，不是新功能清单。
// 所以本模块只登记口径、归属、反差与试点问法；不改分派、不加话术、不加内容包、不放宽门禁。
// 数值一律从现成模块取，不复制常量（防口径漂移）。
import type { EvidenceLevel } from './types.js';
import { FIRST_FIVE_PACKS, NOT_CONTENT_CREDIT, CREDIT_STATEMENT, LATER_PACKS } from './scope.js';
import { DIFFERENTIATION, G4_ROUGH, PILOT_THRESHOLDS, NUMBER_RULINGS,
  ARCHITECTURE_ASSUMPTIONS } from './evidence.js';
import { METRICS } from './metrics.js';
import { releaseDecision } from './release.js';
import { EVIDENCE_CUTOFF } from './types.js';

/** 报告与既有文档的分工 + 合成场景声明（最容易被引错的一条） */
export const REPORT_ALIGNMENT = {
  source: '中国老年人个人助理_最终报告.md（落地版）',
  division: [
    { doc: '定稿版 v4', role: '话术与内容的唯一真源，一字不改' },
    { doc: '总收尾整合报告', role: '总账与版本链' },
    { doc: '本落地版', role: '把规则放回一个老人家里，回答解决什么问题/先做哪几件/怎么算帮到了' },
  ],
  sceneDeclaration: '陈阿姨、户型、时点均为**合成场景设定**，用于逐条走规则；不是一手材料、不得当证据引用',
  businessCenter: ['有人替我记着', '有人替我说清楚', '有人不骗我', '有人不烦我'],
  excludedRule: '任何规则归不进这四句，就不属于本报告',
  evidenceCutoff: EVIDENCE_CUTOFF,
} as const;

/** 四句人话 → 系统落点 → 证据等级（用现成等级词汇，不一律说成"已证实"） */
export const FOUR_SENTENCES: Array<{
  sentence: string; landing: string; mechanism: string; level: EvidenceLevel; note: string;
}> = [
  { sentence: '有人替我记着', landing: 'ledger.ts / memory.ts / family.ts',
    mechanism: '不自欺账本：未确认 ≠ 已服；留痕（谁确认/驳回、何时）比话术更能建立信任；家属摘要逐项单独同意、撤回级联、留存期到期即删',
    level: 'strong-inference', note: '账本语义与"不丢面子拦截"是强逻辑推断，无对照研究' },
  { sentence: '有人替我说清楚', landing: 'speech.ts / translate.ts / content.ts / runtime.ts',
    mechanism: '别名是一等公民；说法收录优先于模型升级；术语重命名用老人已有的生活词；绕弯信号当场促成真人连接、不进家属摘要',
    level: 'industry-observation', note: '别名/收录有开源工程实践佐证；绕弯孤独信号为推演，须自家验证' },
  { sentence: '有人不骗我', landing: 'shield.ts / role.ts / translate.ts / release.ts',
    mechanism: '缩承诺；政策答案带适用条件+来源+属地+valid_to，过期改口；医疗一律引向家庭医生；身份触发式重申；"保密"仅作组合特征',
    level: 'authoritative', note: '伦理指引条文可核；短句/禁指代词/禁反问仍是待 A/B 验证项' },
  { sentence: '有人不烦我', landing: 'scope.ts / speech.ts / role.ts',
    mechanism: '语音与提醒链路离线为默认态；同区域仅确认音、提示音替代播报；骚扰预算一天几次封顶可查；第三次换手是等价路径不是失败降级',
    level: 'industry-observation', note: '有开源产品化实践佐证；N=16 是偏好/接受度小样本，不外推任务成功率' },
];

/** 整机 vs 模块：报告对系统语义最实质的一条收紧 */
export const MODULE_BOUNDARY = {
  role: '改造后的通用 agent 只是整机里一个**非实时、可失败、可降级、被动调用**的对话式意图理解与业务编排模块，与移动导航、传感器急呼、语音前端、内容播放、通信并列，由 OS 统一仲裁',
  rules: [
    { id: 'B1', rule: 'S0 急呼完全旁路生成模型：传感器 → OS 实时链路；agent 只收「事件已闭环」摘要',
      landing: 'src/elder/bridge.ts 的 toolCalls 恒空 + §9 归属' },
    { id: 'B2', rule: '播报不是 agent 输出：只吐「动作码 + 待播报文案」，OS 播报队列按 S0>S1>S2>S3>S4 抢占，写好的话可能一句都不播',
      landing: '对 ElderRoleDriver 返回 content 的口径标注（不改行为）' },
    { id: 'B3', rule: 'AGENTS.md 不是全局宪法，作用域仅本模块会话；K3 空间数据、状态真源、云出口都不归模块',
      landing: 'src/instructions.ts / config_layer.ts 的作用域边界' },
    { id: 'B4', rule: '可承担度按模块重算：跌倒整机 90%/模块 0%；服药提醒 95%/70%；协同摘要 90%/40%',
      landing: 'scope.ts CREDIT_STATEMENT + NOT_CONTENT_CREDIT' },
    { id: 'B5', rule: '差额是分工，不是能力不足，不能混进模块 KPI',
      landing: 'metrics.ts NO_KPI + final.ts 口径索引' },
  ],
  creditStatement: CREDIT_STATEMENT,
} as const;

/** 四组反差 → 一条纪律（防"把单一数字写成基线承诺"） */
export const CONTRASTS = [
  { name: 'Seeed 跌倒召回', a: '内部 95.8%', b: '外部（含远景与遮挡）52.9%–58.8%',
    reading: '把信任建在识别精度上，塌得很快' },
  { name: 'HA 树莓派 4', a: 'Whisper 约 8 秒', b: 'Speech-to-Phrase <1 秒（但只覆盖封闭命令子集）',
    reading: '投入顺序是先补说法与别名，再考虑模型' },
  { name: 'Dosezy 两类数字', a: 'N=16 位 61–76 岁可用性实验', b: '跨 5 台设备 99/100 告警 ≤5.0s 基准',
    reading: '性质不同不可互相加强' },
  { name: 'FireRedASR', a: '普通话 4 集 CER 2.89%', b: '方言 19 集 CER 11.55%',
    reading: '通用方言 ASR 有 Apache-2.0 供给，真缺口是县一级口音对齐语料' },
] as const;

export const CONTRAST_DISCIPLINE =
  '把单一数字写成基线承诺，就是系统性抬高证据等级；已有 NUMBER_RULINGS 与 pending-ab / strong-inference 等级标签承载此纪律';

/** 开源侧归位结论：能替工程件，替不掉内容件 */
export const OPEN_SOURCE_RULING = {
  gapVerdict: '八项缺口 5 无 3 部分 0 有；九项必须自研',
  mustSelfBuild: [
    '中文话术库', 'PIPL 逐项单独同意与撤回级联', 'geo_scope/valid_to 过期改口',
    '四层人群内容档', '五指标基线', '长护险/机构渠道适配',
    '关系终止话术与资产导出删除', '县一级口音对齐语料与采集同意',
    '"没确认就是没确认"账本语义',
  ],
  deliberatelyNotAbsorbed: ['端口命令', '许可证流程', 'star', 'Wilson CI 与 p 值',
    '组件目录', '线索分级'],
  selectionRule: '判断标准是「能不能回答老人因此听到/记住/被挡掉/被少打扰了什么」',
  licenseNote: 'GPL-3.0-or-later（Piper piper1-gpl、eSpeak NG）在固件/镜像分发时触发 copyleft，须留替换位',
  disclaimerNote: '开源项目的「非医疗器械/非紧急响应认证」是社区免责，替代不了本品合同与责任边界',
} as const;

/** 最后一格：20–30 户试点，问什么、看什么、什么时候停。与 scorable:false 同构 */
export const PILOT_LAST_GRID = {
  stance: '不是「万无一失再动手」，是最小不可逆前提 + 小批量可回退实物：锁死渠道、支付方、合规红线，其余做成可改的话术/别名表/内容档/阈值',
  mustAsk: '「你最想让设备做、它没做到的一件事」，到底是**没听清**，还是**没收录你的说法**？',
  whyAsk: '两个原因对应完全不同的钱（换模型 vs 收录别名与说法）；「放那个……电视里放过的那段」是分水岭试金石',
  watch: [
    '第二天还让不让它开着（弃用/绕过追踪：关路由器、拔电源、放进储物间）',
    '她自己的词进没进系统（别名与高频说法收录后的点动成功率，按首次接触统计、按方言区分）',
    '误报之后还当不当真（误报剂量—弃用拐点 + 补那句话有没有用）',
    '被要求关闭的功能数（「别提了/关掉/不用你管」，按功能分；配合撤回操作次数，防「忍着不说」低估）',
  ],
  weeklyChange: ['别名与高频说法收录表', '拦截与安抚话术', '骚扰预算档位',
    '家属摘要条目（老人/子女取舍分歧要实测）'],
  whoPresent: ['老人本人', '家属', '社区服务方', '家庭医生'],
  stopWhen: [
    '信任类出现任一内容事故（误报后没补那句、同一件事一天说第三遍、连续三次「请再说一遍」、摘要里出现已撤回内容、过期译文继续作答）即回退当周改动',
    '误报累积到家属不再当真，停推新增告警类内容先修阈值',
    '老人明确说「不打了/关掉」，当场降档且不再提',
  ],
  companionTest: '误报剂量—弃用拐点 + 家属摘要条目的老人/子女取舍分歧',
  lastGrid: '最后一格得由她来填 —— 与 helpfulness.scorable:false 同构，系统内不可代填',
} as const;

/** 不再犯的错：被推翻/降级的前提（详细口径以 evidence.ts 为准，此处只做归档索引） */
export const NEGATIVE_INDEX = [
  { claim: '老人排斥拟人陪伴', ruling: '前提反转：禁的是以延长时长/增强依恋为优化目标，不是禁止依恋发生' },
  { claim: '被低估的身份类需求', ruling: '12 项里仅 3 项有实证，随礼记账/养花/麻将/带孙辈等「刚需」检索零命中' },
  { claim: '话术硬规则（短句/禁指代词/数字口语化/禁反问）', ruling: '降为待 A/B 验证项，唯一升硬规则的是「点不坏」式恐惧消除' },
  { claim: '90%→40% 语用活跃度 / 70~74 转折点', ruling: '150 人单城调查 + 50 名男性高知小样本被拼成一条全国曲线' },
  { claim: '34.5% / 0.54 / 87.7%/62.3%/250 万人次', ruling: '分别是 45–64 岁组、2025 规划目标值、查无实据已删' },
  { claim: '95%→不足 60% 方言宿命', ruling: '媒体匿名单案例；广州团队 3 个月六成→九成是反例，落差是语料投入的函数' },
  { claim: '保密=最高精度信号', ruling: '38% 是 AI 换脸拟声类案件中老年受害人占比；保密降为组合特征' },
  { claim: '中文方言语料近乎空白', ruling: '通用方言 ASR 已有 Apache-2.0 供给，真缺口是县一级口音对齐语料与采集同意' },
  { claim: '把工程决策写成行业惯例', ruling: 'ARCHITECTURE_ASSUMPTIONS 已标 engineering-assumption，不得对外称有据可依' },
] as const;

/** 本轮优化性质：FROZEN 不变，只收口边界与证据等级口径 */
export const INSIGHT_VERDICT = {
  frozenStatusUnchanged: true,
  /** 冻结的是话术条目、内容包与门禁判定；装配层按报告启发继续收敛 */
  contentFrozenUnchanged: true,
  assemblyChanged: true,
  nature: '归档层 + 装配层实质改造：把报告启发收进边界/证据等级/试点问法，并把「模块≠整机」「说法收录优先」「拒绝抬高证据等级」「最后一格不可代填」做成可拒绝、可仲裁、可触发的运行时机制',
  assemblies: [
    'os_queue.ts：OS 播报队列按 S0>S1>S2>S3>S4 抢占、被抢占文案留痕、写好的话可能一句都不播',
    'bridge.ts：chat 产出动作码入队，content 降级为模块内契约；s0Event() 完全旁路、driverCalls=0',
    'utterance.ts：classifyMiss 分水岭（没听清 vs 没收录说法）、AliasRegistry 可整体替换、第三次换手为等价路径',
    'evidence_guard.ts：guardClaim 拒绝 strong-inference/工程假设说成已证实、合成场景不得当证据、四句人话准入',
    'incidents.ts：五类内容事故可触发、骚扰预算封顶、当场降档、回退当周改动',
    'last_grid.ts：claimPilotMetric 对五指标一律 fail-closed，与 scorable:false 同构',
  ],
  systemLevelTakeaways: [
    '模块 ≠ 整机：ElderRoleDriver 返回的 content 是模块内契约，整机播报由 OS 队列 S0>S4 抢占，写好的话可能一句都不播（已做成队列行为）',
    '证据等级纪律进代码：合成场景不得当证据、四组反差不得写成基线承诺、强逻辑推断不得说成已证实差异化（已做成可拒绝门控）',
    '最后一格不可代填：试点必问一题与看四件事归属真实老人，与 scorable:false 同构，不进 launchable（已做成 fail-closed）',
  ],
  notDone: ['不新增内容包', '不新增话术', '不改 loop.ts / tools.ts 执行语义',
    '不改 launchable / 64/70 / 19 项暂缓', '不把合成场景当一手材料',
    '不把试点指标做成系统内可采集值', '不改 §9 六项外部归属'],
} as const;

export function insightDescriptor() {
  const gate = releaseDecision();
  return {
    kind: 'final-report-insight',
    evidenceCutoff: EVIDENCE_CUTOFF,
    scope: 'read-only-archive：边界与证据等级口径，非功能清单',
    report: { ...REPORT_ALIGNMENT,
      division: REPORT_ALIGNMENT.division.map(x => ({ ...x })),
      businessCenter: [...REPORT_ALIGNMENT.businessCenter] },
    fourSentences: FOUR_SENTENCES.map(x => ({ ...x })),
    moduleBoundary: { ...MODULE_BOUNDARY,
      rules: MODULE_BOUNDARY.rules.map(x => ({ ...x })) },
    contrasts: CONTRASTS.map(x => ({ ...x })), contrastDiscipline: CONTRAST_DISCIPLINE,
    openSource: { ...OPEN_SOURCE_RULING,
      mustSelfBuild: [...OPEN_SOURCE_RULING.mustSelfBuild],
      deliberatelyNotAbsorbed: [...OPEN_SOURCE_RULING.deliberatelyNotAbsorbed] },
    pilot: { ...PILOT_LAST_GRID, watch: [...PILOT_LAST_GRID.watch],
      weeklyChange: [...PILOT_LAST_GRID.weeklyChange], whoPresent: [...PILOT_LAST_GRID.whoPresent],
      stopWhen: [...PILOT_LAST_GRID.stopWhen] },
    negativeIndex: NEGATIVE_INDEX.map(x => ({ ...x })),
    /** 与既有模块的对齐证据（数值取自现成模块，不复制常量） */
    alignment: {
      firstFivePacks: [...FIRST_FIVE_PACKS], laterPacks: [...LATER_PACKS],
      notContentCredit: [...NOT_CONTENT_CREDIT],
      differentiation: DIFFERENTIATION.map(d => ({ item: d.item, basis: d.basis })),
      metrics: METRICS.map(m => m.name),
      missingParams: [...G4_ROUGH.missingParams],
      pilotThresholds: PILOT_THRESHOLDS,
      numberRulings: [...NUMBER_RULINGS],
      architectureAssumptionsLevel: ARCHITECTURE_ASSUMPTIONS.level,
      launchGate: { launchable: gate.launchable, deferred: gate.deferredCount,
        limitation: gate.limitation },
    },
    verdict: { ...INSIGHT_VERDICT,
      systemLevelTakeaways: [...INSIGHT_VERDICT.systemLevelTakeaways],
      notDone: [...INSIGHT_VERDICT.notDone] },
  };
}
