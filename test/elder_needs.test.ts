// 需求侧研判防回归：覆盖矩阵、6 项偏差、不拍板项、持证评估门控、N5 口径
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { needsDescriptor, REQUIREMENT_COVERAGE, GAP_LANDING, NEEDS_DEVIATIONS,
  NEEDS_NOT_CODE_DECIDABLE, NEEDS_NEXT, NEEDS_VERDICT } from '../src/elder/needs.js';
import { canActivate, TIERS } from '../src/elder/cohorts.js';
import { RoleAssistant } from '../src/elder/role_runtime.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('需求侧矩阵：12 节 + G1–G6 + 6 项偏差全部显式登记', () => {
  const d = needsDescriptor();
  assert.equal(d.kind, 'requirements-side-review');
  assert.equal(d.evidenceCutoff, '2026-12-14');
  assert.equal(REQUIREMENT_COVERAGE.length, 13, '§0–§12 共 13 节');
  assert.equal(GAP_LANDING.length, 6);
  assert.equal(NEEDS_DEVIATIONS.length, 6);
  assert.equal(d.firstFivePacks.length, 5);
  assert.equal(d.laterPacks.length, 4);
  assert.equal(d.openItems.length, 10);
  assert.equal(d.metrics.length, 5);
  assert.ok(d.metrics.every(m => m.inSystem === false));
  assert.equal(d.cohorts.length, 4);
  assert.deepEqual(d.cohorts.filter(c => c.requiresCertifiedAssessment).map(c => c.id), ['dementia']);
  assert.ok(d.baselineIsOngoingCost > 0);
  assert.ok(d.notContentCredit.length >= 6);
});

test('需求侧结论：不加新功能，只做减法与拍板', () => {
  assert.equal(NEEDS_VERDICT.newFeaturesNeeded, false);
  assert.ok(NEEDS_VERDICT.summary.includes('做减法'));
  assert.ok(NEEDS_VERDICT.requirementFit.includes('不成立'));
  assert.ok(NEEDS_VERDICT.helpfulness.includes('不可评分'));
  assert.equal(NEEDS_NEXT.length, 5);
  assert.ok(NEEDS_NEXT[0].includes('渠道'));
  assert.ok(NEEDS_NEXT.some(x => x.includes('话术')));
});

test('不拍板项：16 项明确不可由代码决定', () => {
  assert.ok(NEEDS_NOT_CODE_DECIDABLE.length >= 16);
  const joined = NEEDS_NOT_CODE_DECIDABLE.join('|');
  assert.ok(joined.includes('渠道机构 vs 家庭'));
  assert.ok(joined.includes('首发基线'));
  assert.ok(joined.includes('法务复核'));
  assert.ok(joined.includes('G6'));
  assert.ok(joined.includes('20–30 户') || joined.includes('外部观测方'));
  for (const x of NEEDS_DEVIATIONS) {
    assert.ok(x.finding.length > 30 && x.impact.length > 20 && x.disposition.length > 20,
      `${x.id} 必须有发现/影响/处置`);
  }
  assert.ok(NEEDS_DEVIATIONS.find(x => x.id === 'N4')!.disposition.includes('本轮已修'));
});

test('N4 落地：失智档须持证评估，运行时不自行启用', () => {
  assert.equal(canActivate('dementia', false), false);
  assert.equal(canActivate('dementia', true), true);
  assert.equal(canActivate('active', false), true);
  const a = RoleAssistant.unified();
  const noCert = a.respond('统筹区是什么意思', { cohort: 'dementia' } as any);
  assert.ok(noCert.trace.some(t => t.includes('certified-assessment-required')));
  assert.ok(noCert.trace.some(t => t.includes('cohort=mild-disability')));
  assert.ok(!noCert.say.includes('认知'), '不得输出能力判定');
  const withCert = a.respond('统筹区是什么意思',
    { cohort: 'dementia', certifiedAssessment: true } as any);
  assert.ok(withCert.trace.some(t => t.includes('cohort=dementia')));
  assert.ok(!withCert.trace.some(t => t.includes('certified-assessment-required')));
  assert.equal(TIERS.find(t => t.id === 'dementia')!.requiresCertifiedAssessment, true);
});

test('N5 口径：三方分离无同时最优解写进 usefulness', () => {
  const u = json('usefulness');
  assert.ok(u.threeParty.includes('无同时最优解'));
  assert.ok(u.threeParty.includes('只是缓解'));
});

test('CLI: needs 可解析，命令面全量冒烟', () => {
  const d = json('needs');
  assert.equal(d.coverage.length, 13);
  assert.equal(d.gaps.length, 6);
  assert.equal(d.deviations.length, 6);
  assert.equal(d.verdict.newFeaturesNeeded, false);
  for (const c of ['speech', 'translations', 'memory', 'content', 'cohorts', 'family',
    'event', 'hardrules', 'metrics', 'incidents', 'scope', 'packs', 'evidence',
    'audit', 'role', 'intents', 'invariants', 'usefulness', 'scorecard', 'needs']) {
    assert.doesNotThrow(() => json(c), `${c} 应可解析`);
  }
  assert.equal(json('audit').verdict, 'PASS');
  assert.equal(json('invariants').verdict, 'PASS');
});
