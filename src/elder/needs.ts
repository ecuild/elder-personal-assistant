// 需求侧研判矩阵：只读、可核查，不改分派、不替团队拍板。
// 真源：《老人真正需要的_个人助手内容资产手册_定稿版》12 节 +
// 《老年个人助理_横向缺口补证考据分析》G1–G6，证据截点 2026-12-14。
// 与 evidence.ts 的区别：evidence 登记「证据口径」，needs 登记「需求覆盖性质与偏差」。
import { FIRST_FIVE_PACKS, LATER_PACKS, OPERATION_BASELINE, NOT_CONTENT_CREDIT } from './scope.js';
import { METRICS, NO_KPI, CONTENT_INCIDENTS } from './metrics.js';
import { OPEN_ITEMS, ACCEPTED_RESIDUE, NUMBER_RULINGS, BUSINESS_JUDGEMENT,
  DIFFERENTIATION } from './evidence.js';
import { TIERS } from './cohorts.js';
import { EVIDENCE_CUTOFF } from './types.js';

/** 手册 12 节 → 系统落点 → 覆盖性质。
 *  「已落地」只指内容/角色运行时可核查，不等于对真实老人有效。 */
export const REQUIREMENT_COVERAGE = [
  { section: '§0 定位与业务判定', landing: 'role.ts / evidence.ts / scorecard',
    nature: '已登记且未被隐去', caveat: '四件差异化中两件为强逻辑推断，非实证' },
  { section: '§1 老人视角的一天', landing: 'runtime.ts / role_runtime.ts 分派',
    nature: '内容实例已落地', caveat: '话术为样例，须真实老人/方言/户型试过' },
  { section: '§2 话术库与硬规矩', landing: 'speech.ts / hardrules.ts / audit',
    nature: '逐字锁定 + 可执行验收', caveat: '样例被升格为不可变契约（见 N3）' },
  { section: '§3 记忆清单与授权', landing: 'memory.ts / family.ts / cohorts.ts',
    nature: '机制已落地', caveat: '持证评估门控本轮补齐；留存期需 DPO 定版' },
  { section: '§4 内容库', landing: 'content.ts / scope.ts',
    nature: '登记与分派已落地', caveat: '后续包默认开启，与 §11 首发基线相悖（见 N1）' },
  { section: '§5 术语翻译表', landing: 'translate.ts（source + valid_to）',
    nature: '已落地且过期改口', caveat: '政策源维护属外部数据源，不在本包' },
  { section: '§6 拦截与边界', landing: 'shield.ts / role.ts 优先级第 0 档',
    nature: '确定性逻辑，不依赖模型', caveat: '「不辩论优于辩论」无对照数据' },
  { section: '§7 家属摘要', landing: 'family.ts / consent registry',
    nature: '机制已落地', caveat: '接收方告知与撤机话术为 G5 推断行，须法务复核' },
  { section: '§8 人群分层', landing: 'cohorts.ts（四档）',
    nature: '档位数据已落地', caveat: '失智档本轮加持证评估门控；不得设备自下结论' },
  { section: '§9 防验收串账', landing: 'scope.ts / usefulness / scorecard',
    nature: '归属显式登记', caveat: '整机能力不属本包，不计入内容账' },
  { section: '§10 五指标', landing: 'metrics.ts / usefulness',
    nature: '仅登记定义与观测方', caveat: '系统内零采集；不可自评帮助性' },
  { section: '§11 运营基线', landing: 'scope.ts / packs',
    nature: '已登记为长期成本', caveat: '无一项是一次交付；本包不能替代运营' },
  { section: '§12 不做清单与开放项', landing: 'evidence.ts / needs',
    nature: '逐条登记', caveat: '10 项开放项不拍板；数字口径以核验报告为准' },
] as const;

/** 补证 G1–G6 → 本系统取用状态 */
export const GAP_LANDING = [
  { gap: 'G1 渠道/支付结构', status: '部分补实', used: '登记官方两套验证口径与长护险最新表述',
    unresolved: '机构/家庭自费真实比例、支付形态 → 团队决策（N2）' },
  { gap: 'G2 一手用户声音', status: '已补实', used: '九组质性材料支撑「不排斥拟人」「术语映射」等结论',
    unresolved: '居家实体机器人长期追踪、方言点动基线等五项须自家做' },
  { gap: 'G3 产品级竞争', status: '已补实', used: '四件差异化分级（两对比支撑 / 两强推断）',
    unresolved: '真实活跃留存与复购、竞品内容助手定价' },
  { gap: 'G4 商业量化', status: '仍为推断', used: '粗算量级写入开放项与 usefulness',
    unresolved: '失能总人口、家庭愿付比例、租赁续租率、单户服务成本' },
  { gap: 'G5 合规落地', status: '部分补实', used: 'PIPL 单独同意 / 撤回级联 / 持证评估门控',
    unresolved: '接收方告知卡、撤机话术、删除确认单、合同边界条款须法务复核' },
  { gap: 'G6 归档材料证据基础', status: '查不到（→工程假设）', used: '明确标注，不对外称行业惯例',
    unresolved: '知识库空间维度 / P0–P4 / 十一层优先级无可核公开依据' },
] as const;

/** 需求侧偏差：本轮研判的核心结论。都不是代码 bug，是需求理解/优先级/口径的错位。 */
export const NEEDS_DEVIATIONS = [
  { id: 'N1', level: '高', title: '后续包默认开启，绕过 §11 首发基线',
    finding: 'LATER_PACKS（戏曲选段/医保政务翻译/报修台账/天气新闻）已登记，但默认分派里 OPERA_REPLY、translate、REPAIR 全部可用；手册要求「信任基线稳定前只做首发五包，做到零缺陷、每个字都试过」，§11 明说「按条目数结账会诱导做多、更新浅」。',
    impact: '需求优先级被「做多」覆盖；低帮助或未验证的消遣项与高帮助的确定性内容争同一套验收口径。',
    disposition: '团队决策项：是否按首发基线关闭后续包。系统不替团队拍板，但在 needs 中显式标出默认状态。' },
  { id: 'N2', level: '高', title: '渠道未拍板，却做成渠道无关的角色',
    finding: '§0 业务判定「商业模式当前不成立，成立条件是先定渠道与支付结构」；补证 G1 给出官方试点 ≥200 户/200 台套 与 ≥20 家/20 台套 两套口径、印证两条路内容资产不重叠；§4 明写「机构形态下该资产整体失效」。抽象化那轮把系统聚焦到通用角色，覆盖未知情况的同时也把渠道前提绕过去了。',
    impact: '「角色契约可跨渠道复用」事实上是一个未被证据支持的需求假设；补证结论相反。',
    disposition: '不拍板开放项。角色契约仅作为内容/护栏运行时；渠道一旦定下，内容资产需按渠道重新裁剪。' },
  { id: 'N3', level: '高', title: '话术样例被升格为不可变契约',
    finding: '手册开篇「所有话术为内容样例，须在真实老人、真实方言、真实户型里试过才算数」；§11 运营基线要求季度 + 每次误报复盘，产出物是「话术改了哪一句」。工程上 SPEECH 常量逐字锁定、audit 逐字验收、README 写「不得改写成更顺口的说法」。',
    impact: '工程严谨方向与需求迭代方向相反：未验证样例被固化，反而阻碍 §11 要求的复盘改句；也让「零缺陷」容易被误读成「话术已验证」。',
    disposition: '口径修正：逐字锁定是**当前版本的回归基线**，不是话术有效性的结论；须保留可替换实例（ContentProvider / replaceMatchers）与季度改句流程。' },
  { id: 'N4', level: '中', title: '持证评估约束声明了但运行时未生效',
    finding: '§3 授权变更「一律由持证人员或社区评估结果驱动，设备侧只做交互方式偏好调整」；WS/T 888—2026 要求评估人员培训考核合格；补证 G5 列为原文义务。cohorts.ts 的 canActivate 此前只在测试里被调，传 cohort=dementia 即可直接切档。',
    impact: '需求侧合规约束没落地，设备侧可绕过持证评估启用失智档。',
    disposition: '**本轮已修**：运行时加 certifiedAssessment 门控，无评估时回退默认档并在 trace 留痕，不输出能力判定。' },
  { id: 'N5', level: '中', title: '三方分离「无同时最优解」被读成可解',
    finding: '§12 可接受残留明写「三方分离导致付费者与使用者满意度在若干条目符号相反，只能靠逐项单独同意 + 撤回级联缓解，无同时最优解」；系统用 ConsentRegistry 做了机制，但护栏层「已成立」的措辞容易让评审误以为满意度可同时最优。',
    impact: '预期管理失真，可能诱发以「子女可感知」为唯一理由的排序权重（§0 明确不承诺）。',
    disposition: 'usefulness / needs 显式声明无同时最优解；机制只是缓解，不是解法。' },
  { id: 'N6', level: '低', title: '「首发场景 2 个还是 3 个」被默认按全做',
    finding: '§12 把首发场景数量列为不拍板开放项，系统首发五包 + 后续包同时可分派，等于按「全做」默认。',
    impact: '开放项被实现细节偷偷拍板；首发包数量本应由真实试点与渠道决策，不由默认分派顺序决定。',
    disposition: '并入 N1 由团队一次性决策；needs 中标注为未拍板。' },
] as const;

/** 需求侧不能由代码拍板的事 */
export const NEEDS_NOT_CODE_DECIDABLE = [
  ...OPEN_ITEMS,
  'G5 推断行的法务复核（接收方告知卡、撤机话术、删除确认单、合同边界条款）',
  'G6 架构主张标注为工程假设',
  '首发基线是否关闭后续包（N1）',
  '渠道一旦定下后内容资产的裁剪（N2）',
  '话术在真实老人/方言/户型里试过并季度改句（N3）',
  '五指标由外部观测方采集（§10）',
];

/** 需求侧下一步：做减法与拍板，不是加功能 */
export const NEEDS_NEXT = [
  'P0 团队决策：渠道机构 vs 家庭（决定内容资产是否整体裁剪）',
  'P0 团队决策：首发基线是否只留五包 / 首发场景 2 个还是 3 个',
  'P1 把话术降级为「当前版本回归基线」，建立季度改句与误报复盘的运营流程',
  'P1 接真模型 + 20–30 户真实部署试点，采 §10 五指标与方言点动基线',
  'P2 按试点结果验证四件差异化里两件强逻辑推断，再决定内容投入上限',
];

/** 需求侧结论 */
export const NEEDS_VERDICT = {
  newFeaturesNeeded: false,
  summary: '需求侧没有新功能要做，需要的是**做减法、拍板、把样例还原为可迭代资产**；本轮唯一落地的是 N4 持证评估门控（合规约束，不是新功能）。',
  requirementFit: '作为内容/护栏运行时与手册定位一致；全条件口径下作为「居家老人个人助手」产品仍不成立，须先定渠道与支付结构（该判定在技术与业务形态双轨口径下列为暂缓项，见 release.ts）。',
  helpfulness: '不可评分；分母尚未建立，见 §10 与 usefulness。',
  evidenceCutoff: EVIDENCE_CUTOFF,
};

export function needsDescriptor() {
  return {
    kind: 'requirements-side-review',
    evidenceCutoff: EVIDENCE_CUTOFF,
    scope: '只研判需求覆盖、优先级、口径与未拍板项；不改分派语义、不替团队拍板开放项',
    coverage: REQUIREMENT_COVERAGE.map(x => ({ ...x })),
    gaps: GAP_LANDING.map(x => ({ ...x })),
    deviations: NEEDS_DEVIATIONS.map(x => ({ ...x })),
    firstFivePacks: [...FIRST_FIVE_PACKS], laterPacks: [...LATER_PACKS],
    baselineIsOngoingCost: OPERATION_BASELINE.length,
    notContentCredit: [...NOT_CONTENT_CREDIT],
    metrics: METRICS.map(m => ({ name: m.name, observer: m.observer, inSystem: false })),
    noKpi: [...NO_KPI], incidents: [...CONTENT_INCIDENTS],
    cohorts: TIERS.map(t => ({ id: t.id, label: t.label,
      requiresCertifiedAssessment: t.requiresCertifiedAssessment })),
    differentiationGrading: DIFFERENTIATION,
    openItems: [...OPEN_ITEMS], acceptedResidue: [...ACCEPTED_RESIDUE],
    numberRulings: [...NUMBER_RULINGS], business: { ...BUSINESS_JUDGEMENT },
    notCodeDecidable: NEEDS_NOT_CODE_DECIDABLE,
    next: [...NEEDS_NEXT],
    verdict: { ...NEEDS_VERDICT },
  };
}
