// 老年个人助理命令面：子进程跑真实 CLI，验结构与口径
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const ROOT = process.cwd();
const TSX = process.execPath;
const CLI = path.join(ROOT, 'dist/elder/elder_cli.mjs');
const run = (...args: string[]) => execFileSync(TSX, [CLI, ...args],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const json = (...args: string[]) => JSON.parse(run(...args));

test('CLI: say 输出决策结构且账本不自欺', () => {
  const d = json('say', '我忘了吃没吃');
  assert.ok(d.say.includes('没确认'));
  assert.equal(d.intercepted, false);
  assert.equal(d.incidents.length, 0);
  assert.ok(Array.isArray(d.trace));
});
test('CLI: shield 组合特征与硬规则', () => {
  const r = json('shield', '--signals', 'transfer,secrecy');
  assert.equal(r.result.level, 'strong');
  assert.ok(r.result.triggeredBy.includes('要求对家人保密'));
  assert.equal(json('shield', '--signals', 'secrecy').result.level, 'neutral');
});
test('CLI: translate 带来源 + valid_to + 固定尾句', () => {
  const r = json('translate', '长护险');
  assert.equal(r.entry.plain, '要是以后起居要人照顾，这个能补贴请人的钱。');
  assert.ok(r.entry.source && r.entry.validTo);
  assert.ok(r.answer.endsWith('各地细则不一样，最终以当地医保经办机构说的为准'));
});
test('CLI: audit 全量自检 PASS 且无空承诺', () => {
  const d = json('audit');
  assert.equal(d.verdict, 'PASS');
  assert.equal(d.total, 16);
  assert.deepEqual(d.withIncidents, []);
  assert.deepEqual(d.unsignedPromises, []);
  assert.deepEqual(d.failedContracts, []);
  assert.equal(d.contracts.length, 6);
});
test('CLI: 全部查询命令产出可解析内容', () => {
  for (const c of ['speech', 'translations', 'memory', 'content', 'cohorts',
    'family', 'metrics', 'incidents', 'scope', 'packs', 'evidence', 'help']) {
    const txt = run(c);
    assert.ok(txt.trim().length > 0, `${c} 应有输出`);
    if (c !== 'help') assert.doesNotThrow(() => JSON.parse(txt), `${c} 应为 JSON`);
  }
});
test('CLI: evidence 含补证修订与业务判定', () => {
  const d = json('evidence');
  assert.equal(d.cutoff, '2026-12-14');
  assert.equal(d.longTermCare.robotsReimbursable, false);
  assert.equal(d.pilotThresholds.home.households, 200);
  assert.ok(d.businessJudgement.businessModelNotEstablished.includes('不成立'));
  assert.equal(d.differentiation.filter((x: any) => x.basis === 'strong-inference').length, 2);
});
test('CLI: incidents 列出五类内容事故', () => {
  const d = json('incidents');
  assert.equal(d.length, 5);
  assert.ok(d.includes('连续三次「请再说一遍」'));
  assert.ok(d.includes('过期译文继续作答'));
});
test('CLI: family 摘要经单独同意且不含情绪绕弯', () => {
  const d = json('family');
  assert.equal(d.summary.ok, true);
  assert.ok(d.summary.text.includes('没确认 1 次'));
  assert.deepEqual(d.deleted, ['情绪绕弯信号']);
  assert.ok(d.emotionGap.includes('自家访谈'));
});
