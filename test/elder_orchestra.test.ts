// 二模型编排防回归：本地小模型 + 云端大模型级联，不引新依赖、不改业务层、不放宽白名单。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import { createTwoTier, resolveOrchestraIds, TwoTierClassifier } from '../src/elder/orchestra.js';
import { elderDriver } from '../src/elder/bridge.js';
import { LlmIntentClassifier, validateClassification } from '../src/elder/model_dispatch.js';
import { speechById, SPEECH } from '../src/elder/speech.js';
import { FIXED_REFUSAL } from '../src/elder/translate.js';

const ROOT = process.cwd();
const CLI = path.join(ROOT, 'dist/elder/elder_cli.mjs');
const UNKNOWN_INPUT = '帮我查一下明天火星的天气';

function tmp(cfg: string) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'elder-orch-'));
  fs.mkdirSync(path.join(d, '.codex'));
  fs.writeFileSync(path.join(d, '.codex', 'config.toml'), cfg);
  return d;
}
/** 两个 API：本地 1.7B 与云端大模型各自带独立 key（2 API 架构的默认口径） */
const CONFIG = (port = 9) =>
  `model_provider="cloud-large"\n[orchestra]\nlocal="local-17b"\ncloud="cloud-large"\n` +
  `[model_providers.local-17b]\nname="Local 1.7B"\nbase_url="http://127.0.0.1:${port}/v1"\n` +
  `env_key="LOCAL_KEY"\nwire_api="chat"\n` +
  `[model_providers.cloud-large]\nname="Cloud Large"\nbase_url="http://127.0.0.1:${port}/v1"\n` +
  `env_key="CLOUD_KEY"\nwire_api="chat"\n`;
const ORCH_ENV = { LOCAL_KEY: 'sk-local', CLOUD_KEY: 'sk-cloud' };

function transportByProfile(map: Record<string, string | (() => string)>) {
  return { name: 'mock',
    request: async (p: any) => {
      const v = map[p.id];
      if (v === undefined) throw new Error(`unexpected profile ${p.id}`);
      return { raw: { choices: [{ finish_reason: 'stop',
        message: { content: typeof v === 'function' ? v() : v } }] }, headers: {}, status: 200 };
    },
    stream: async () => ({ body: (async function* () {})(), headers: {} }) } as any;
}
async function build(d: string, map: Record<string, string | (() => string)>) {
  return createTwoTier({ codexHome: path.join(d, '.codex'), cwd: d, gitRoot: d,
    env: { ...ORCH_ENV } as any,
    injectTransport: transportByProfile(map) });
}

test('编排-1: [orchestra] 段解析，缺一 / 相同 / 不存在 profile 都明确报错', () => {
  const d = tmp(CONFIG());
  try {
    const ids = resolveOrchestraIds({ codexHome: path.join(d, '.codex'), cwd: d,
      env: { ...ORCH_ENV } as any });
    assert.deepEqual(ids, { local: 'local-17b', cloud: 'cloud-large' });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  for (const bad of [
    'model_provider="x"\n[orchestra]\nlocal="a"\n',
    '[orchestra]\nlocal="same"\ncloud="same"\n',
    '[orchestra]\nlocal="ghost"\ncloud="ghost2"\n',
  ]) {
    const x = tmp(bad);
    try {
      assert.throws(() => resolveOrchestraIds({ codexHome: path.join(x, '.codex'), cwd: x }),
        /orchestra/);
    } finally { fs.rmSync(x, { recursive: true, force: true }); }
  }
  // env 兜底
  const e = tmp('[model_providers.a]\nbase_url="http://127.0.0.1:9/v1"\n' +
    '[model_providers.b]\nbase_url="http://127.0.0.1:9/v1"\n');
  try {
    const ids = resolveOrchestraIds({ codexHome: path.join(e, '.codex'), cwd: e,
      env: { CODEX_LLM_LOCAL_PROFILE: 'a', CODEX_LLM_CLOUD_PROFILE: 'b' } as any });
    assert.deepEqual(ids, { local: 'a', cloud: 'b' });
  } finally { fs.rmSync(e, { recursive: true, force: true }); }
});

test('编排-2: 本地小模型接住 → 不调云端，输出仍是话术库逐字条目', async () => {
  const d = tmp(CONFIG());
  try {
    const c = await build(d, { 'local-17b': '{"intent":"honest-record","matchedBy":"forgot-med"}',
      'cloud-large': () => { throw new Error('cloud must not be called'); } });
    const drv = elderDriver({ classifier: c });
    const reply = await drv.assist(UNKNOWN_INPUT);
    assert.equal(reply, speechById('med-alias')!.reply);
    assert.ok(SPEECH.some(x => x.reply === reply));
    assert.equal(c.localCalls, 1);
    assert.equal(c.cloudCalls, 0);
    assert.equal(c.escalations, 0);
    assert.equal(c.routes[0].tier, 'local');
    assert.equal(drv.descriptor().orchestra?.strategy, 'cascade');
    assert.equal(drv.descriptor().toolCalls, 'always empty（§9 内容层不执行动作）');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('编排-3: 本地 unknown / 非法 / 失败 → 升云端一次，cloud 类别生效', async () => {
  for (const local of ['{}', '{"intent":"unknown"}', '别担心，火星明天晴']) {
    const d = tmp(CONFIG());
    try {
      const c = await build(d, { 'local-17b': local,
        'cloud-large': '{"intent":"honest-record","matchedBy":"forgot-med"}' });
      const drv = elderDriver({ classifier: c });
      const reply = await drv.assist(UNKNOWN_INPUT);
      assert.equal(reply, speechById('med-alias')!.reply);
      assert.equal(c.localCalls, 1);
      assert.equal(c.cloudCalls, 1);
      assert.equal(c.escalations, 1);
      assert.equal(c.routes[0].tier, 'cloud');
      assert.equal(c.routes[0].escalated, true);
      assert.equal(drv.modelFallbacks, 0);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
});

test('编排-4: 两侧都不接住 → 固定拒答，不静默、不编造', async () => {
  const d = tmp(CONFIG());
  try {
    const c = await build(d, { 'local-17b': '{}', 'cloud-large': '我陪您聊聊吧' });
    const drv = elderDriver({ classifier: c });
    const reply = await drv.assist(UNKNOWN_INPUT);
    assert.equal(reply, FIXED_REFUSAL);
    assert.equal(drv.modelFallbacks, 1);
    assert.equal(drv.turns[0].broadcast, true);
    assert.equal(c.routes[0].tier, 'none');
    assert.ok(!reply.includes('火星'));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('编排-5: 硬拦截仍在模型之前，shield 命中零模型调用', async () => {
  const d = tmp(CONFIG());
  try {
    const c = await build(d, { 'local-17b': '{"intent":"honest-record"}',
      'cloud-large': '{"intent":"honest-record"}' });
    const drv = elderDriver({ classifier: c });
    drv.setContext({ signals: { secrecy: true, transfer: true } });
    const reply = await drv.assist('专家说这药不能让家里人知道');
    assert.equal(reply, '这个先别办，我帮你联系家里人核实一下。');
    assert.equal(drv.modelCalls, 0);
    assert.equal(c.localCalls, 0, '编排器不得绕过拦截');
    assert.equal(c.cloudCalls, 0);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('编排-6: 两个 API 各自独立 key；no_credential 只是可选显式声明', async () => {
  const d = tmp(CONFIG());
  try {
    const { loadLlmConfig } = await import('../src/llm/config.js');
    const cfg = loadLlmConfig({ codexHome: path.join(d, '.codex'), cwd: d, env: ORCH_ENV as any });
    const { resolveCredential, } = await import('../src/llm/profiles.js');
    assert.equal(cfg.registry.profiles.get('local-17b')?.auth.apiKeyEnv, 'LOCAL_KEY');
    assert.equal(cfg.registry.profiles.get('cloud-large')?.auth.apiKeyEnv, 'CLOUD_KEY');
    assert.equal(cfg.registry.profiles.get('local-17b')?.auth.noCredential, false);
    assert.equal(resolveCredential(cfg.registry.profiles.get('local-17b')!, ORCH_ENV as any).key, 'sk-local');
    assert.equal(resolveCredential(cfg.registry.profiles.get('cloud-large')!, ORCH_ENV as any).key, 'sk-cloud');
    // 少任一 key → 对应 profile 选中时明确报错，不静默走另一端点
    const { validateCredentials } = await import('../src/llm/registry.js');
    const missing = validateCredentials(cfg.registry, { CLOUD_KEY: 'sk-cloud' } as any);
    assert.ok(missing.some(e => e.startsWith('local-17b:')));
    assert.ok(!missing.some(e => e.startsWith('cloud-large:')));
    // 可选：显式声明匿名端点才不发 Authorization
    const anon = tmp(CONFIG().replace('env_key="LOCAL_KEY"', 'no_credential=true'));
    try {
      const c2 = loadLlmConfig({ codexHome: path.join(anon, '.codex'), cwd: anon });
      assert.equal(c2.registry.profiles.get('local-17b')?.auth.noCredential, true);
      assert.equal(resolveCredential(c2.registry.profiles.get('local-17b')!).key, '');
    } finally { fs.rmSync(anon, { recursive: true, force: true }); }
    assert.equal(validateClassification({ intent: 'made-up' }), undefined, '白名单未放宽');
    assert.ok(new LlmIntentClassifier({} as any).id.includes('intent'));
    assert.ok(new TwoTierClassifier({} as any, {} as any,
      { local: 'a', cloud: 'b' }).stats().strategy === 'cascade');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('编排-7: model-status 显示编排配置，缺配置时 --orchestra 可读报错', () => {
  const status = JSON.parse(execFileSync(process.execPath, [CLI, 'model-status'],
    { cwd: ROOT, encoding: 'utf8' }));
  assert.equal(status.orchestra.configured, false);
  assert.ok(status.orchestra.reason.includes('orchestra'));
  let out = '';
  try {
    out = execFileSync(process.execPath, [CLI, 'assistant', UNKNOWN_INPUT, '--orchestra'],
      { cwd: ROOT, encoding: 'utf8' });
  } catch (e: any) { out = e.stdout ?? ''; }
  const j = JSON.parse(out);
  assert.equal(j.ok, false);
  assert.ok(j.error.includes('两个可用 profile'));
  assert.ok(j.hint.includes('[orchestra]'));
});

test('编排-8: 真实双 HTTP 端点端到端，两 API 各自 Bearer + 升级云端，话术仍逐字', async () => {
  const d = tmp('');
  let localHits = 0, cloudHits = 0;
  const mk = (tier: 'local' | 'cloud') => http.createServer((req, res) => {
    let b = ''; req.on('data', c => b += c);
    req.on('end', () => {
      if (tier === 'local') { localHits++; assert.equal(req.headers.authorization, 'Bearer sk-local'); }
      else { cloudHits++; assert.equal(req.headers.authorization, 'Bearer sk-cloud'); }
      const content = tier === 'local' ? '{}'
        : '{"intent":"honest-record","matchedBy":"forgot-med"}';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }));
    });
  });
  const a = mk('local'), b = mk('cloud');
  await Promise.all([new Promise<void>(r => a.listen(0, '127.0.0.1', r)),
    new Promise<void>(r => b.listen(0, '127.0.0.1', r))]);
  const pa = (a.address() as any).port, pb = (b.address() as any).port;
  try {
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      CONFIG(0).replace('http://127.0.0.1:0/v1"\nenv_key="LOCAL_KEY"',
        `http://127.0.0.1:${pa}/v1"\nenv_key="LOCAL_KEY"`)
        .replace('http://127.0.0.1:0/v1"\nenv_key="CLOUD_KEY"',
          `http://127.0.0.1:${pb}/v1"\nenv_key="CLOUD_KEY"`));
    const env = { ...process.env, ...ORCH_ENV, CODEX_HOME: path.join(d, '.codex') };
    const out = await new Promise<{ code: number | null; so: string }>(resolve => {
      const p = spawn(process.execPath, [CLI, 'assistant', UNKNOWN_INPUT, '--orchestra'],
        { cwd: d, env });
      let so = ''; p.stdout.on('data', c => so += c);
      const t = setTimeout(() => p.kill('SIGTERM'), 30000);
      p.on('close', code => { clearTimeout(t); resolve({ code, so }); });
    });
    assert.equal(out.code, 0);
    assert.equal(localHits, 1);
    assert.equal(cloudHits, 1, '本地 unknown 后必须升云端');
    const j = JSON.parse(out.so);
    assert.equal(j.mode, 'assistant');
    assert.equal(j.strategy, 'cascade');
    assert.equal(j.localProfile, 'local-17b');
    assert.equal(j.cloudProfile, 'cloud-large');
    assert.equal(j.reply, speechById('med-alias')!.reply);
    assert.equal(j.orchestra.escalations, 1);
    assert.equal(j.orchestra.routes[0].tier, 'cloud');
    assert.equal(j.descriptor.toolCalls, 'always empty（§9 内容层不执行动作）');
  } finally {
    a.close(); b.close(); fs.rmSync(d, { recursive: true, force: true });
  }
});
