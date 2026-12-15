// 第七轮：协议边界与配置组合的防回归
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const ROOT = path.resolve('.');
import { chatUrlOf } from '../src/llm/profiles.js';
import { doFetch, urlOf, sdkBaseUrl } from '../src/llm/transport.js';
import { toWireMessages } from '../src/llm/codec.js';
import { buildWireBody } from '../src/llm/transform.js';
import { ModelCatalog, capsFromCatalog } from '../src/llm/catalog.js';
import type { ProviderProfile } from '../src/llm/types.js';

const { entry, source } = new ModelCatalog().get('deepseek-chat');
const base: ProviderProfile = { id: 'x', wire: 'chat', wireDeclared: true,
  chatUrl: 'https://x/v1/chat/completions', auth: { header: 'Authorization', apiKeyEnv: 'K' },
  model: 'm', caps: capsFromCatalog(entry, source),
  request: { maxTokensField: 'max_tokens', sendStreamOptions: true,
    sendParallelToolCalls: true, temperatureZero: 'send' },
  timeouts: { requestMs: 50, streamIdleMs: 1000 },
  retries: { httpLayer: 2, samplingLoop: 2, maxCap: 3 }, configSource: 'test' };

// BUG-35 [高] 内部 timer 超时被当成用户取消，HTTP 层重试完全失效
test('BUG-35: 内部超时归类 timeout，用户取消才是 aborted', async () => {
  const hanging: any = (_u: string, o: any) => new Promise((_res, rej) =>
    o.signal.addEventListener('abort', () =>
      rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  await assert.rejects(() => doFetch(base, { model: 'm' }, 'k', undefined, 20, hanging),
    (e: any) => e.kind === 'timeout' && e.retryable === true);
  const ctl = new AbortController(); ctl.abort();
  await assert.rejects(() => doFetch(base, { model: 'm' }, 'k', ctl.signal, 1000, hanging),
    (e: any) => e.kind === 'aborted' && e.retryable === false);
});

// BUG-36 [高] chatUrl 自带 query 与 queryParams 叠加出第二个 ?
test('BUG-36: urlOf 把两处 query 合并成一个串', () => {
  const p = { ...base, chatUrl: chatUrlOf('https://x/openai/v1?api-version=2024-10-21'),
    queryParams: { foo: 'bar' } };
  assert.equal(urlOf(p), 'https://x/openai/v1/chat/completions?api-version=2024-10-21&foo=bar');
  assert.equal(urlOf({ ...p, queryParams: undefined }),
    'https://x/openai/v1/chat/completions?api-version=2024-10-21');
  assert.equal(urlOf({ ...base, queryParams: { foo: 'bar' } }),
    'https://x/v1/chat/completions?foo=bar');
  assert.equal(urlOf(base), 'https://x/v1/chat/completions');
  const u = urlOf(p);
  assert.equal(u.indexOf('?'), u.lastIndexOf('?'), '只出现一个问号');
});

// BUG-37 [中] SDK baseURL 带 query 时未剥离 /chat/completions
test('BUG-37: sdkBaseUrl 剥离路径且保留 query', () => {
  const p = { ...base, chatUrl: chatUrlOf('https://x/openai/v1?api-version=2024-10-21') };
  assert.equal(sdkBaseUrl(p), 'https://x/openai/v1?api-version=2024-10-21');
  assert.equal(sdkBaseUrl(base), 'https://x/v1');
  assert.ok(!sdkBaseUrl(p).includes('/chat/completions'));
});

// BUG-38 [中] 连续多条 tool 结果插入伪 assistant 且 tool_call_id 重复
test('BUG-38: 多 tool 结果共享前驱、按声明顺序对 id', () => {
  const w = toWireMessages([
    { role: 'user', content: 'u' },
    { role: 'assistant', content: '',
      toolCalls: [{ name: 'grep', input: { pattern: 'a' } }, { name: 'read', input: { path: 'b' } }] },
    { role: 'tool', name: 'grep', result: 'r1' },
    { role: 'tool', name: 'read', result: 'r2' },
  ]);
  assert.equal(w.length, 4, '不插入额外 assistant');
  const assistants = w.filter(x => x.role === 'assistant');
  assert.equal(assistants.length, 1);
  const ids = assistants[0].tool_calls.map((t: any) => t.id);
  assert.equal(new Set(ids).size, 2);
  const tools = w.filter(x => x.role === 'tool');
  assert.deepEqual(tools.map(t => t.tool_call_id), ids);
  assert.deepEqual(tools.map(t => t.content), ['r1', 'r2']);
});
test('BUG-38b: 孤儿 tool 仍合成前驱，user 打断后不误用旧 id', () => {
  const w = toWireMessages([
    { role: 'user', content: 'u' },
    { role: 'assistant', content: '', toolCalls: [{ name: 'grep', input: { pattern: 'a' } }] },
    { role: 'user', content: 'again' },
    { role: 'tool', name: 'read', result: 'orphan' },
  ]);
  assert.equal(w.filter(x => x.role === 'assistant').length, 2);
  const orphan = w[w.length - 2];
  assert.equal(orphan.role, 'assistant');
  assert.equal(orphan.tool_calls[0].function.name, 'read');
  assert.equal(w[w.length - 1].tool_call_id, orphan.tool_calls[0].id);
});

// BUG-39 [低] temperature 警告说 clamped 但实际丢弃字段
test('BUG-39: 温度超限真钳制到 caps 上限', () => {
  const p = { ...base, caps: { ...base.caps, maxTemperature: 1 } };
  const w: string[] = [];
  const b = buildWireBody({ messages: [{ role: 'user', content: 'x' }], temperature: 1.5 }, p, w);
  assert.equal(b.temperature, 1);
  assert.ok(w.some(x => x.includes('clamped')));
  const b2 = buildWireBody({ messages: [{ role: 'user', content: 'x' }], temperature: 0.3 }, p, w);
  assert.equal(b2.temperature, 0.3, '范围内不改动');
});

// BUG-40 [中] SQLite 构造阶段 disk I/O error 是裸错误，不给路径也不给处置建议
test('BUG-40: 构造失败给带路径与 sqlite_home 提示的可读诊断', () => {
  const { openSessionDb } = require('../src/session.js') as typeof import('../src/session.js');
  const { openIndex } = require('../src/code_index.js') as typeof import('../src/code_index.js');
  const schema = path.join(ROOT, 'schema.sql');
  const asDir = path.join(os.tmpdir(), 'llm_bugs7_sqlite_is_a_dir');
  require('node:fs').mkdirSync(asDir, { recursive: true });
  assert.throws(() => openSessionDb(asDir, schema),
    /sqlite open failed at .*sqlite_home to a writable local path/);
  assert.throws(() => openIndex(asDir, schema),
    /sqlite open failed at .*code_index\.index_path to a writable local path/);
});

// BUG-41 [中] cleanupSessionLogs 是零调用点的死代码：会话日志清理能力没有入口
test('BUG-41: cleanup 命令接线且排除记忆目录', () => {
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'llm_bugs7_cleanup-'));
  const cli = path.join(ROOT, 'src', 'cli.ts');
  try {
    const sess = path.join(home, 'sessions');
    fs.mkdirSync(path.join(sess, 'memories'), { recursive: true });
    fs.writeFileSync(path.join(sess, 'old.log'), 'x');
    fs.writeFileSync(path.join(sess, 'memories', 'keep.md'), 'x');
    fs.utimesSync(path.join(sess, 'old.log'), new Date(0), new Date(0));
    fs.utimesSync(path.join(sess, 'memories', 'keep.md'), new Date(0), new Date(0));
    // 通过 createRequire 直接调函数验证语义；命令面单独用 help 断言
    const { cleanupSessionLogs } = require('../src/memory_files.js') as typeof import('../src/memory_files.js');
    const removed = cleanupSessionLogs(home, 30);
    assert.ok(removed.some(p => p.endsWith('old.log')));
    assert.ok(fs.existsSync(path.join(sess, 'memories', 'keep.md')), '记忆目录被排除');
    const help = require('node:child_process').execFileSync(
      process.execPath,
      [path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), cli, 'help'],
      { cwd: home, encoding: 'utf8' });
    assert.ok(help.includes('cleanup --days N'), '命令面已列出 cleanup');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
