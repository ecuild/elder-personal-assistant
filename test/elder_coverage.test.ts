// 最终报告覆盖矩阵防回归：52 条可穷举、7 节归组、0 未覆盖、open 不可代填、残余登记精确、口径不变
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { reportCoverage, REPORT_COVERAGE, REPORT_SECTIONS, REPORT_RESIDUE,
  type CoverStatus } from '../src/elder/coverage.js';
import { INSIGHT_VERDICT } from '../src/elder/insight.js';
import { releaseDecision } from '../src/elder/release.js';
import { SCOPE_INDEX, ACCEPTANCE_COMMANDS } from '../src/elder/final.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('覆盖矩阵：52 条 / 7 节 / 每条有落点 / 0 未覆盖', () => {
  const d = reportCoverage();
  assert.equal(d.kind, 'final-report-coverage');
  assert.equal(d.total, 52);
  assert.equal(REPORT_SECTIONS.length, 7);
  assert.equal(d.sections.length, 7);
  assert.equal(Object.values(d.bySection).reduce((a, b) => a + b, 0), d.total);
  assert.deepEqual(d.uncovered, []);
  assert.equal(d.evidenceCutoff, '2026-12-14');
  assert.ok(d.scope.includes('可穷举'));
});

test('每行状态与落点合法，open 行都有限定且不可由代码填', () => {
  const legal: CoverStatus[] = ['landed', 'archived', 'assembled', 'open', 'added'];
  assert.equal(REPORT_COVERAGE.length, 52);
  const ids = new Set<string>();
  for (const r of REPORT_COVERAGE) {
    assert.ok(legal.includes(r.status), `${r.id} 状态合法`);
    assert.ok(r.id.startsWith('R') && r.section.startsWith('§'), `${r.id} 编号与节名`);
    assert.ok(r.claim.length > 8 && r.landing.length > 8, `${r.id} 须给结论与落点`);
    assert.ok(!ids.has(r.id), `${r.id} 不重复`);
    ids.add(r.id);
  }
  const d = reportCoverage();
  assert.equal(d.openRows.length, d.byStatus.open);
  assert.ok(d.openRows.every(x => x.caveat.length > 4), 'open 行必须写明为何不可由代码填');
  assert.ok(d.verdict.openCannotBeCoded.includes('scorable:false'));
  assert.equal(d.verdict.coverageNature, '覆盖性质可核查，不是「覆盖完成」');
});

test('本轮补登记的 12 条 added 与 12 组残余一一对应', () => {
  const d = reportCoverage();
  assert.equal(d.byStatus.added, 12);
  assert.equal(d.addedRows.length, 12);
  assert.equal(d.residueGroups, 12);
  assert.equal(Object.keys(REPORT_RESIDUE).length, 12);
  // 每条 added 的落点都指向 REPORT_RESIDUE
  assert.ok(d.addedRows.every(r => r.landing.includes('REPORT_RESIDUE')),
    'added 行必须落在本轮补登记组里');
  assert.doesNotThrow(() => reportCoverage());
});

test('残余登记：双轴 5 格、弃用主因 5 条、刻意不做 8 条、四件被推翻 4 条', () => {
  assert.equal(REPORT_RESIDUE.SERVICE_NOT_RESEARCH_SCORES.scores.length, 5);
  assert.deepEqual(REPORT_RESIDUE.SERVICE_NOT_RESEARCH_SCORES.scores.map(s => s.content),
    [35, 20, 25, 10, 70]);
  assert.ok(REPORT_RESIDUE.SERVICE_NOT_RESEARCH_SCORES.reading.includes('不属于研发排期'));
  assert.equal(REPORT_RESIDUE.ABANDON_CAUSES.causes.length, 5);
  assert.ok(REPORT_RESIDUE.ABANDON_CAUSES.causes.includes('菜单套层'));
  assert.ok(REPORT_RESIDUE.ABANDON_CAUSES.claim.includes('不够聪明'));
  assert.equal(REPORT_RESIDUE.DELIBERATE_NOT_DO.items.length, 8);
  assert.ok(REPORT_RESIDUE.DELIBERATE_NOT_DO.items.includes('不搞数字亲人'));
  assert.equal(REPORT_RESIDUE.FOUR_OVERTHROWS.length, 4);
  assert.ok(REPORT_RESIDUE.FOUR_OVERTHROWS.some(x => x.item.includes('承载层')));
});

test('残余登记：不烦我默认行为、说法收录顺序、最后一格形状、临床侧验收', () => {
  assert.equal(REPORT_RESIDUE.NO_HARASS_DEFAULTS.defaults.length, 5);
  assert.ok(REPORT_RESIDUE.NO_HARASS_DEFAULTS.defaults.some(x => x.includes('0.5s')));
  assert.ok(REPORT_RESIDUE.NO_HARASS_DEFAULTS.principle.includes('设计第一原则'));
  assert.equal(REPORT_RESIDUE.INPUT_ORDER.evidence.length, 3);
  assert.ok(REPORT_RESIDUE.INPUT_ORDER.reading.includes('说法没被收录'));
  assert.ok(REPORT_RESIDUE.LAST_GRID_SHAPE.items.length >= 5);
  assert.ok(REPORT_RESIDUE.LAST_GRID_SHAPE.reading.includes('书桌前补不齐'));
  assert.ok(REPORT_RESIDUE.CLINICAL_ACCEPTANCE.claim.includes('照护/临床'));
  assert.equal(REPORT_RESIDUE.CLINICAL_ACCEPTANCE.whoPresent.length, 4);
  assert.ok(REPORT_RESIDUE.CONTACT_ANGLE.examples.includes('34.5%→35.0%'));
  assert.equal(REPORT_RESIDUE.IRREVERSIBLE_TWO.missingParams.length, 5);
});

test('装配层 6 件与门禁口径均不变', () => {
  const d = reportCoverage();
  assert.equal(d.assemblies, 6);
  assert.equal(INSIGHT_VERDICT.frozenStatusUnchanged, true);
  assert.equal(INSIGHT_VERDICT.assemblyChanged, true);
  assert.equal(d.verdict.frozenUnchanged, true);
  assert.ok(d.verdict.note.includes('不改话术'));
  const g = releaseDecision();
  assert.equal(g.launchable, true);
  assert.equal(g.deferredCount, 19);
  assert.equal(d.alignment.launchGate.launchable, g.launchable);
  assert.equal(d.alignment.launchGate.deferred, g.deferredCount);
  assert.equal(d.alignment.architectureLevel, 'engineering-assumption');
  assert.ok(d.alignment.businessNotEstablished.includes('不成立'));
});

test('CLI: coverage 可解析，与 insight / final / launch-check 一致', () => {
  const d = json('coverage');
  assert.equal(d.kind, 'final-report-coverage');
  assert.equal(d.total, 52);
  assert.deepEqual(d.uncovered, []);
  assert.equal(d.byStatus.open, 6);
  assert.equal(d.residueGroups, 12);
  assert.equal(d.sections.length, 7);
  assert.equal(d.alignment.firstFivePacks, 5);
  assert.equal(d.alignment.metrics, 5);
  assert.equal(d.alignment.openItems, 10);
  assert.ok(SCOPE_INDEX.length >= 9);
  assert.ok(ACCEPTANCE_COMMANDS.includes('npm run elder -- coverage'));
  const sc = json('scorecard');
  assert.equal(sc.programScore, '64/70');
  assert.equal(sc.helpfulness.scorable, false);
  const lc = json('launch-check');
  assert.equal(lc.satisfied, 10);
  assert.equal(lc.blocking, 0);
  assert.equal(json('final').status, 'FROZEN');
});

test('全量命令面冒烟（含 coverage）', () => {
  for (const c of ['audit', 'invariants', 'usefulness', 'scorecard', 'needs',
    'release', 'launch-check', 'final', 'insight', 'coverage', 'role', 'intents',
    'channel', 'sandbox-plan', 'broadcast', 'os-event', 'utterance', 'alias',
    'evidence-guard', 'incidents-runtime', 'last-grid']) {
    assert.doesNotThrow(() => json(c), `${c} 应可解析`);
  }
  assert.equal(json('audit').verdict, 'PASS');
  assert.equal(json('invariants').verdict, 'PASS');
});

// 本轮抓到的真缺陷：多轮归档后 scorecard / final / README 数字与实际全量回归不同步。
// 收敛为单一真源 BUILD_INFO，并锁死三处口径一致。
test('构建验收数字单一真源：scorecard / final / README 不漂移', async () => {
  const { BUILD_INFO, TESTS_LINE, DELIVERABLES_LINE } = await import('../src/elder/build_info.js');
  const fs = await import('node:fs');
  assert.ok(TESTS_LINE.includes(String(BUILD_INFO.assertions)));
  assert.ok(TESTS_LINE.includes('全量回归通过'));
  assert.equal(DELIVERABLES_LINE.includes(String(BUILD_INFO.testFiles)), true);
  const sc = json('scorecard');
  assert.equal(sc.dims.find((x: any) => x.name === '测试与回归').basis, TESTS_LINE);
  assert.equal(json('final').deliverables.tests, DELIVERABLES_LINE);
  const readme = fs.readFileSync(`${ROOT}/README.md`, 'utf8');
  assert.ok(readme.includes('运行时自算'), 'README 不得写死回归数字');
  assert.ok(readme.includes('## Quick Start'), 'README 须有 Quick Start');
  // 断言数/文件数由 BUILD_INFO 运行时自算，与磁盘实况必须严格一致
  const assertCount = fs.readdirSync(`${ROOT}/test`).filter(f => f.endsWith('.test.ts'))
    .reduce((n, f) => n + (fs.readFileSync(`${ROOT}/test/${f}`, 'utf8').match(/assert\./g) ?? []).length, 0);
  assert.equal(assertCount, BUILD_INFO.assertions);
  assert.equal(fs.readdirSync(`${ROOT}/test`).filter(f => f.endsWith('.test.ts')).length, BUILD_INFO.testFiles);
});
