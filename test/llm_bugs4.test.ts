// 第四轮：剩余接线缺口的防回归
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTransport } from '../src/llm/transport.js';
import { createLLMV2, LLMDriverImpl } from '../src/llm/driver.js';
import { ModelCatalog, capsFromCatalog } from '../src/llm/catalog.js';
import type { ProviderProfile, LlmError } from '../src/llm/types.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llm-bugs4-'));
const clean = (d: string) => fs.rmSync(d, { recursive: true, force: true });
function profile(o: Partial<ProviderProfile> = {}): ProviderProfile {
  const { entry, source } = new ModelCatalog().get('deepseek-chat');
  return { id: 'x', wire: 'chat', wireDeclared: true, chatUrl: 'https://x/v1/chat/completions',
    auth: { header: 'Authorization', apiKeyEnv: 'X_KEY' }, model: 'deepseek-chat',
    caps: capsFromCatalog(entry, source),
    request: { maxTokensField: 'max_tokens', sendStreamOptions: true,
      sendParallelToolCalls: true, temperatureZero: 'send' },
    timeouts: { requestMs: 120000, streamIdleMs: 300000 },
    retries: { httpLayer: 3, samplingLoop: 3, maxCap: 2 },
    configSource: 'test', ...o } as ProviderProfile;
}
const rate = (): LlmError => ({ kind: 'rate-limit', retryable: true, status: 429,
  retryAfterMs: 1, message: 'rate' });

// BUG-17 [高] SDK 探测相对 cwd，CLI 在目标仓库执行时永远回退 fetch
test('BUG-17: 从非包目录 cwd 也能探测到包内可选 SDK', async () => {
  const root = process.cwd();
  const fake = path.join(root, 'node_modules/openai');
  fs.mkdirSync(fake, { recursive: true });
  fs.writeFileSync(path.join(fake, 'package.json'),
    '{"name":"openai","version":"0.0.0-probe","type":"module","main":"index.mjs"}');
  fs.writeFileSync(path.join(fake, 'index.mjs'),
    'export default class OpenAI { constructor(o){this.o=o;} get chat(){ return { completions: { create: async()=>({}) } }; } }');
  const other = tmp();
  try {
    const t = await (async () => {
      const prev = process.cwd(); process.chdir(other);
      try { return await createTransport(profile(), 'k'); } finally { process.chdir(prev); }
    })();
    assert.equal(t.name, 'openai-sdk');
  } finally { fs.rmSync(fake, { recursive: true, force: true }); clean(other); }
});

// BUG-18 [中] 429 重试耗尽后从不换 fallback profile
test('BUG-18: 429 耗尽后经 adapter 切到 backup 且后续调用沿用', async () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider="main"\n[model_providers.main]\nbase_url="https://a/v1"\n' +
      'env_key="K"\nfallback_profiles=["backup"]\n' +
      '[model_providers.backup]\nbase_url="https://b/v1"\nenv_key="K"\n');
    const inj: any = { name: 'mock',
      request: async (p: any) => p.id === 'backup'
        ? { raw: { choices: [{ message: { content: 'BACKUP_OK' }, finish_reason: 'stop' }] },
            headers: {}, status: 200 }
        : (() => { throw rate(); })(),
      stream: async () => ({ body: (async function* () {})(), headers: {} }) };
    const env = { K: 'k' } as any;
    const r = await createLLMV2({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d,
      env, injectTransport: inj });
    const a = await r.legacy.chat([{ role: 'user', content: 'x' }], []);
    assert.equal(a.content, 'BACKUP_OK');
    assert.equal(r.legacy.impl.profile().id, 'backup');
    const b = await r.legacy.chat([{ role: 'user', content: 'y' }], []);
    assert.equal(b.content, 'BACKUP_OK', '切换后 sticky，不回抖 main');
    assert.ok(r.driver.calls.some(c => c.warnings.some(w => w.includes('switched to backup'))));
  } finally { clean(d); }
});
test('BUG-18b: 无 fallback 或 backup 也失败时不静默伪装成功', async () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider="main"\n[model_providers.main]\nbase_url="https://a/v1"\nenv_key="K"\n');
    const inj: any = { name: 'mock', request: async () => { throw rate(); },
      stream: async () => ({ body: (async function* () {})(), headers: {} }) };
    const r = await createLLMV2({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d,
      env: { K: 'k' } as any, injectTransport: inj });
    await assert.rejects(() => r.legacy.chat([{ role: 'user', content: 'x' }], []),
      (e: any) => e.kind === 'rate-limit');
  } finally { clean(d); }
});

// BUG-19 [中] 双层重试嵌套使 maxCap 名不副实
test('BUG-19: maxCap 是全局请求预算，HTTP 层与采样循环相乘也不突破', async () => {
  let n = 0;
  const t: any = { name: 'mock', request: async () => { n++; throw rate(); },
    stream: async () => ({ body: (async function* () {})(), headers: {} }) };
  const d = new LLMDriverImpl('x', profile(), t, [], undefined, { X_KEY: 'k' } as any);
  await assert.rejects(() => d.chat({ messages: [{ role: 'user', content: 'x' }] }));
  assert.equal(n, 2, 'maxCap=2 恰好 2 次请求');
  // 新一轮 chat 重置预算
  await assert.rejects(() => d.chat({ messages: [{ role: 'user', content: 'y' }] }));
  assert.equal(n, 4);
});

// 回归：正常路径不受影响
test('回归: 429 后恢复不触发切换', async () => {
  let n = 0;
  const t: any = { name: 'mock', request: async () => {
    if (++n === 1) throw rate();
    return { raw: { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] },
      headers: {}, status: 200 }; },
    stream: async () => ({ body: (async function* () {})(), headers: {} }) };
  const d = new LLMDriverImpl('x', profile(), t, [], undefined, { X_KEY: 'k' } as any);
  assert.equal((await d.chat({ messages: [{ role: 'user', content: 'x' }] })).content, 'ok');
  assert.equal(n, 2);
});
