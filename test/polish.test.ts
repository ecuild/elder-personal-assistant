import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reservedTokens, DEFAULT_COMPACTION, LocalNativeCompactor,
  nativeCompactWithRetry, nativeCheckpointUsable, runWithProviderRetry,
  type ProviderPort } from '../src/compaction.js';
import { shouldRemember, writeGeneratedTopic, verifyGenerated, shareCheck,
  GENERATED_MARKER, redact } from '../src/memory_files.js';
import { runMemoriesWorker } from '../src/memories_worker.js';
import { loadConfig } from '../src/config_parse.js';
import { runLoop, DeterministicDriver } from '../src/loop.js';
import { openSessionDb, ensureProject, createSession } from '../src/session.js';
import { openIndex } from '../src/code_index.js';
import { INDEX_CONFIG } from '../src/code_index.js';
import { DEFAULT_MEMORIES } from '../src/memory_files.js';

const PKG = path.resolve('.');
const SCHEMA = path.join(PKG, 'schema.sql');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-polish-'));
const clean = (d: string) => fs.rmSync(d, { recursive: true, force: true });

test('#10 V1/V2 buffer profile 双口径可切换，默认 V2 不变', () => {
  const model = { context: 100000, input: 100000, maxOutputTokens: 4000 };
  const v2 = reservedTokens({ ...DEFAULT_COMPACTION, buffer: '20%' }, model);
  assert.equal(v2, 20000, 'V2 是窗口空闲份额，不夹 maxOutputTokens');
  const v1 = reservedTokens({ ...DEFAULT_COMPACTION, buffer: '20%', buffer_mode: 'v1' }, model);
  assert.equal(v1, 4000, 'V1 = min(buffer, maxOutputTokens)');
  // V2 仍为默认，现有行为不变
  assert.equal(reservedTokens(DEFAULT_COMPACTION, model), Math.max(16000, 15000));
});

test('#10 buffer_mode 可从配置读入', () => {
  const d = tmp();
  try {
    const home = path.join(d, 'home'); fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, 'config.toml'), `buffer_mode = "v1"\n`);
    const c = loadConfig({ codexHome: home, cwd: d });
    assert.equal(c.config.compaction.buffer_mode, 'v1');
    assert.equal(c.config.compaction.buffer, '15%');
  } finally { clean(d); }
});

test('#12 provider too long：压缩后重试一次成功；第二次直接报错不循环', async () => {
  let calls = 0;
  const port: ProviderPort = { send: async req => { calls++; return req.compacted
    ? { ok: true } : { ok: false, reason: 'too_long' }; } };
  const r = await runWithProviderRetry(port, [{ role: 'user', content: 'x'.repeat(5000) }],
    msgs => msgs.map(m => ({ ...m, content: m.content.slice(0, 64) })));
  assert.equal(r.ok, true); assert.equal(r.retries, 1); assert.equal(calls, 2);

  let calls2 = 0;
  const always: ProviderPort = { send: async () => { calls2++; return { ok: false, reason: 'too_long' }; } };
  const r2 = await runWithProviderRetry(always, [{ role: 'user', content: 'x' }], m => m);
  assert.equal(r2.ok, false); assert.equal(r2.retries, 2); assert.equal(calls2, 2);
  assert.ok(r2.error?.includes('do not loop'));
});

test('#17 native：不透明加密条目、缩小重试不切 summary、跨模型不可移植', async () => {
  const short = await nativeCompactWithRetry(new LocalNativeCompactor(), {
    conversation: 'short', keepTokens: 15000, provider: 'p', model: 'm',
    shrink: s => s.slice(0, 10) });
  assert.equal(short.ok, true);
  if (short.ok) {
    assert.ok(short.checkpoint.opaque.startsWith('enc:'));
    assert.equal(short.shrunk, false);
    assert.equal(nativeCheckpointUsable(short.checkpoint, 'p', 'm'), true);
    assert.equal(nativeCheckpointUsable(short.checkpoint, 'p', 'other'), false, '换模型不可移植');
    assert.equal(nativeCheckpointUsable(short.checkpoint, 'other', 'm'), false, '换 provider 不可移植');
  }
  const long = await nativeCompactWithRetry(new LocalNativeCompactor(20), {
    conversation: 'x'.repeat(100), keepTokens: 15000, provider: 'p', model: 'm',
    shrink: s => s.slice(0, 10) });
  assert.equal(long.ok, true);
  if (long.ok) assert.equal(long.shrunk, true, 'too long → 缩小重试，不切 summary');
  const failed = await nativeCompactWithRetry(new LocalNativeCompactor(5), {
    conversation: 'x'.repeat(100), keepTokens: 15000, provider: 'p', model: 'm',
    shrink: s => s.slice(0, 50) });
  assert.equal(failed.ok, false);
  if (!failed.ok) assert.ok(failed.reason.includes('never switch to summary'));
});

test('#47 抽取门控：可从代码/git 推导的不记，feedback 双向捕获', () => {
  assert.equal(shouldRemember({ type: 'project', body: 'export function refreshToken() {}' },
    { repoText: 'export function refreshToken() {}' }).keep, false);
  assert.ok(shouldRemember({ type: 'project', body: 'export function refreshToken() {}' },
    { repoText: 'export function refreshToken() {}' }).reason.includes('repo text'));
  assert.equal(shouldRemember({ type: 'project', body: 'we chose postgres over sqlite' },
    { gitLog: 'we chose postgres over sqlite' }).keep, false);
  assert.equal(shouldRemember({ type: 'user', body: '偏好中文回复' }).keep, true);
  assert.equal(shouldRemember({ type: 'feedback', body: '不要再用 rm -rf' }).keep, true, '纠正');
  assert.equal(shouldRemember({ type: 'feedback', body: '就这样做，确认过' }).keep, true, '确认');
  assert.equal(shouldRemember({ type: 'feedback', body: '随便一句' }).keep, false);
});

test('#51 生成态运行时强制：marker、手改检测、共享前检查', () => {
  const d = tmp();
  try {
    const p = writeGeneratedTopic(d, 'pref', 'user', '偏好中文回复');
    assert.ok(fs.readFileSync(p, 'utf8').includes(GENERATED_MARKER));
    assert.equal(verifyGenerated(p), 'ok');
    assert.ok(shareCheck(p).safe);
    // 手改
    const raw = fs.readFileSync(p, 'utf8');
    fs.writeFileSync(p, raw.replace('偏好中文回复', '偏好英文回复'), 'utf8');
    assert.equal(verifyGenerated(p), 'hand_edited');
    assert.ok(shareCheck(p).issues.some(i => i.includes('generated state')));
    // 敏感串
    const q = writeGeneratedTopic(d, 'secret', 'user', 'key sk-abcdefghijklmnopqrstuvwxyz');
    assert.ok(shareCheck(q).issues.includes('sensitive pattern'));
    assert.ok(redact('key sk-abcdefghijklmnopqrstuvwxyz').includes('[REDACTED]'));
  } finally { clean(d); }
});

test('worker 接抽取门控 + 生成态：可推导候选被拒、accepted 带 marker、产出共享提示', () => {
  const d = tmp();
  try {
    const cfg = { ...DEFAULT_MEMORIES, dual_write: false };
    const r = runMemoriesWorker({ home: d, cfg, evidence: {
      repoText: 'export function computeFinalCost() {}' }, threads: [
      { sessionId: 'a', transcript: '', idleMs: 120000,
        rateLimitRemainingPercent: 100, usedExternalContext: false,
        suggested: [
          { name: 'derivable', type: 'project', body: 'export function computeFinalCost() {}' },
          { name: 'feedback_ok', type: 'feedback', body: '不要再用 rm -rf' },
          { name: 'pref', type: 'user', body: '偏好中文回复' },
        ] },
    ] });
    assert.equal(r.generated, 1);
    assert.equal(r.rejected.length, 1);
    assert.ok(r.rejected[0].reason.includes('repo text'));
    assert.equal(r.files.length, 2);
    for (const p of r.files) assert.ok(fs.readFileSync(p, 'utf8').includes(GENERATED_MARKER));
    assert.ok(Array.isArray(r.shareAdvice));
  } finally { clean(d); }
});

test('loop 接 native 端点与 provider retry 形状进报告', async () => {
  const d = tmp();
  try {
    const { db, close } = openSessionDb(path.join(d, 's.db'), SCHEMA);
    const idb = openIndex(path.join(d, 'i.db'), SCHEMA);
    ensureProject(db, 'p1', d);
    createSession(db, { id: 'sn', projectId: 'p1', slug: 'sn', directory: d, title: 't', version: '2' });
    const providerPort: ProviderPort = { send: async req =>
      req.compacted ? { ok: true } : { ok: false, reason: 'too_long' } };
    const r = await runLoop({ db, indexDb: idb, sessionId: 'sn', cwd: d,
      codexHome: path.join(d, 'home'), task: 'find X', driver: new DeterministicDriver(),
      rules: [{ action: 'grep', resource: '*', effect: 'allow' }],
      compaction: { auto: true, background: true, keep: { tokens: 15000 },
        buffer: '15%', type: 'native' },
      index: { ...INDEX_CONFIG, enabled: false }, memories: DEFAULT_MEMORIES,
      projectDocMaxBytes: 32768, instructionsConfig: [],
      model: { context: 128000, input: 128000, maxOutputTokens: 16000 },
      sandbox: 'workspace-write', network: false,
      nativeCompactor: new LocalNativeCompactor(), providerPort,
      providerName: 'p', modelName: 'm', maxSteps: 4 });
    assert.equal(r.providerRetry, 1);
    assert.ok(r.nativeCheckpoint?.opaque.startsWith('enc:'));
    assert.equal(r.nativePortable, false, '换模型不可移植');
    idb.close(); close();
  } finally { clean(d); }
});
