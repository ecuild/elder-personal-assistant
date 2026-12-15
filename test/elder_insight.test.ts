// 最终报告启发归档防回归：合成场景声明、四句人话等级、模块≠整机、反差纪律、试点最后一格、FROZEN 不变
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { insightDescriptor, REPORT_ALIGNMENT, FOUR_SENTENCES, MODULE_BOUNDARY,
  CONTRASTS, OPEN_SOURCE_RULING, PILOT_LAST_GRID, NEGATIVE_INDEX, INSIGHT_VERDICT } from '../src/elder/insight.js';
import { SCOPE_INDEX, ACCEPTANCE_COMMANDS } from '../src/elder/final.js';
import { releaseDecision } from '../src/elder/release.js';
import { elderDriver } from '../src/elder/bridge.js';
import { FIRST_FIVE_PACKS, NOT_CONTENT_CREDIT, CREDIT_STATEMENT } from '../src/elder/scope.js';
import { DIFFERENTIATION } from '../src/elder/evidence.js';
import { METRICS } from '../src/elder/metrics.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('合成场景声明：陈阿姨是设定，不得当证据引用', () => {
  assert.ok(REPORT_ALIGNMENT.sceneDeclaration.includes('不得当证据引用'));
  assert.equal(REPORT_ALIGNMENT.businessCenter.length, 4);
  assert.ok(REPORT_ALIGNMENT.excludedRule.includes('四句'));
  assert.equal(REPORT_ALIGNMENT.division.length, 3);
  assert.ok(REPORT_ALIGNMENT.division[0].role.includes('唯一真源'));
  const d = insightDescriptor();
  assert.equal(d.evidenceCutoff, '2026-12-14');
  assert.equal(d.scope.includes('read-only-archive'), true);
});

test('四句人话逐条带证据等级，强逻辑推断不得说成已证实', () => {
  assert.equal(FOUR_SENTENCES.length, 4);
  assert.deepEqual(FOUR_SENTENCES.map(x => x.sentence), REPORT_ALIGNMENT.businessCenter);
  for (const x of FOUR_SENTENCES) {
    assert.ok(x.landing.length > 4 && x.mechanism.length > 20 && x.note.length > 8,
      `${x.sentence} 须有落点/机制/限定`);
  }
  const inference = FOUR_SENTENCES.filter(x => x.level === 'strong-inference');
  assert.ok(inference.length >= 1);
  assert.ok(inference.every(x => x.note.includes('推断') || x.note.includes('无对照')));
  assert.ok(!JSON.stringify(FOUR_SENTENCES).includes('已证实的差异化'));
});

test('模块 ≠ 整机：S0 旁路、播报队列抢占、可承担度重算', () => {
  assert.equal(MODULE_BOUNDARY.rules.length, 5);
  const joined = MODULE_BOUNDARY.rules.map(r => r.rule).join('|');
  assert.ok(joined.includes('S0 急呼完全旁路生成模型'));
  assert.ok(joined.includes('S0>S1>S2>S3>S4'));
  assert.ok(joined.includes('写好的话可能一句都不播'));
  assert.ok(joined.includes('AGENTS.md 不是全局宪法'));
  assert.ok(joined.includes('整机 90%/模块 0%'));
  assert.equal(MODULE_BOUNDARY.creditStatement, CREDIT_STATEMENT);
  // bridge descriptor 只补口径标注，行为不变
  const desc = elderDriver().descriptor();
  assert.ok(desc.moduleContractNote.includes('S0>S4 抢占'));
  assert.equal(desc.toolCalls, 'always empty（§9 内容层不执行动作）');
});

test('bridge 行为不变：仍不发起工具调用、仍可正常回复', async () => {
  const d = elderDriver();
  const r = await d.chat([{ role: 'user', content: '我忘了吃没吃' }], ['grep', 'read']);
  assert.ok(r.content.includes('没确认'));
  assert.deepEqual(r.toolCalls, []);
  assert.equal(d.turns.length, 1);
});

test('四组反差与一条纪律：反对把单一数字写成基线承诺', () => {
  assert.equal(CONTRASTS.length, 4);
  for (const c of CONTRASTS) assert.ok(c.a.length > 3 && c.b.length > 3 && c.reading.length > 6);
  assert.ok(JSON.stringify(CONTRASTS).includes('95.8%'));
  assert.ok(JSON.stringify(CONTRASTS).includes('52.9%'));
  assert.ok(insightDescriptor().contrastDiscipline.includes('系统性抬高证据等级'));
});

test('开源侧归位：九项必须自研、刻意不吸收、许可证与免责边界', () => {
  assert.equal(OPEN_SOURCE_RULING.mustSelfBuild.length, 9);
  assert.ok(OPEN_SOURCE_RULING.mustSelfBuild.includes('"没确认就是没确认"账本语义'));
  assert.equal(OPEN_SOURCE_RULING.gapVerdict, '八项缺口 5 无 3 部分 0 有；九项必须自研');
  assert.ok(OPEN_SOURCE_RULING.deliberatelyNotAbsorbed.includes('star'));
  assert.ok(OPEN_SOURCE_RULING.selectionRule.includes('被少打扰了什么'));
  assert.ok(OPEN_SOURCE_RULING.licenseNote.includes('copyleft'));
  assert.ok(OPEN_SOURCE_RULING.disclaimerNote.includes('替代不了本品合同'));
});

test('最后一格：试点必问一题、看四件事、什么时候停，且不可由系统代填', () => {
  assert.ok(PILOT_LAST_GRID.mustAsk.includes('没听清'));
  assert.ok(PILOT_LAST_GRID.mustAsk.includes('没收录你的说法'));
  assert.equal(PILOT_LAST_GRID.watch.length, 4);
  assert.ok(PILOT_LAST_GRID.watch[0].includes('第二天还让不让它开着'));
  assert.equal(PILOT_LAST_GRID.whoPresent.length, 4);
  assert.equal(PILOT_LAST_GRID.stopWhen.length, 3);
  assert.ok(PILOT_LAST_GRID.lastGrid.includes('scorable:false'));
  assert.ok(PILOT_LAST_GRID.stance.includes('可回退'));
});

test('负面清单与归档：9 条不再犯的错，数值取自现成模块', () => {
  assert.equal(NEGATIVE_INDEX.length, 9);
  for (const x of NEGATIVE_INDEX) assert.ok(x.claim.length > 4 && x.ruling.length > 8);
  const d = insightDescriptor();
  assert.deepEqual(d.alignment.firstFivePacks, [...FIRST_FIVE_PACKS]);
  assert.equal(d.alignment.notContentCredit.length, NOT_CONTENT_CREDIT.length);
  assert.equal(d.alignment.differentiation.length, DIFFERENTIATION.length);
  assert.equal(d.alignment.metrics.length, METRICS.length);
  assert.equal(d.alignment.missingParams.length, 5);
  assert.equal(d.alignment.launchGate.launchable, releaseDecision().launchable);
  assert.equal(d.alignment.launchGate.deferred, releaseDecision().deferredCount);
});

test('FROZEN 不变：本轮只收口口径，不加功能/话术/内容包/门禁', () => {
  assert.equal(INSIGHT_VERDICT.frozenStatusUnchanged, true);
  assert.equal(INSIGHT_VERDICT.systemLevelTakeaways.length, 3);
  assert.ok(INSIGHT_VERDICT.notDone.includes('不新增话术'));
  assert.ok(INSIGHT_VERDICT.notDone.includes('不改 launchable / 64/70 / 19 项暂缓'));
  const g = releaseDecision();
  assert.equal(g.launchable, true);
  assert.equal(g.deferredCount, 19);
  assert.ok(SCOPE_INDEX.some(x => x.statement.includes('最后一格得由她来填')));
  assert.ok(ACCEPTANCE_COMMANDS.includes('npm run elder -- insight'));
  const sc = json('scorecard');
  assert.equal(sc.programScore, '64/70');
  assert.equal(sc.launchGate.launchable, true);
  const lc = json('launch-check');
  assert.equal(lc.satisfied, 10);
  assert.equal(lc.blocking, 0);
});

test('CLI: insight 可解析，命令面全量冒烟', () => {
  const d = json('insight');
  assert.equal(d.kind, 'final-report-insight');
  assert.equal(d.fourSentences.length, 4);
  assert.equal(d.moduleBoundary.rules.length, 5);
  assert.equal(d.contrasts.length, 4);
  assert.equal(d.negativeIndex.length, 9);
  assert.equal(d.verdict.frozenStatusUnchanged, true);
  for (const c of ['audit', 'invariants', 'usefulness', 'scorecard', 'needs',
    'release', 'launch-check', 'final', 'insight', 'role', 'intents', 'channel', 'sandbox-plan']) {
    assert.doesNotThrow(() => json(c), `${c} 应可解析`);
  }
  assert.equal(json('audit').verdict, 'PASS');
  assert.equal(json('invariants').verdict, 'PASS');
});
