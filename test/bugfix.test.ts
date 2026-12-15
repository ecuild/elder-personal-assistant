import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runTool, loadIgnore, isIgnoredToolPath } from '../src/tools.js';
import { parseJsonc } from '../src/config_parse.js';
import { fork, openSessionDb, ensureProject, createSession } from '../src/session.js';
import { runMemoriesWorker } from '../src/memories_worker.js';
import { DEFAULT_MEMORIES } from '../src/memory_files.js';

const PKG = path.resolve('.');
const SCHEMA = path.join(PKG, 'schema.sql');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-bug-'));
const clean = (d: string) => fs.rmSync(d, { recursive: true, force: true });
function repo() {
  const d = tmp();
  execFileSync('git', ['init', '-q'], { cwd: d });
  fs.writeFileSync(path.join(d, 'a.ts'), 'export const X = 1\n');
  fs.writeFileSync(path.join(d, '.gitignore'), 'dist/\n');
  fs.mkdirSync(path.join(d, 'dist'));
  fs.writeFileSync(path.join(d, 'dist', 'gen.js'), 'generated');
  return d;
}
const ctx = (d: string) => ({ cwd: d,
  rules: [{ action: '*', resource: '*', effect: 'allow' as const }],
  ignoreMatcher: loadIgnore(d), sandbox: 'workspace-write' as const, network: false });

test('BUG: glob 不再列出 .git 内部文件（rg --glob 覆盖 hidden 过滤）', () => {
  const d = repo();
  try {
    const r = runTool(ctx(d), 'glob', { pattern: '**/*' });
    assert.equal(r.ok, true);
    assert.ok(!r.output.includes('.git/'), '不能泄漏 .git/config、hooks 等');
    assert.ok(r.output.includes('a.ts'));
  } finally { clean(d); }
});

test('BUG: 文件工具遵循 ignore 规则，dist/ 与 .git/ 被挡', () => {
  const d = repo();
  try {
    assert.equal(isIgnoredToolPath(ctx(d), '.git/config'), true);
    assert.equal(isIgnoredToolPath(ctx(d), 'dist/gen.js'), true);
    assert.equal(isIgnoredToolPath(ctx(d), 'a.ts'), false);
    for (const t of ['read', 'edit', 'write']) {
      const r = runTool(ctx(d), t, { path: '.git/config', old: 'x', new: 'y', content: 'z' });
      assert.equal(r.ok, false, `${t} 应拒绝 ignored path`);
      assert.equal(r.provenance.denied, true);
    }
    assert.equal(runTool(ctx(d), 'read', { path: 'a.ts' }).ok, true, '普通文件不受影响');
  } finally { clean(d); }
});

test('BUG: fork 目标已存在 / 源不存在 → 可读错误而非 SQLite 栈', () => {
  const d = tmp();
  try {
    const { db, close } = openSessionDb(path.join(d, 's.db'), SCHEMA);
    ensureProject(db, 'p1', d);
    createSession(db, { id: 's1', projectId: 'p1', slug: 's1', directory: d, title: 't', version: '2' });
    fork(db, 's1', 's2', 'p1');
    assert.throws(() => fork(db, 's1', 's2', 'p1'), /already exists/);
    assert.throws(() => fork(db, 'nobody', 's3', 'p1'), /source session/);
    close();
  } finally { clean(d); }
});

test('BUG: jsonc 解析错误可读化，带 offset 与原因', () => {
  assert.throws(() => parseJsonc('{ this is not json '),
    /jsonc parse error at offset \d+ .*invalid symbol/);
  assert.deepEqual(parseJsonc('{ // c\n "a": 1, }'), { a: 1 });
});

test('BUG: worker 无候选时不虚报 generated，written 反映真实产物数', () => {
  const d = tmp();
  try {
    const cfg = { ...DEFAULT_MEMORIES, dual_write: false };
    const empty = runMemoriesWorker({ home: d, cfg, threads: [
      { sessionId: 'a', transcript: '', idleMs: 120000,
        rateLimitRemainingPercent: 100, usedExternalContext: false },
    ] });
    assert.equal(empty.generated, 0);
    assert.equal(empty.written, 0);
    assert.ok(empty.skipped.some(s => s.includes('no candidates')));
    const one = runMemoriesWorker({ home: d, cfg, threads: [
      { sessionId: 'b', transcript: '', idleMs: 120000,
        rateLimitRemainingPercent: 100, usedExternalContext: false,
        suggested: [{ name: 'pref', type: 'user', body: '偏好中文回复' }] },
    ] });
    assert.equal(one.generated, 1);
    assert.equal(one.written, 1);
    assert.equal(one.files.length, 1);
  } finally { clean(d); }
});
