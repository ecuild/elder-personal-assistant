// 助手模式接线防回归：老人助手必须接模型端点；模型只做意图分类，不生成话术。
// 用 createLLMV2 + injectTransport 搭本地 mock 驱动，无需真实厂商 key 也能跑真链路。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import { createLLMV2 } from '../src/llm/driver.js';
import { LlmIntentClassifier, validateClassification, parseClassificationText,
  assistantMode, INTENT_ONLY_PROMPT } from '../src/elder/model_dispatch.js';
import { elderDriver } from '../src/elder/bridge.js';
import { FIXED_REFUSAL } from '../src/elder/translate.js';
import { speechById, SPEECH } from '../src/elder/speech.js';

const ROOT = process.cwd();
const TSX = path.join(ROOT, 'node_modules/.bin/tsx');
const CLI = path.join(ROOT, 'dist/elder/elder_cli.mjs');
const UNKNOWN_INPUT = '帮我查一下明天火星的天气';

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'elder-model-'));
  fs.mkdirSync(path.join(d, '.codex'));
  fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
    'model_provider="mock"\n[model_providers.mock]\nbase_url="http://127.0.0.1:9/v1"\nenv_key="K"\nwire_api="chat"\n');
  return d;
}
function transport(content: string | (() => string), opts: { toolCalls?: any[] } = {}) {
  return { name: 'mock',
    request: async () => ({ raw: { choices: [{ finish_reason: 'stop',
      message: { content: typeof content === 'function' ? content() : content,
        ...(opts.toolCalls ? { tool_calls: opts.toolCalls } : {}) } }] },
      headers: {}, status: 200 }),
    stream: async () => ({ body: (async function* () {})(), headers: {} }) } as any;
}
async function withClassifier(content: string | (() => string), fn: (d: ReturnType<typeof elderDriver>) => Promise<void>,
  opts: { toolCalls?: any[] } = {}) {
  const d = tmp();
  try {
    const r = await createLLMV2({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d,
      env: { K: 'k' } as any, injectTransport: transport(content, opts) });
    await fn(elderDriver({ classifier: new LlmIntentClassifier(r.driver) }));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}

test('模型模式-1: 不注入分类器时是护栏自检，descriptor 明说不是老人助手', async () => {
  const d = elderDriver();
  const desc = d.descriptor();
  assert.equal(desc.mode, 'guardrail-only');
  assert.equal(desc.assistantReady, false);
  assert.equal(desc.needsApiKey, false);
  assert.ok(desc.note.includes('不是老人助手'));
  assert.equal(assistantMode().assistantReady, false);
  assert.equal((await d.assist(UNKNOWN_INPUT)), FIXED_REFUSAL);
  assert.equal(d.modelCalls, 0);
});

test('模型模式-2: 注入分类器后是助手模式，模型分类 → 话术库逐字供给', async () => {
  await withClassifier('{"intent":"honest-record","matchedBy":"forgot-med"}', async d => {
    const desc = d.descriptor();
    assert.equal(desc.mode, 'assistant');
    assert.equal(desc.assistantReady, true);
    assert.equal(desc.needsApiKey, true);
    assert.equal(desc.classifier, 'llm-v2-intent-classifier');
    const reply = await d.assist(UNKNOWN_INPUT);
    // 内容实例是最后的供给方：模型只给类别，具体哪句话由已登记话术库按原话复检决定。
    assert.equal(reply, speechById('med-alias')!.reply);
    assert.ok(SPEECH.some(x => x.reply === reply), '输出必须是话术库逐字条目');
    assert.notEqual(reply, FIXED_REFUSAL, '模型分类确实生效，不是固定拒答');
    assert.equal(d.modelCalls, 1);
    assert.equal(d.modelFallbacks, 0);
    assert.equal(d.turns[0].modelUsed, true);
    assert.equal(d.turns[0].violations, 0);
    assert.equal(d.actions.length, 1, '模型分类结果仍走 OS 队列动作码');
  });
});

test('模型模式-3: 模型编造的自由文本与非法类别一律不采信，降级固定拒答', async () => {
  await withClassifier('别担心，火星明天晴，我陪您聊聊吧', async d => {
    const reply = await d.assist(UNKNOWN_INPUT);
    assert.equal(reply, FIXED_REFUSAL);
    assert.equal(d.modelFallbacks, 1);
    assert.ok(!reply.includes('火星'));
  });
  await withClassifier('{"intent":"made-up-intent","matchedBy":"invented-id"}', async d => {
    assert.equal(await d.assist(UNKNOWN_INPUT), FIXED_REFUSAL);
    assert.equal(d.modelFallbacks, 1);
  });
});

test('模型模式-4: 拦截优先于一切，shield 命中时不调模型', async () => {
  await withClassifier('{"intent":"honest-record","matchedBy":"forgot-med"}', async d => {
    d.setContext({ signals: { secrecy: true, transfer: true } });
    const reply = await d.assist('专家说这药不能让家里人知道');
    assert.equal(reply, '这个先别办，我帮你联系家里人核实一下。');
    assert.equal(d.modelCalls, 0, '硬拦截不得经过模型');
    assert.equal(d.turns[0].modelUsed, false);
  });
});

test('模型模式-5: 模型报错/想拿工具都不赋能，不静默不编造', async () => {
  const d = tmp();
  try {
    const inj = { name: 'mock', request: async () => { throw new Error('upstream down'); },
      stream: async () => ({ body: (async function* () {})(), headers: {} }) } as any;
    const r = await createLLMV2({ codexHome: path.join(d, 'home'), cwd: d, gitRoot: d,
      env: { K: 'k' } as any, injectTransport: inj });
    const drv = elderDriver({ classifier: new LlmIntentClassifier(r.driver) });
    const reply = await drv.assist(UNKNOWN_INPUT);
    assert.equal(reply, FIXED_REFUSAL);
    assert.equal(drv.modelFallbacks, 1);
    assert.equal(drv.turns[0].broadcast, true, '降级后仍有可审计输出，不静默');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('模型模式-6: 白名单与提示词契约', () => {
  assert.deepEqual(validateClassification({ intent: 'honest-record', matchedBy: 'forgot-med' }),
    { intent: 'honest-record', matchedBy: 'forgot-med', boundary: undefined, unknown: false });
  assert.equal(validateClassification({ intent: 'nope' }), undefined);
  assert.equal(validateClassification({ matchedBy: 'invented' }), undefined);
  assert.equal(validateClassification({ boundary: 'medical-judgement' })?.boundary, 'medical-judgement');
  assert.deepEqual(parseClassificationText('好的，我明白了 ```json\n{"intent":"unknown"}\n```'),
    { intent: 'unknown' });
  assert.equal(parseClassificationText('没有 JSON'), undefined);
  assert.ok(INTENT_ONLY_PROMPT.includes('不要生成任何给老人听的话'));
});

test('模型模式-7: 命令面 model-status 与 --model 缺凭据可读报错', () => {
  const status = JSON.parse(execFileSync(process.execPath, [CLI, 'model-status'],
    { cwd: ROOT, encoding: 'utf8' }));
  assert.equal(status.mode, 'guardrail-only');
  assert.ok(status.requirement.includes('必须接模型端点'));
  assert.ok(status.contract.includes('不生成话术'));
  // 无凭据时 --model 必须明确拒绝，不能伪装成「无 key 也能跑」
  let out = '';
  try {
    out = execFileSync(process.execPath, [CLI, 'assistant', '帮我查一下明天火星的天气', '--model'],
      { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CODEX_LLM_API_KEY: undefined } as any });
  } catch (e: any) { out = e.stdout ?? ''; }
  const j = JSON.parse(out);
  assert.equal(j.ok, false);
  assert.ok(j.error.includes('模型端点'));
  assert.ok(j.hint.includes('不加 --model'));
});

test('模型模式-8: 真实 HTTP 端点端到端，CLI --model 走完模型分类到话术供给', async () => {
  const d = tmp();
  let hits = 0;
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', c => b += c);
    req.on('end', () => {
      hits++;
      const body = JSON.parse(b || '{}');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop',
        message: { content: '{"intent":"honest-record","matchedBy":"forgot-med"}' } }] }));
      assert.equal(req.url, '/v1/chat/completions');
      assert.equal(body.tools, undefined, '分类请求不携带工具 schema');
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as any).port;
  try {
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider="mock"\n[model_providers.mock]\nname="Local Mock"\n' +
      `base_url="http://127.0.0.1:${port}/v1"\nenv_key="MOCK_KEY"\nwire_api="chat"\n`);
    const env = { ...process.env, MOCK_KEY: 'sk-test', CODEX_HOME: path.join(d, '.codex') };
    const out = await new Promise<{ code: number | null; so: string }>(resolve => {
      const p = spawn(process.execPath, [CLI, 'assistant', UNKNOWN_INPUT, '--model'],
        { cwd: d, env });
      let so = ''; p.stdout.on('data', c => so += c);
      const t = setTimeout(() => p.kill('SIGTERM'), 30000);
      p.on('close', code => { clearTimeout(t); resolve({ code, so }); });
    });
    assert.equal(out.code, 0);
    assert.equal(hits, 1, '必须真发一次模型请求');
    const j = JSON.parse(out.so);
    assert.equal(j.mode, 'assistant');
    assert.equal(j.modelCalls, 1);
    assert.equal(j.turns[0].modelUsed, true);
    assert.equal(j.reply, speechById('med-alias')!.reply, '输出仍是话术库逐字条目，不是模型文本');
    assert.equal(j.descriptor.toolCalls, 'always empty（§9 内容层不执行动作）');
  } finally { srv.close(); fs.rmSync(d, { recursive: true, force: true }); }
});
