import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextEncoder } from 'node:util';
import { deterministicId, toWireMessages, toWireTools, toWireToolChoice,
  ToolCallAccumulator, fromWireMessage, recoverToolCallsFromText, specsForNames,
  deltaToEvents, finishReasonOf } from '../src/llm/codec.js';
import { ModelCatalog, BUILTIN_CATALOG, capsFromCatalog, FALLBACK_ASSUMPTIONS } from '../src/llm/catalog.js';
import { chatUrlOf, deepMerge, mergeHeaders, wireFromNpm, buildProfiles,
  resolveCredential } from '../src/llm/profiles.js';
import { selectProfile, validateCredentials } from '../src/llm/registry.js';
import { isContextOverflow, retryAfterMs, classify } from '../src/llm/errors.js';
import { httpLayerRetryable, samplingLoopRetryable, SessionTransportState,
  withRetry, backoffMs } from '../src/llm/retry.js';
import { SSEParser, parseSSEStream } from '../src/llm/sse.js';
import { buildWireBody, fromWireResponse, extractMetadata } from '../src/llm/transform.js';
import { LLMDriverImpl, LegacyLLMAdapter, createLLMV2 } from '../src/llm/driver.js';
import { loadLlmConfig, llmDebug, legacyProfile } from '../src/llm/config.js';
import type { WireTransport } from '../src/llm/transport.js';
import type { ProviderProfile, LlmError } from '../src/llm/types.js';
import { runLoop } from '../src/loop.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llm-'));
const clean = (d: string) => fs.rmSync(d, { recursive: true, force: true });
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
    configSource: 'test', ...over };
}
class MockTransport implements WireTransport {
  readonly name = 'mock';
  calls: Array<Record<string, any>> = [];
  constructor(private respond: (body: any, n: number) => any | Promise<any>) {}
  async request(_p: any, body: any) { this.calls.push(body); return { raw: await this.respond(body, this.calls.length),
    headers: {} as any, status: 200 }; }
  async stream(_p: any, body: any) { this.calls.push(body);
    const raw: any = await this.respond(body, this.calls.length);
    const chunks = Array.isArray(raw) ? raw.map(x => typeof x === 'string' ? x : JSON.stringify(x)) : [JSON.stringify(raw)];
    return { body: (async function* () { for (const c of chunks)
      yield new TextEncoder().encode(`data: ${c}\n\n`);
      yield new TextEncoder().encode('data: [DONE]\n\n'); })(), headers: {} as any };
  }
}

test('codec: 确定性 id 与 index 消解同名同参并发', () => {
  assert.notEqual(deterministicId('grep', { a: 1 }, 0), deterministicId('grep', { a: 1 }, 1));
  assert.equal(deterministicId('grep', { a: 1 }, 0), deterministicId('grep', { a: 1 }, 0));
});
test('codec: system 合并、tool 补 assistant 前驱、reasoning 原样挂回', () => {
  const w = toWireMessages([{ role: 'system', content: 'A' }, { role: 'system', content: 'B' },
    { role: 'assistant', content: '', toolCalls: [{ name: 'grep', input: { p: 'x' } }],
      reasoning: 'THINK' }, { role: 'tool', name: 'grep', result: 'ok' }]);
  assert.equal(w[0].role, 'system'); assert.equal(w[0].content, 'A\n\nB');
  assert.equal(w[1].tool_calls[0].function.name, 'grep');
  assert.equal(w[1].reasoning_content, 'THINK');
  assert.equal(w[2].role, 'tool'); assert.equal(w[2].tool_call_id, w[1].tool_calls[0].id);
  const standalone = toWireMessages([{ role: 'tool', name: 'read', result: 'r' }]);
  assert.equal(standalone[0].role, 'assistant'); assert.ok(standalone[0].tool_calls);
});
test('codec: 分片乱序按 index 落位，坏 JSON 不丢整轮', () => {
  const a = new ToolCallAccumulator();
  a.add(1, { name: 'read', argumentsChunk: '{"path":' });
  a.add(0, { name: 'grep', argumentsChunk: '{"pattern"' });
  a.add(0, { argumentsChunk: ':"x"}' });
  a.add(1, { argumentsChunk: '"a.ts"}' });
  const { toolCalls, malformed } = a.finish();
  assert.deepEqual(toolCalls.map(t => t.name), ['grep', 'read']);
  assert.deepEqual(toolCalls[1].input, { path: 'a.ts' });
  assert.equal(malformed.length, 0);
  const b = new ToolCallAccumulator(); b.add(0, { name: 'x', argumentsChunk: '{bad' });
  assert.equal(b.finish().malformed.length, 1);
});
test('codec: 弱模型文本兜底 7 种形态', () => {
  const specs = specsForNames(['grep']);
  assert.equal(recoverToolCallsFromText('{"name":"grep","input":{"pattern":"x"}}', specs)?.[0].name, 'grep');
  assert.equal(recoverToolCallsFromText('```json\n{"name":"grep","input":{"pattern":"x"}}\n```', specs)?.[0].name, 'grep');
  assert.equal(recoverToolCallsFromText('blah {"name":"grep","input":{"pattern":"x"}} tail', specs)?.[0].name, 'grep');
  assert.equal(recoverToolCallsFromText('{"name":"unknown","input":{}}', specs), undefined);
  assert.equal(recoverToolCallsFromText('{"name":"grep","input":{}}', specs), undefined,
    '缺 required 参数（真实 schema）的文本兜底也应拒绝');
  assert.equal(recoverToolCallsFromText('{"name":"grep"}', specsForNames([]))?.[0].name, 'grep');
  assert.equal(recoverToolCallsFromText('plain text', specs), undefined);
  const withReq = [{ name: 'read', parameters: { type: 'object', required: ['path'] } }];
  assert.equal(recoverToolCallsFromText('{"name":"read","input":{}}', withReq as any), undefined);
  assert.ok(recoverToolCallsFromText('{"name":"read","input":{"path":"a"}}', withReq as any));
});
test('codec: delta 含 reasoning / usage / 分片工具 / finish', () => {
  const ev = deltaToEvents({ choices: [{ delta: { content: 'hi', reasoning_content: 'R',
    tool_calls: [{ index: 0, function: { name: 'grep', arguments: '{"p"' } }] },
    finish_reason: 'tool_calls' }], usage: { prompt_tokens: 3, completion_tokens: 4 } });
  assert.ok(ev.some(e => e.type === 'reasoning-delta'));
  assert.ok(ev.some(e => e.type === 'tool-call-delta'));
  assert.ok(ev.some(e => e.type === 'usage'));
  assert.equal(ev.find(e => e.type === 'finish')?.stopReason, 'tool');
  assert.equal(finishReasonOf('length'), 'length');
});

test('catalog: 命中标注 catalog，未知走保守假设并标注', () => {
  const c = new ModelCatalog();
  assert.equal(c.get('deepseek-chat').source, 'catalog');
  const u = c.get('some-new-model');
  assert.equal(u.source, 'fallback-assumption');
  assert.equal(u.entry.contextWindow, 200000);
  assert.equal(u.entry.outputLimit, 32000);
  assert.equal(capsFromCatalog(u.entry, u.source).source, 'fallback-assumption');
  assert.ok(c.get('author/deepseek-chat').source === 'catalog', '别名匹配');
});

test('profiles: chatUrl 不重复拼 /v1，各家官方基址可表达', () => {
  assert.equal(chatUrlOf('https://api.deepseek.com'), 'https://api.deepseek.com/chat/completions');
  assert.equal(chatUrlOf('https://open.bigmodel.cn/api/paas/v4'),
    'https://open.bigmodel.cn/api/paas/v4/chat/completions');
  assert.equal(chatUrlOf('https://ark.cn-beijing.volces.com/api/v3'),
    'https://ark.cn-beijing.volces.com/api/v3/chat/completions');
  assert.equal(chatUrlOf('https://x/v1/chat/completions'), 'https://x/v1/chat/completions');
});
test('profiles: 三级合并与 header 大小写不敏感', () => {
  assert.deepEqual(deepMerge({ a: { x: 1 }, b: 2 }, { a: { y: 3 } }), { a: { x: 1, y: 3 }, b: 2 });
  assert.deepEqual(deepMerge({ a: [1] }, { a: [2] }), { a: [2] });
  assert.deepEqual(mergeHeaders({ 'X-A': '1' }, { 'x-a': '2' }), { 'x-a': '2' });
  assert.equal(wireFromNpm('@ai-sdk/openai-compatible'), 'chat');
  assert.equal(wireFromNpm('@ai-sdk/openai'), 'responses');
});
test('profiles: 双读官方键结果逐字段相等（Codex 表 vs OpenCode 表）', () => {
  const cat = new ModelCatalog();
  const a = buildProfiles({ codexProviders: { p: { name: 'P', base_url: 'https://x/v1',
    env_key: 'X_KEY', wire_api: 'chat' } }, catalog: cat,
    topLevel: { model_provider: 'p', model: 'deepseek-chat' } });
  const b = buildProfiles({ openCodeProviders: { p: { name: 'P',
    npm: '@ai-sdk/openai-compatible', env: ['X_KEY'],
    settings: { baseURL: 'https://x/v1' },
    models: { 'deepseek-chat': {} } } }, catalog: cat,
    topLevel: { model: 'p/deepseek-chat' } });
  const x = [...a.values()][0], y = [...b.values()][0];
  assert.equal(x.chatUrl, y.chatUrl); assert.equal(x.wire, y.wire);
  assert.equal(x.auth.apiKeyEnv, y.auth.apiKeyEnv);
  assert.equal(x.model, y.model); assert.equal(x.wireDeclared, y.wireDeclared, 'npm 也算显式声明');
  assert.equal(y.caps.source, 'catalog');
});
test('profiles: compatibility quirks 变成差异数据而非 if/else', () => {
  const cat = new ModelCatalog();
  const m = buildProfiles({ openCodeProviders: { glm: { npm: '@ai-sdk/openai-compatible',
    settings: { baseURL: 'https://open.bigmodel.cn/api/paas/v4' },
    compatibility: ['omit_temperature_zero', 'drop_stream_options'],
    models: { 'glm-4.6': {} } } }, catalog: cat });
  const p = m.get('glm')!;
  assert.equal(p.request.temperatureZero, 'omit');
  assert.equal(p.request.sendStreamOptions, false);
  assert.equal(p.chatUrl, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
});
test('profiles: 凭据纪律只解析变量名，不落明文', () => {
  const p = profile();
  const r = resolveCredential(p, { X_KEY: 'sk-secret' });
  assert.equal(r.key, 'sk-secret'); assert.ok(r.placeholder.includes('len=9'));
  assert.ok(!r.placeholder.includes('sk-secret'));
  assert.throws(() => resolveCredential(p, {}), /missing credential/);
});

test('registry: 选择顺序 显式→前缀→default→报错，不静默回落', () => {
  const p = profile(), q = profile({ id: 'qwen' });
  const reg = { profiles: new Map([['x', p], ['qwen', q]]), defaultProfile: 'x',
    fallbackOf: new Map<string, string[]>() };
  assert.equal(selectProfile(reg, { explicit: 'qwen', model: 'x' }).id, 'qwen');
  assert.equal(selectProfile(reg, { model: 'qwen/qwen-plus' }).id, 'qwen');
  assert.equal(selectProfile(reg, {}).id, 'x');
  assert.throws(() => selectProfile({ profiles: new Map(), fallbackOf: new Map() }, {}),
    /no provider profile selected/);
  assert.deepEqual(validateCredentials(reg, { X_KEY: 'k' }), [], '单 profile 有 key 即通过');
  assert.equal(validateCredentials(reg, {}).length, 2, '缺 key 全部列出');
});

test('errors: overflow 12 类模式、retryAfter 双解析、分类不重试 auth', () => {
  assert.ok(isContextOverflow({ error: { code: 'context_length_exceeded' } }));
  assert.ok(isContextOverflow('输入过长'));
  assert.equal(isContextOverflow({ error: { code: 'invalid_api_key' } }), false);
  assert.equal(retryAfterMs({ get: (n: string) => n === 'Retry-After' ? '3' : null }), 3000);
  assert.equal(retryAfterMs({ 'x-ratelimit-reset': '1s' } as any), 1000);
  const now = 1797240000000;
  assert.equal(retryAfterMs({ 'x-ratelimit-reset': String(now + 5000) } as any, now), 5000);
  assert.equal(classify({ status: 401, body: 'x' }).retryable, false);
  assert.equal(classify({ status: 429, headers: { get: () => '2' } }).retryAfterMs, 2000);
  assert.equal(classify({ body: 'maximum context length' }).kind, 'context-overflow');
});
test('retry: 双层分型、会话级一次性降级', async () => {
  assert.equal(httpLayerRetryable({ kind: 'upstream' } as LlmError), true);
  assert.equal(httpLayerRetryable({ kind: 'rate-limit' } as LlmError), false, '429 不进 HTTP 层');
  assert.equal(samplingLoopRetryable({ kind: 'rate-limit', retryAfterMs: 1 } as LlmError), true);
  assert.equal(samplingLoopRetryable({ kind: 'rate-limit' } as LlmError), false, '无 Retry-After 立即结束');
  const s = new SessionTransportState();
  assert.equal(s.degrade('s1', 'ws-426'), true);
  assert.equal(s.degrade('s1', 'again'), false, '会话级 sticky');
  assert.equal(s.reason('s1'), 'ws-426');
  let n = 0;
  const r = await withRetry(async () => { if (++n < 3) throw { kind: 'upstream', retryable: true } as LlmError;
    return 'ok'; }, { maxAttempts: 3, accept: httpLayerRetryable,
      wait: async () => {}, classifyError: e => e as LlmError });
  assert.equal(r, 'ok'); assert.equal(n, 3);
  assert.ok(backoffMs(2) >= 2000);
});

test('sse: 残行、UTF-8 跨帧、无 DONE、畸形帧、心跳', async () => {
  const p = new SSEParser();
  const enc = new TextEncoder();
  assert.deepEqual(p.push(enc.encode('data: {"a":1}\n\n')), [{ kind: 'data', value: '{"a":1}' }]);
  assert.deepEqual(p.push(enc.encode('data: ')), []);
  assert.deepEqual(p.push(enc.encode('{"b":2}\n\n')), [{ kind: 'data', value: '{"b":2}' }]);
  assert.deepEqual(p.push(enc.encode('data: [DONE]\n\n')), [{ kind: 'done' }]);
  const gen = (async function* () {
    yield enc.encode('data: {"choices":[{"delta":{"content":"你"}');
    yield enc.encode('}]}\n\n: heartbeat\n\ndata: {bad json}\n\n');
  })();
  const kinds: string[] = [];
  for await (const e of parseSSEStream(gen)) kinds.push(e.type);
  assert.ok(kinds.includes('chunk'), 'UTF-8 / 残行拼回');
  assert.ok(kinds.includes('malformed'));
  assert.ok(kinds.includes('done'));
  assert.equal(kinds[kinds.length - 1], 'done', '无 [DONE] 正常收尾');
});

test('transform: 差异全由 profile 决定，warnings 可发现假设不成立', () => {
  const warnings: string[] = [];
  const b = buildWireBody({ messages: [{ role: 'user', content: 'hi' }],
    tools: specsForNames(['grep']), toolChoice: 'auto', temperature: 0,
    maxOutputTokens: 100, stream: true, reasoningEffort: 'high' }, profile({
      request: { maxTokensField: 'max_completion_tokens', sendStreamOptions: false,
        sendParallelToolCalls: false, temperatureZero: 'omit',
        inject: { reasoningEffort: 'reasoning_effort' },
        extraBody: { thinking: { type: 'enabled' } } } }), warnings);
  assert.equal(b.max_completion_tokens, 100);
  assert.equal(b.temperature, undefined, 'temperature=0 省略');
  assert.equal(b.stream_options, undefined);
  assert.equal(b.reasoning_effort, 'high');
  assert.deepEqual(b.thinking, { type: 'enabled' });
  assert.equal(b.tools[0].function.name, 'grep');
  assert.equal(b.tool_choice, 'auto');
  assert.ok(warnings.some(w => w.includes('temperature=0 omitted')));
  assert.ok(warnings.some(w => w.includes('stream_options dropped')));
});
test('transform: reasoning 与 tool_calls 入向，密文不改写', () => {
  const r = fromWireResponse({ model: 'm', id: 'req-1',
    choices: [{ message: { content: '', reasoning_content: 'ENC:abc',
      tool_calls: [{ index: 0, function: { name: 'grep', arguments: '{"p":"x"}' } }] },
      finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 } }, profile());
  assert.equal(r.reasoning, 'ENC:abc');
  assert.equal(r.toolCalls[0].name, 'grep');
  assert.equal(r.stopReason, 'tool');
  assert.equal(r.usage?.totalTokens, 12);
  assert.equal(extractMetadata({ id: 'req-2' }, profile()).requestId, 'req-2');
});

test('driver: mock 传输全链路 + 标准 function calling + 文本兜底', async () => {
  const t = new MockTransport(async (body, n) => n === 1
    ? { model: 'm', choices: [{ message: { content: '',
        tool_calls: [{ index: 0, function: { name: 'grep', arguments: '{"pattern":"x"}' } }] },
        finish_reason: 'tool_calls' }], usage: { prompt_tokens: 2, completion_tokens: 3 } }
    : { model: 'm', choices: [{ message: { content: '{"name":"grep","input":{"pattern":"y"}}' },
        finish_reason: 'stop' }] });
  process.env.X_KEY = 'k';
  const d = new LLMDriverImpl('x', profile(), t);
  const r1 = await d.chat({ messages: [{ role: 'user', content: 'find x' }],
    tools: specsForNames(['grep']) });
  assert.equal(r1.toolCalls[0].name, 'grep');
  assert.equal(t.calls[0].tools[0].function.name, 'grep', '发出的是标准 tools 声明确实');
  assert.equal(t.calls[0].messages[0].content, 'find x');
  const r2 = await d.chat({ messages: [{ role: 'user', content: 'go' }],
    tools: specsForNames(['grep']) });
  assert.equal(r2.toolCalls[0].name, 'grep', '弱模型文本兜底');
  assert.equal(r2.raw?.degraded, true);
  assert.equal(d.calls.length, 2);
  assert.ok(d.calls[1].degraded);
  delete process.env.X_KEY;
});
test('driver: stream 聚合分片工具 + usage + finish', async () => {
  const t = new MockTransport(async () => [
    { choices: [{ delta: { content: 'hi' } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'grep', arguments: '{"p"' } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ':"x"}' } }] } }] },
    { choices: [{}], usage: { prompt_tokens: 2, completion_tokens: 3 } },
  ]);
  process.env.X_KEY = 'k';
  const d = new LLMDriverImpl('x', profile(), t);
  const seen: string[] = [];
  for await (const e of d.stream({ messages: [{ role: 'user', content: 'x' }] })) seen.push(e.type);
  assert.ok(seen.includes('text-delta')); assert.ok(seen.includes('tool-call'));
  assert.ok(seen.includes('usage')); assert.ok(seen.includes('finish'));
  delete process.env.X_KEY;
});
test('driver: 429 无 Retry-After 立即结束，带 Retry-After 走采样循环', async () => {
  const err = (retryAfterMs?: number): LlmError => ({ kind: 'rate-limit', retryable: true,
    status: 429, retryAfterMs, message: 'x' });
  const t = new MockTransport(async () => { throw err(); });
  (t as any).request = async () => { throw err(); };
  process.env.X_KEY = 'k';
  const d = new LLMDriverImpl('x', profile(), t);
  await assert.rejects(() => d.chat({ messages: [{ role: 'user', content: 'x' }] }),
    (e: any) => e.kind === 'rate-limit');
  delete process.env.X_KEY;
});

test('legacy adapter: 与 loop.ts 端口形状兼容，可跑真实 agent loop', async () => {
  const { openSessionDb, ensureProject, createSession } = await import('../src/session.js');
  const { openIndex } = await import('../src/code_index.js');
  const { DEFAULT_COMPACTION } = await import('../src/compaction.js');
  const { DEFAULT_MEMORIES } = await import('../src/memory_files.js');
  const { INDEX_CONFIG } = await import('../src/code_index.js');
  const d = tmp();
  try {
    fs.writeFileSync(path.join(d, 'a.ts'), 'export const X = 1\n');
    const SCHEMA = path.join(process.cwd(), 'schema.sql');
    const { db, close } = openSessionDb(path.join(d, 's.db'), SCHEMA);
    ensureProject(db, 'p1', d);
    createSession(db, { id: 's1', projectId: 'p1', slug: 's1', directory: d,
      title: 't', version: '2' });
    const idb = openIndex(path.join(d, 'i.db'), SCHEMA);
    process.env.X_KEY = 'k';
    const t = new MockTransport(async () => ({ model: 'm',
      choices: [{ message: { content: 'done' }, finish_reason: 'stop' }] }));
    const impl = new LLMDriverImpl('x', profile(), t);
    const legacy = new LegacyLLMAdapter(impl, []);
    const report = await runLoop({ db, indexDb: idb, sessionId: 's1', cwd: d,
      codexHome: path.join(d, 'home'), task: 'find X', driver: legacy,
      rules: [{ action: '*', resource: '*', effect: 'allow' }],
      compaction: DEFAULT_COMPACTION, index: INDEX_CONFIG, memories: DEFAULT_MEMORIES,
      projectDocMaxBytes: 32768, instructionsConfig: [],
      model: { context: 128000, input: 128000, maxOutputTokens: 16000 },
      sandbox: 'workspace-write', network: false });
    assert.equal(report.finished, true);
    assert.equal(t.calls.length >= 1, true);
    idb.close(); close(); delete process.env.X_KEY;
  } finally { clean(d); }
});

test('config: 双读 TOML/JSONC 层 + debug 标注来源与凭据占位', () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "deepseek"\nmodel = "deepseek-chat"\n' +
      '[model_providers.deepseek]\nname = "DS"\nbase_url = "https://api.deepseek.com"\n' +
      'env_key = "DS_KEY"\nwire_api = "chat"\n');
    fs.writeFileSync(path.join(d, 'opencode.jsonc'),
      '{ // c\n "providers": { "glm": { "npm": "@ai-sdk/openai-compatible",\n' +
      ' "settings": { "baseURL": "https://open.bigmodel.cn/api/paas/v4" },\n' +
      ' "compatibility": ["omit_temperature_zero"], "models": { "glm-4.6": {} } } }, }');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d });
    assert.ok(c.registry.profiles.has('deepseek'));
    assert.ok(c.registry.profiles.has('glm'));
    assert.equal(c.registry.defaultProfile, 'deepseek');
    const ds = c.registry.profiles.get('deepseek')!;
    assert.equal(ds.wire, 'chat'); assert.equal(ds.wireDeclared, true);
    assert.equal(ds.auth.apiKeyEnv, 'DS_KEY');
    assert.equal(c.registry.profiles.get('glm')!.chatUrl,
      'https://open.bigmodel.cn/api/paas/v4/chat/completions');
    const out = llmDebug(c, ds);
    assert.ok(out.includes('effective config layers'));
    assert.ok(out.includes('[catalog]'));
    assert.ok(out.includes('$DS_KEY'));
    assert.ok(!out.includes('sk-'));
    const lg = legacyProfile('legacy-env', { CODEX_LLM_BASE_URL: 'https://x/v1',
      CODEX_LLM_MODEL: 'm', CODEX_LLM_API_KEY: 'k' });
    assert.equal(lg.chatUrl, 'https://x/v1/chat/completions');
    assert.equal(lg.wireDeclared, false);
  } finally { clean(d); }
});
