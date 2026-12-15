// 第二轮 bug 巡检的防回归用例（每条对应一次实测发现的缺陷）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextEncoder } from 'node:util';
import { SSEParser, parseSSEStream } from '../src/llm/sse.js';
import { classify } from '../src/llm/errors.js';
import { buildWireBody } from '../src/llm/transform.js';
import { OpenAISdkTransport } from '../src/llm/transport.js';
import { LLMDriverImpl } from '../src/llm/driver.js';
import { loadLlmConfig, llmDebug, credentialStatus } from '../src/llm/config.js';
import { validateCredentials } from '../src/llm/registry.js';
import { resolveCredential } from '../src/llm/profiles.js';
import { ModelCatalog, capsFromCatalog } from '../src/llm/catalog.js';
import type { ProviderProfile } from '../src/llm/types.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llm-bugs-'));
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
    retries: { httpLayer: 2, samplingLoop: 2, maxCap: 100 },
    configSource: 'test', ...over } as ProviderProfile;
}

// BUG-1 [高] 双源 model 语义冲突：OpenCode 根 model 是 "provider/model"，不得覆盖 Codex 的 slug
test('BUG-1: 双读时 OpenCode model 选择符不覆盖 Codex 模型 slug', () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "mock"\nmodel = "deepseek-chat"\n' +
      '[model_providers.mock]\nbase_url = "https://x/v1"\nenv_key = "K"\nwire_api = "chat"\n');
    fs.writeFileSync(path.join(d, 'opencode.jsonc'),
      '{ "model": "mock/deepseek-chat", "providers": {} }');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d });
    assert.equal(c.registry.profiles.get('mock')!.model, 'deepseek-chat');
    assert.equal(c.registry.defaultProfile, 'mock');
  } finally { clean(d); }
});
test('BUG-1b: 只有 OpenCode 选择符时也能定出 default 与 slug', () => {
  const d = tmp();
  try {
    fs.writeFileSync(path.join(d, 'opencode.jsonc'),
      '{ "model": "glm/glm-4.6#high", "providers": { "glm": {\n' +
      ' "npm": "@ai-sdk/openai-compatible", "env": ["K"],\n' +
      ' "settings": { "baseURL": "https://x/api/paas/v4" },\n' +
      ' "models": { "glm-4.6": {} } } } }');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d });
    assert.equal(c.registry.defaultProfile, 'glm');
    assert.equal(c.registry.profiles.get('glm')!.model, 'glm-4.6');
  } finally { clean(d); }
});

// BUG-2 [高] SSEParser 的 dataLines/eventName 必须是实例状态，跨 push 保留
test('BUG-2: event 与 data 分帧、多行 data 跨帧不丢', () => {
  const p = new SSEParser();
  assert.deepEqual(p.push(enc.encode('event: response.completed\n')), []);
  assert.deepEqual(p.push(enc.encode('data: {"a":1}\n')), []);
  assert.deepEqual(p.push(enc.encode('data: {"b":2}\n\n')),
    [{ kind: 'terminal', event: 'response.completed', value: '{"a":1}\n{"b":2}' }]);
});
test('BUG-2b: 末尾完整一帧无空行也必须产出（不重复拼接）', async () => {
  const g = (async function* () {
    yield enc.encode('data: {"choices":[{"delta":{"content":"x"}}]}');
  })();
  const kinds: string[] = [];
  for await (const e of parseSSEStream(g)) kinds.push(e.type);
  assert.deepEqual(kinds, ['chunk', 'done']);
});
test('BUG-2c: 无 [DONE] 且末帧无换行，chunk 与 done 都到', async () => {
  const g = (async function* () {
    yield enc.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n');
    yield enc.encode('data: {"choices":[{"delta":{"content":"b"}}]}');
  })();
  const kinds: string[] = [];
  for await (const e of parseSSEStream(g)) kinds.push(e.type);
  assert.deepEqual(kinds, ['chunk', 'chunk', 'done']);
});

// BUG-3 [中] 可选 openai SDK 返回对象流，协议边界必须包装成 SSE 字节
test('BUG-3: SDK 对象流包装成 SSE 字节后可被 parseSSEStream 消费', async () => {
  const fakeClient = { chat: { completions: { create: async () =>
    (async function* () { yield { choices: [{ delta: { content: 'hi' } }] };
      yield { choices: [{ delta: { tool_calls: [{ index: 0,
        function: { name: 'grep', arguments: '{"p":"x"}' } }] } }] }; })() } } };
  const t = new OpenAISdkTransport(fakeClient as any);
  const s = await t.stream(profile(), { stream: true }, 'k');
  const kinds: string[] = [];
  for await (const e of parseSSEStream(s.body)) kinds.push(e.type);
  assert.ok(kinds.includes('chunk'));
  assert.ok(kinds.includes('done'));
  assert.equal(kinds.filter(k => k === 'chunk').length, 2);
});

// BUG-4 [中] HTTP 200 + body 错误信封按状态码分型会误判
test('BUG-4: body code 决定 kind（OVER_CAPACITY / content_filter / context）', () => {
  assert.equal(classify({ status: 200, body: '{"error":{"code":"OVER_CAPACITY"}}' }).kind, 'rate-limit');
  assert.equal(classify({ status: 200, body: '{"error":{"code":"OVER_CAPACITY"}}' }).retryAfterMs, 30000);
  assert.equal(classify({ status: 400, body: '{"error":{"code":"content_filter"}}' }).kind, 'content-filter');
  assert.equal(classify({ status: 400, body: '{"error":{"code":"context_length_exceeded"}}' }).kind,
    'context-overflow');
  assert.equal(classify({ status: 402, body: '{"error":{"code":"INSUFFICIENT_QUOTA"}}' }).kind, 'quota');
});

// BUG-5 [中] transformRequest 钩子抛错要有可诊断的 LlmError，而不是裸 Error
test('BUG-5: transformRequest 抛错归类为 invalid-request 且 warnings 可见', async () => {
  const p = profile({ transformRequest: () => { throw new Error('boom'); } });
  process.env.X_KEY = 'k';
  const t: any = { name: 'mock',
    request: async () => ({ raw: { choices: [{ message: { content: 'ok' } }] }, headers: {}, status: 200 }),
    stream: async () => ({ body: (async function* () {})(), headers: {} }) };
  const d = new LLMDriverImpl('x', p, t);
  await assert.rejects(() => d.chat({ messages: [{ role: 'user', content: 'x' }] }),
    (e: any) => e.kind === 'invalid-request' && /transformRequest failed/.test(e.message));
  const evs: any[] = [];
  for await (const e of d.stream({ messages: [{ role: 'user', content: 'x' }] })) evs.push(e);
  assert.equal(evs[0].type, 'error');
  assert.equal(evs[0].error.kind, 'invalid-request');
  delete process.env.X_KEY;
});

// BUG-6 [中] 凭据错误信息重复 "mock: profile mock:"
test('BUG-6: 凭据错误不带重复 profile 前缀', () => {
  const c = { profiles: new Map([['mock', profile({ id: 'mock', auth: {
    header: 'Authorization', apiKeyEnv: 'NEVER_SET' } })]]),
    defaultProfile: 'mock', fallbackOf: new Map<string, string[]>() };
  const errs = validateCredentials(c, {});
  assert.equal(errs.length, 1);
  assert.equal(errs[0], 'mock: missing credential $NEVER_SET');
  assert.ok(!errs[0].includes('profile mock'));
  assert.throws(() => resolveCredential(profile({ id: 'mock' }), {}),
    /missing credential \$X_KEY/);
});

// BUG-7 [中] llm status 缺 key 时只显示 "(not shown)"，不提示缺失
test('BUG-7: credentialStatus 标注 MISSING 且不泄露明文', () => {
  const p = profile({ id: 'mock', auth: { header: 'Authorization', apiKeyEnv: 'K' } });
  assert.equal(credentialStatus(p, {}), '$K (MISSING)');
  assert.equal(credentialStatus(p, { K: 'sk-secret' }), '$K (set, not shown)');
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "mock"\nmodel = "deepseek-chat"\n' +
      '[model_providers.mock]\nbase_url = "https://x/v1"\nenv_key = "K"\n');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d });
    const out = llmDebug(c, c.registry.profiles.get('mock'));
    assert.ok(out.includes('$K (MISSING)'));
    assert.ok(!out.includes('sk-secret'));
  } finally { clean(d); }
});

// BUG-8 [低] 回归：正常 wire body 不受钩子改动影响
test('BUG-8: 正常 transform 路径仍产出标准 tools 与 model', () => {
  const w: string[] = [];
  const b = buildWireBody({ messages: [{ role: 'user', content: 'hi' }],
    tools: [{ name: 'grep', parameters: { type: 'object' } }], temperature: 0 }, profile(), w);
  assert.equal(b.model, 'deepseek-chat');
  assert.equal(b.tools[0].function.name, 'grep');
  assert.equal(b.temperature, 0);
  assert.deepEqual(w, []);
});
