// 第三轮 bug 巡检的防回归用例（每条对应一次实测发现的缺陷）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextEncoder } from 'node:util';
import { loadLlmConfig, llmDebug } from '../src/llm/config.js';
import { selectProfile } from '../src/llm/registry.js';
import { LLMDriverImpl, createLLMV2 } from '../src/llm/driver.js';
import { ModelCatalog, capsFromCatalog } from '../src/llm/catalog.js';
import type { ProviderProfile, LlmError } from '../src/llm/types.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llm-bugs3-'));
const clean = (d: string) => fs.rmSync(d, { recursive: true, force: true });
const enc = new TextEncoder();
function profile(over: Partial<ProviderProfile> = {}): ProviderProfile {
  const { entry, source } = new ModelCatalog().get('deepseek-chat');
  return { id: 'x', wire: 'chat', wireDeclared: true,
    chatUrl: 'https://api.x/v1/chat/completions',
    auth: { header: 'Authorization', apiKeyEnv: 'X_KEY' }, model: 'deepseek-chat',
    caps: capsFromCatalog(entry, source),
    request: { maxTokensField: 'max_tokens', sendStreamOptions: true,
      sendParallelToolCalls: true, temperatureZero: 'send' },
    timeouts: { requestMs: 120000, streamIdleMs: 300000 },
    retries: { httpLayer: 1, samplingLoop: 2, maxCap: 100 },
    configSource: 'test', ...over } as ProviderProfile;
}
const err = (kind: string, wait?: number): LlmError => ({ kind: kind as any,
  retryable: true, status: kind === 'rate-limit' ? 429 : 500,
  retryAfterMs: wait, message: kind });

// BUG-9 [高] 注入 env 的凭据必须到达 driver（此前 driver 构造函数只读 process.env）
test('BUG-9: createLLMV2 注入 env 时 driver 能拿到 key', async () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "main"\n[model_providers.main]\nbase_url = "https://x/v1"\nenv_key = "INJECTED"\n');
    const injected = { INJECTED: 'sk-injected' } as any;
    delete process.env.INJECTED;
    const r = await createLLMV2({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d,
      env: injected, sessionId: 's1' });
    assert.equal(r.credentialPlaceholder, '$INJECTED (set, len=11)');
    assert.deepEqual((r.driver as any).sessions, ['s1'], 'sessionId 传到 driver 供 sticky 降级');
    assert.doesNotThrow(() => r.driver.placeholder());
  } finally { clean(d); }
});

// BUG-10 [高] OPENCODE_CONFIG 指向 .json 必须按 JSONC 解析；warning 不回显配置内容
test('BUG-10: OPENCODE_CONFIG 指向 JSON 且错误不泄露配置', () => {
  const d = tmp();
  try {
    const f = path.join(d, 'custom.json');
    fs.writeFileSync(f, '{ "providers": { "p": { "npm": "@ai-sdk/openai-compatible",\n' +
      ' "env": ["SECRET_VAR"], "settings": { "baseURL": "https://x/v1" },\n' +
      ' "models": { "deepseek-chat": {} } } } }');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d,
      env: { OPENCODE_CONFIG: f, SECRET_VAR: 'k' } as any });
    assert.ok(c.registry.profiles.has('p'));
    assert.deepEqual(c.warnings, []);
    const bad = path.join(d, 'bad.json');
    fs.writeFileSync(bad, '{ "providers": BROKEN_WITH_SECRET_VAR }');
    const c2 = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d,
      env: { OPENCODE_CONFIG: bad } as any });
    assert.ok(c2.warnings.length >= 1);
    assert.ok(!c2.warnings.join(' ').includes('BROKEN_WITH_SECRET_VAR'),
      'warning 不回显解析器附带的文件内容片段');
    assert.ok(c2.warnings[0].length < 260);
  } finally { clean(d); }
});

// BUG-11 [中] fallback_profiles 汇总到 registry.fallbackOf，selectProfile ③ 生效
test('BUG-11: fallback_profiles 接线并可被 selectProfile 命中', () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "main"\n[model_providers.main]\nbase_url = "https://a/v1"\n' +
      'env_key = "K"\nfallback_profiles = ["backup"]\n' +
      '[model_providers.backup]\nbase_url = "https://b/v1"\nenv_key = "K"\n');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d });
    assert.deepEqual(c.registry.fallbackOf.get('main'), ['backup']);
    assert.deepEqual(c.registry.profiles.get('main')!.fallbackProfiles, ['backup']);
    assert.equal(selectProfile(c.registry, { fallbackOf: 'main' }).id, 'backup');
    assert.equal(selectProfile(c.registry, { explicit: 'main' }).id, 'main', '显式仍优先');
  } finally { clean(d); }
});

// BUG-12 [中] 传输层重试耗尽后会话级 sticky 降级
test('BUG-12: HTTP 层耗尽标 sticky，且只标一次', async () => {
  const t: any = { name: 'mock',
    request: async () => { throw err('upstream'); },
    stream: async () => ({ body: (async function* () {})(), headers: {} }) };
  const d = new LLMDriverImpl('x', profile(), t, ['s1'], undefined, { X_KEY: 'k' } as any);
  await assert.rejects(() => d.chat({ messages: [{ role: 'user', content: 'x' }] }));
  assert.equal(d.transportState.isDegraded('s1'), true);
  assert.equal(d.transportState.reason('s1'), 'upstream');
  assert.equal(d.transportState.degrade('s1', 'again'), false, '一次性，不抖动');
  assert.equal(d.transportState.isDegraded('other'), false);
});

// BUG-13 [中] stream 落 llm_call / 记录 degraded / 弱模型文本兜底
test('BUG-13: stream 的可观测性与文本兜底与 chat 对齐', async () => {
  const t: any = { name: 'mock',
    request: async () => ({ raw: {}, headers: {}, status: 200 }),
    stream: async () => ({ headers: {}, body: (async function* () {
      yield enc.encode('data: {"choices":[{"delta":{"content":"{\\"name\\":\\"grep\\",\\"input\\":{}}"}}]}\n\n');
      yield enc.encode('data: [DONE]\n\n'); })() }) };
  const db = { prepare: (_sql: string) => ({ run: (...a: any[]) => { (db as any).rows.push(a); } }),
    rows: [] as any[] };
  const d = new LLMDriverImpl('x', profile(), t, [], db as any, { X_KEY: 'k' } as any);
  const evs: any[] = [];
  for await (const e of d.stream({ messages: [{ role: 'user', content: 'x' }],
    tools: [{ name: 'grep', parameters: { type: 'object' } }] })) evs.push(e);
  assert.ok(evs.some(e => e.type === 'tool-call'), '纯文本兜底产出 tool-call');
  assert.equal(d.calls.length, 1);
  assert.equal(d.calls[0].degraded, true);
  assert.ok(d.calls[0].warnings.some(w => w.includes('stream')));
  assert.equal((db as any).rows.length, 1, '落 llm_call');
  assert.equal((db as any).rows[0][6], 1, 'degraded 列写成 1');
});

// BUG-14 [中] 采样循环内部仍走 HTTP 层重试，5xx 不被误判为不可重试
test('BUG-14: 采样循环遇 5xx 由 HTTP 层重试后继续', async () => {
  let n = 0;
  const t: any = { name: 'mock',
    request: async () => { n++; if (n === 1) throw err('rate-limit', 1);
      if (n === 2) throw err('upstream');
      return { raw: { choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] },
        headers: {}, status: 200 }; },
    stream: async () => ({ body: (async function* () {})(), headers: {} }) };
  const d = new LLMDriverImpl('x', profile(), t, [], undefined, { X_KEY: 'k' } as any);
  const r = await d.chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(r.content, 'ok');
  assert.equal(n, 3);
});

// BUG-15 [低] credentialPlaceholders 填充且与注入 env 一致，不含明文
test('BUG-15: credentialPlaceholders 与 llmDebug 一致', () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "main"\n[model_providers.main]\nbase_url = "https://x/v1"\nenv_key = "K"\n');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d,
      env: { K: 'sk-secret' } as any });
    assert.deepEqual(c.credentialPlaceholders, ['main: $K (set, not shown)']);
    assert.ok(!c.credentialPlaceholders.join('').includes('sk-secret'));
    assert.ok(llmDebug(c, c.registry.profiles.get('main')!).includes('$K (set, not shown)'));
  } finally { clean(d); }
});

// BUG-16 [低] reasoningEcho=required 但响应无 reasoning 字段时给 warning
test('BUG-16: required echo 缺字段时告警', async () => {
  const t: any = { name: 'mock', request: async () => ({ raw: {
    choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }, headers: {}, status: 200 }),
    stream: async () => ({ body: (async function* () {})(), headers: {} }) };
  const p = profile({ caps: { ...profile().caps, reasoningEcho: 'required' } });
  const d = new LLMDriverImpl('x', p, t, [], undefined, { X_KEY: 'k' } as any);
  const r = await d.chat({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(r.reasoning, undefined);
  assert.ok(d.calls[0].warnings.some(w => w.includes('reasoningEcho=required')));
});

// 回归：正常 chat 路径不受本轮重构影响
test('回归: 标准 function calling 仍产出 toolCalls 与 llm_call', async () => {
  const t: any = { name: 'mock', request: async () => ({ raw: {
    choices: [{ message: { content: '', tool_calls: [{ index: 0,
      function: { name: 'grep', arguments: '{"pattern":"x"}' } }] }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 2, completion_tokens: 3 } }, headers: {}, status: 200 }),
    stream: async () => ({ body: (async function* () {})(), headers: {} }) };
  const d = new LLMDriverImpl('x', profile(), t, [], undefined, { X_KEY: 'k' } as any);
  const r = await d.chat({ messages: [{ role: 'user', content: 'x' }],
    tools: [{ name: 'grep', parameters: { type: 'object' } }] });
  assert.equal(r.toolCalls[0].name, 'grep');
  assert.equal(r.stopReason, 'tool');
  assert.equal(d.calls[0].degraded, false);
  assert.equal(d.calls[0].inputTokens, 2);
});
