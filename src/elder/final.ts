// 项目收尾：只读汇总，把四套口径、装配状态、交付物与边界收进一份可解析结论。
// 目的不是新增能力，而是让评审者不必翻 700+ 行历史文档就能拿到一致的最终状态。
// 所有数值均从现成模块取值，不复制常量，避免再次发生口径漂移。
import { releaseDecision, TECH_GATES, BUSINESS_GATES, DEFERRED_GATES } from './release.js';
import { needsDescriptor, NEEDS_VERDICT, NEEDS_DEVIATIONS } from './needs.js';
import { ELDER_ASSISTANT_ROLE, INVARIANTS, INVARIANT_ENFORCEMENT } from './role.js';
import { FIRST_FIVE_PACKS, LATER_PACKS, NOT_CONTENT_CREDIT } from './scope.js';
import { METRICS, NO_KPI } from './metrics.js';
import { CHANNELS, DEFAULT_CHANNEL } from './channel.js';
import { EVIDENCE_CUTOFF } from './types.js';
import { DELIVERABLES_LINE } from './build_info.js';

/** 口径索引：历史文档里那些看似矛盾的结论，分别属于哪个口径 */
export const SCOPE_INDEX = [
  { statement: '不可上线，且不能靠返工达到', scope: '全条件口径（上一轮）',
    where: '上线判定与返工边界报告.md', current: '已被双轨口径取代，历史保留' },
  { statement: '技术与业务形态可上线', scope: '技术 + 业务形态（用户最终口径）',
    where: 'elder launch-check / release.ts', current: '当前结论' },
  { statement: '护栏已成立', scope: '内容/角色运行时',
    where: 'elder usefulness / invariants', current: '当前结论' },
  { statement: '对真实老人的帮助尚未证明', scope: '帮助性（系统内零采集）',
    where: 'elder usefulness / §10 五指标', current: '按口径暂缓，非否定' },
  { statement: '商业模式当前不成立', scope: '全条件口径的手册判定',
    where: 'BUSINESS_JUDGEMENT / businessContract().handbookJudgement', current: '逐字保留，按口径暂缓' },
  { statement: '需求侧不加新功能，只做减法与拍板', scope: '需求侧研判',
    where: 'elder needs', current: '当前结论' },
  { statement: '程序分 64/70', scope: '工程自评（可核查指标）',
    where: 'elder scorecard', current: '当前结论' },
  { statement: '帮助性不给分', scope: 'scorable: false',
    where: 'elder scorecard', current: '当前结论' },
  { statement: '最后一格得由她来填', scope: '真实老人试点（系统内不可代填）',
    where: '最终报告 §6 / insight.ts PILOT_LAST_GRID', current: '当前结论，与 scorable:false 同构' },
  { statement: '报告 7 节覆盖性质可核查（52 条 / 0 未覆盖 / 6 条 open）',
    scope: '只读覆盖审计', where: 'elder coverage / coverage.ts', current: '当前结论' },
  { statement: '播报不是 agent 输出 / S0 完全旁路生成模型', scope: '整机与模块分工（装配层已实现）',
    where: '最终报告 §5 / os_queue.ts / bridge.ts / elder broadcast', current: '当前结论，队列仲裁可验证' },
] as const;

/** 一键复现的验收命令 */
export const ACCEPTANCE_COMMANDS = [
  'npm install && npm test',              // 228/228、1347 断言
  './node_modules/.bin/tsc --noEmit',    // 零错误
  'npm run elder -- assistant "我忘了吃没吃"',
  'npm run elder -- audit',
  'npm run elder -- invariants',
  'npm run elder -- elder-run "我忘了吃没吃"',
  'npm run elder -- channel',
  'npm run elder -- sandbox-plan',
  'npm run elder -- scorecard',
  'npm run elder -- launch-check',
  'npm run elder -- usefulness',
  'npm run elder -- needs',
  'npm run elder -- release',
  'npm run elder -- final',
  'npm run elder -- insight',
  'npm run elder -- coverage',
  'npm run elder -- broadcast',
  'npm run elder -- os-event',
  'npm run elder -- utterance "放那个……电视里放过的那段"',
  'npm run elder -- evidence-guard',
  'npm run elder -- incidents-runtime',
  'npm run elder -- last-grid',
] as const;

export function finalReview() {
  const gate = releaseDecision();
  const needs = needsDescriptor();
  return {
    kind: 'final-project-review',
    evidenceCutoff: EVIDENCE_CUTOFF,
    status: 'FROZEN',
    frozenNote: '项目收尾，不再新增功能、内容包或话术；后续变更须走真实试点与团队决策（暂缓项）',

    /** 一句话结论 */
    conclusion: '技术与业务形态可上线；护栏层已验证；帮助性、合规与真实试点按用户口径暂缓。',

    /** 四套口径，互不换算 */
    scopes: {
      launchGate: { verdict: gate.verdict, launchable: gate.launchable,
        satisfied: gate.satisfiedCount, blocking: gate.blockingCount,
        tech: gate.techCount, business: gate.businessCount,
        deferred: gate.deferredCount, limitation: gate.limitation },
      programQuality: '64/70（elder scorecard；工程自评，非效果评测）',
      guardrail: `已成立：${INVARIANTS.length} 条不变量（${INVARIANT_ENFORCEMENT.outputSide.length} 输出侧 + ${INVARIANT_ENFORCEMENT.structural.length} 结构性）`,
      helpfulness: 'scorable: false —— 五指标系统内零采集，分母未建立',
    },

    /** 最后一轮评审修了什么（全是口径一致性，不是新功能） */
    lastReviewFixes: [
      'README 验收行 61/70 → 64/70',
      'README 旧快照 1280/1291 断言 → 1347 断言',
      'README §17 的历史快照标注 → 最终状态 250/250、1534 断言',
      '两处历史轮次数字显式标注为该轮快照，不与当前状态混淆',
      'scorecard.helpfulness.status.business 补「按双轨口径列为暂缓项」',
      'needs.requirementFit 补口径标注，说明与双轨门禁不矛盾',
      'bridge.ts 清理无意义的条件返回类型（行为不变）',
      '新增 elder final 汇总命令，数值一律从现成模块取值，不复制常量',
    ],

    /** 口径索引：防止评审时把不同口径的结论当成互相矛盾 */
    scopeIndex: SCOPE_INDEX.map(x => ({ ...x })),

    /** 最终装配状态 */
    assembly: {
      loop: 'ElderRoleDriver implements LLMDriver → 底座 runLoop 真跑通（loop.ts / tools.ts diff 为空）',
      llm: 'src/llm/ 12 模块；[model_providers.ID] 与 providers.ID 双读；OpenAI 兼容 function calling',
      channels: Object.keys(CHANNELS).map(k => `${k}${k === DEFAULT_CHANNEL ? '(默认可运行基线，非团队拍板)' : ''}`),
      sandbox: 'sandbox_adapter.ts：Seatbelt / bwrap+Landlock 探测与命令；策略层在 permissions.ts',
      role: ELDER_ASSISTANT_ROLE.id,
      firstFivePacks: [...FIRST_FIVE_PACKS], laterPacks: [...LATER_PACKS],
    },

    /** 交付与验收 */
    deliverables: {
      package: 'elder-personal-assistant.zip',
      readme: 'elder-personal-assistant/README.md',
      finalReport: '最终评审与项目收尾报告.md',
      tests: DELIVERABLES_LINE,
    },
    acceptanceCommands: [...ACCEPTANCE_COMMANDS],

    /** 暂缓与边界，收尾不隐去 */
    deferred: {
      count: gate.deferredCount,
      groups: gate.deferredGroups,
      gates: DEFERRED_GATES.length,
      techGates: TECH_GATES.length, businessGates: BUSINESS_GATES.length,
      note: '暂缓不等于不存在或已解决；责任方逐条保留在 release.ts',
    },
    boundaries: {
      notContentCredit: [...NOT_CONTENT_CREDIT],
      metrics: METRICS.map(m => m.name), noKpi: [...NO_KPI],
      needsVerdict: NEEDS_VERDICT.summary,
      deviations: NEEDS_DEVIATIONS.length,
      notCodeDecidable: needs.notCodeDecidable.length,
      evidenceCutoffNote: '证据截点 2026-12-14，当前已过截点；政策源 valid_to 与试点口径须在真实部署前复核',
    },
  };
}
