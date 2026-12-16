// 真实老人访谈思想主旨防回归：九组材料齐全、二手不冒一手、媒体个案不推普及率、
// 落点锚点真实存在（防证据链空挂）、五项缺口不可声称、门控双向、零话术改动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { INTERVIEW_SOURCES, ATTITUDE_THEMES, INTERVIEW_CORRECTIONS, NOT_CLAIMABLE,
  guardInterviewClaim, voicesFor, guardedByGap, interviewInsightDescriptor } from '../src/elder/interview_insights.js';
import { speechById, SPEECH, FORBIDDEN_EMOTION } from '../src/elder/speech.js';
import { INVARIANTS } from '../src/elder/role.js';
import * as companion from '../src/elder/companion.js';
import * as cohorts from '../src/elder/cohorts.js';
import * as metrics from '../src/elder/metrics.js';
import * as scope from '../src/elder/scope.js';
import * as content from '../src/elder/content.js';
import * as family from '../src/elder/family.js';
import * as hardrules from '../src/elder/hardrules.js';
import * as utterance from '../src/elder/utterance.js';
import * as translate from '../src/elder/translate.js';
import * as evidence from '../src/elder/evidence.js';
import { ONE_SHOT_BASELINE_GAP, EMOTION_SIGNAL_GAP } from '../src/elder/evidence.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

/** landing → 真源符号表。锚点若失效，这里解析不出来，测试即挂——防"证据链空挂" */
const MODULES: Record<string, Record<string, unknown>> = {
  companion: companion as unknown as Record<string, unknown>,
  cohorts: cohorts as unknown as Record<string, unknown>,
  metrics: metrics as unknown as Record<string, unknown>,
  scope: scope as unknown as Record<string, unknown>,
  content: content as unknown as Record<string, unknown>,
  family: family as unknown as Record<string, unknown>,
  hardrules: hardrules as unknown as Record<string, unknown>,
  utterance: utterance as unknown as Record<string, unknown>,
  translate: translate as unknown as Record<string, unknown>,
  evidence: evidence as unknown as Record<string, unknown>,
  speech: { FORBIDDEN_EMOTION },
};

function resolveLanding(landing: string): boolean {
  if (landing.startsWith('speech:')) return speechById(landing.slice('speech:'.length)) !== undefined;
  const [mod, sym] = landing.split('.');
  if (!mod || !sym || !MODULES[mod]) return false;
  return sym in MODULES[mod];
}

test('九组材料齐全、id 唯一、原话与主旨非空', () => {
  assert.equal(INTERVIEW_SOURCES.length, 9);
  assert.deepEqual(INTERVIEW_SOURCES.map(s => s.id), ['I1','I2','I3','I4','I5','I6','I7','I8','I9']);
  for (const s of INTERVIEW_SOURCES) {
    assert.ok(s.label.length > 4 && s.method.length > 6, `${s.id} 须有来源与方法`);
    assert.ok(s.quotes.length >= 1 && s.quotes.every(q => q.length > 2), `${s.id} 原话非空`);
    assert.ok(s.gists.length >= 1 && s.gists.every(g => g.length > 4), `${s.id} 主旨非空`);
    assert.ok(s.landings.length >= 1, `${s.id} 须指向落点`);
    assert.ok(s.limit.length > 4, `${s.id} 须有限定`);
  }
});

test('二手材料不冒充自家一手：全部 substituteSelfInterview=false', () => {
  assert.ok(INTERVIEW_SOURCES.every(s => s.substituteSelfInterview === false));
  const d = interviewInsightDescriptor();
  assert.equal(d.verdict.allSourcesAreSecondhand, true);
});

test('媒体个案不推普及率：media-case 每条 limit 都带"不推普及率"', () => {
  const media = INTERVIEW_SOURCES.filter(s => s.level === 'media-case');
  assert.ok(media.length >= 4);
  for (const s of media) assert.ok(s.limit.includes('不推普及率'), `${s.id} 须标注不推普及率`);
});

test('落点锚点全部真实存在（证据链不空挂）', () => {
  const all = [
    ...INTERVIEW_SOURCES.flatMap(s => s.landings),
    ...ATTITUDE_THEMES.map(t => t.landing),
    ...INTERVIEW_CORRECTIONS.map(c => c.landing),
  ];
  assert.ok(all.length >= 20);
  const missing = all.filter(l => !resolveLanding(l));
  assert.deepEqual(missing, [], `失效锚点：${missing.join(', ')}`);
});

test('态度主旨引用的材料 id 存在，且落点有效', () => {
  assert.equal(ATTITUDE_THEMES.length, 8);
  const ids = new Set(INTERVIEW_SOURCES.map(s => s.id));
  for (const t of ATTITUDE_THEMES) {
    assert.ok(t.from.length >= 1, `${t.id} 须有来源`);
    for (const f of t.from) assert.ok(ids.has(f), `${t.id} 引用了不存在的材料 ${f}`);
    assert.ok(t.quote.length > 2 && t.discipline.length > 4, `${t.id} 须有原话与纪律`);
    assert.ok(resolveLanding(t.landing), `${t.id} 落点失效`);
  }
});

test('认知纠正登记了两条被推翻的旧断言', () => {
  assert.equal(INTERVIEW_CORRECTIONS.length, 2);
  assert.ok(INTERVIEW_CORRECTIONS.some(c => c.from.includes('低使用率') && c.to.includes('不敢占用')));
  assert.ok(INTERVIEW_CORRECTIONS.some(c => c.from.includes('排斥拟人')));
});

test('五项仍须自家做的缺口不可声称，且两处与 evidence.ts 缺口对齐', () => {
  assert.equal(NOT_CLAIMABLE.length, 5);
  assert.deepEqual(NOT_CLAIMABLE.map(n => n.id), ['N1','N2','N3','N4','N5']);
  const n2 = NOT_CLAIMABLE.find(n => n.id === 'N2')!;
  const n3 = NOT_CLAIMABLE.find(n => n.id === 'N3')!;
  assert.ok('aligned' in n2 && n2.aligned === 'evidence.ONE_SHOT_BASELINE_GAP');
  assert.ok('aligned' in n3 && n3.aligned === 'evidence.EMOTION_SIGNAL_GAP');
  assert.ok(ONE_SHOT_BASELINE_GAP.includes('点动') && EMOTION_SIGNAL_GAP.includes('情绪绕弯'));
  for (const n of NOT_CLAIMABLE) assert.ok(n.gap.length > 6 && n.reason.length > 6);
});

test('门控双向：冒充自家一手/疗效被拒，中性表述放行', () => {
  const bad = guardInterviewClaim('media-case', '这是自家访谈已证实的疗效');
  assert.equal(bad.ok, false);
  assert.ok(bad.reason.includes('不冒充自家一手'));
  for (const word of ['自家访谈', '已证实', '普遍如此', '全国基线', '缓解孤独']) {
    assert.equal(guardInterviewClaim('academic', word).ok, false, `${word} 应被拒`);
  }
  const good = guardInterviewClaim('academic', '有质性支撑，不敢占用');
  assert.equal(good.ok, true);
});

test('voicesFor 反查证据链 + guardedByGap 提示"有话术但须自家补证据"', () => {
  const v = voicesFor('speech:not-for-me');
  assert.equal(v.length, 1);
  assert.equal(v[0].id, 'I1');
  assert.equal(voicesFor('speech:false-alarm')[0].id, 'I9');
  assert.deepEqual(voicesFor('一个不存在的落点'), []);
  const g = guardedByGap('speech:false-alarm');
  assert.ok(g.some(n => n.id === 'N4'), '误报话术须提示误报剂量缺口仍须自家测');
  assert.deepEqual(guardedByGap('一个不存在的落点'), []);
});

test('descriptor 汇总口径自洽', () => {
  const d = interviewInsightDescriptor();
  assert.equal(d.kind, 'interview-insights');
  assert.equal(d.evidenceCutoff, '2026-12-14');
  assert.deepEqual(d.counts, { sources: 9, themes: 8, corrections: 2, gaps: 5 });
  assert.equal(d.guard.rejected, 1);
  assert.ok(Object.values(d.verdict).every(v => v === true));
});

test('CLI interview / voices / guard 命令面可用', () => {
  const d = json('interview');
  assert.equal(d.counts.sources, 9);
  assert.deepEqual(d.sources.map((s: { id: string }) => s.id).slice(0, 2), ['I1','I2']);
  const v = json('interview', 'voices', 'speech:not-for-me');
  assert.equal(v[0].id, 'I1');
  const bad = json('interview', 'guard', '已证实的疗效', 'media-case');
  assert.equal(bad.ok, false);
  const good = json('interview', 'guard', '有质性支撑，不敢占用', 'academic');
  assert.equal(good.ok, true);
});

test('零回归：访谈主旨层不改话术库条目数、不变量条数（只读资产层）', () => {
  // 本模块是证据/门控资产层，不新增话术、不改不变量——数量维持改造前基线
  assert.equal(SPEECH.length, 22);
  assert.ok(INVARIANTS.length >= 1);
  assert.ok(!SPEECH.some(s => s.id.startsWith('interview')), '不得往话术库塞访谈条目');
});
