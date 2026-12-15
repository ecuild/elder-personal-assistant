// 第五轮 bug 巡检的防回归用例
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadLlmConfig, llmDebug } from '../src/llm/config.js';
import { selectProfile } from '../src/llm/registry.js';
import { specsForNames, toolSchemaChars, recoverToolCallsFromText } from '../src/llm/codec.js';
import { buildWireBody } from '../src/llm/transform.js';
import { isContextOverflow, classify } from '../src/llm/errors.js';
import { ModelCatalog, capsFromCatalog } from '../src/llm/catalog.js';
import type { ProviderProfile } from '../src/llm/types.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llm-bugs5-'));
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
    retries: { httpLayer: 1, samplingLoop: 2, maxCap: 100 },
    configSource: 'test', ...over } as ProviderProfile;
}

// BUG-25 [高] 标准 tools 声明必须有真实参数 schema
test('BUG-25: tool schema 与 tools.ts 实现逐项对齐', () => {
  const s = specsForNames(['grep', 'read', 'shell', 'edit', 'patch']);
  const byName = Object.fromEntries(s.map(x => [x.name, x]));
  assert.deepEqual((byName.grep.parameters as any).required, ['pattern']);
  assert.ok((byName.grep.parameters as any).properties.pattern);
  assert.ok((byName.grep.parameters as any).properties.path);
  assert.deepEqual((byName.read.parameters as any).required, ['path']);
  assert.deepEqual((byName.shell.parameters as any).required, ['command']);
  assert.deepEqual((byName.edit.parameters as any).required, ['path', 'old', 'new']);
  assert.deepEqual((byName.patch.parameters as any).required, ['changes']);
  assert.ok(toolSchemaChars(['grep', 'read', 'shell']) > 200, '上下文成本有真实分母');
  // 严格化：缺 required 参数的文本兜底也要拒绝
  assert.equal(recoverToolCallsFromText('{"name":"grep","input":{}}', specsForNames(['grep'])), undefined);
  assert.equal(recoverToolCallsFromText('{"name":"grep","input":{"pattern":"x"}}',
    specsForNames(['grep']))?.[0].name, 'grep');
});

// BUG-26 [中] overflow 假阳性：合法文本里的数字 413
test('BUG-26: 合法数字不触发 context-overflow', () => {
  assert.equal(isContextOverflow('result 413 rows processed'), false);
  assert.equal(isContextOverflow('total tokens: 413'), false);
  assert.equal(isContextOverflow({ usage: { total_tokens: 413 } }), false);
  assert.equal(isContextOverflow('Payload Too Large'), true);
  assert.equal(classify({ status: 400, body: '{"error":{"code":"CONTEXT_LENGTH_EXCEEDED"}}' }).kind,
    'context-overflow');
});

// BUG-27 [中] transformRequest 返回非对象要给诊断错误
test('BUG-27: transformRequest 返回 undefined 被拒绝', () => {
  const p = profile({ transformRequest: (() => undefined) as any });
  assert.throws(() => buildWireBody({ messages: [{ role: 'user', content: 'x' }] }, p, []),
    /must return a request-body object/);
});

// BUG-28 [中] 显式 profile 不存在时报错，不静默回落
test('BUG-28: 显式不存在报错且列出可用项', () => {
  const p = profile({ id: 'real' });
  const reg = { profiles: new Map([['real', p]]), defaultProfile: 'real',
    fallbackOf: new Map<string, string[]>() };
  assert.throws(() => selectProfile(reg, { explicit: 'ghost' }),
    /explicit profile "ghost" not found: available \[real\]/);
  assert.equal(selectProfile(reg, { explicit: 'real' }).id, 'real');
  assert.equal(selectProfile(reg, {}).id, 'real');
});

// BUG-29 [中] 内联 OPENCODE_CONFIG_CONTENT 的 model 选择符
test('BUG-29: 内联配置也能定出 default 与 slug', () => {
  const d = tmp();
  try {
    const inline = JSON.stringify({ model: 'glm/glm-4.6#high',
      providers: { glm: { npm: '@ai-sdk/openai-compatible', env: ['K'],
        settings: { baseURL: 'https://x/api/paas/v4' }, models: { 'glm-4.6': {} } } } });
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d,
      env: { OPENCODE_CONFIG_CONTENT: inline, K: 'k' } as any });
    assert.equal(c.registry.defaultProfile, 'glm');
    assert.equal(c.registry.profiles.get('glm')!.model, 'glm-4.6');
    assert.equal(selectProfile(c.registry, {}).id, 'glm');
  } finally { clean(d); }
});

// BUG-30 [低] 静态 debug 不再声称无降级
test('BUG-30: 默认 transport 文案不伪装运行时状态', () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "p"\n[model_providers.p]\nbase_url = "https://x/v1"\nenv_key = "K"\n');
    const c = loadLlmConfig({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d,
      env: { K: 'k' } as any });
    const out = llmDebug(c, c.registry.profiles.get('p'));
    assert.ok(out.includes('not available in static config'));
    assert.ok(!out.includes('sticky fallback: none'));
  } finally { clean(d); }
});

// BUG-31 [低] cli llm status 的上下文成本是真实 tools 声明字符数
test('BUG-31: llm status 打出真实 schema 成本', () => {
  const d = tmp();
  try {
    execFileSync('git', ['init', '-q'], { cwd: d });
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "p"\n[model_providers.p]\nbase_url = "https://x/v1"\nenv_key = "K"\n');
    const CLI = path.join(process.cwd(), 'src/cli.ts');
    const tsxCli = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const out = execFileSync(process.execPath, [tsxCli, CLI, 'llm', 'status'], { cwd: d, encoding: 'utf8',
      env: { ...process.env, K: 'k' } });
    const m = out.match(/tool_schema=(\d+) chars \((\d+) tools\)/);
    assert.ok(m, '应打出工具 schema 计量');
    assert.ok(Number(m![1]) > 1000);
    assert.equal(Number(m![2]), 13);
    assert.ok(out.includes('runtime state'), 'transport 行指向运行时状态');
  } finally { clean(d); }
});
