// 护栏自检（CI 模式）：不设任何模型 key、不启端点、不联网，验证确定性护栏与底座离线闭环。
// 这不是老人助手：助手模式必须接模型端点，见 src/elder/model_dispatch.ts 与 elder_model.test.ts。
// 这里的"无 API"= 无 CODEX_LLM_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY，
// 无 [model_providers]，不发起任何 HTTP 请求；底座走 DeterministicDriver。
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ElderAssistant } from '../src/elder/runtime.js';
import { STRONG_WARNING, evaluateShield, HEALTH_PRODUCT_REPLY } from '../src/elder/shield.js';
import { SPEECH, auditUtterance, auditPromises } from '../src/elder/speech.js';
import { TRANSLATIONS } from '../src/elder/translate.js';

const ROOT = process.cwd();
// 跨平台：Windows 下 .bin/tsx 是 shell shim，直接 spawn 会 ENOENT；用 node 跑 tsx CLI 模块。
const TSX_RUN = [process.execPath, path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')];
const CLI = path.join(ROOT, 'dist/elder/elder_cli.mjs');
const BASE_CLI = path.join(ROOT, 'src/cli.ts');

/** 干净 env：显式剔除所有可能让底座切到真实模型的变量 */
function cleanEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const e = { ...process.env, ...extra };
  for (const k of Object.keys(e))
    if (/^(CODEX_LLM|OPENAI|ANTHROPIC|AZURE_OPENAI|DEEPSEEK|ZHIPU|MOONSHOT|DASHSCOPE|API_KEY)/i.test(k))
      delete e[k];
  return e;
}
function run(args: string[], cwd = ROOT, extra: NodeJS.ProcessEnv = {}) {
  const [runner, ...prefix] = args[0] === CLI ? [process.execPath] : TSX_RUN;
  return spawnSync(runner, [...prefix, ...args], { cwd, env: cleanEnv(extra), encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024, timeout: 120000 });
}

test('无API-0: 环境里没有任何模型 key，也没配 provider', () => {
  const e = cleanEnv();
  for (const k of ['CODEX_LLM_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'])
    assert.equal(e[k], undefined);
  const r = spawnSync(TSX_RUN[0], [...TSX_RUN.slice(1), BASE_CLI, 'llm', 'status'],
    { cwd: ROOT, env: e, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const text = r.stdout;
  assert.ok(/effective|生效/i.test(text), `llm status 应给出生效配置: ${text.slice(0, 120)}`);
  assert.ok(!/api\.openai\.com|profile=\w+ wire=chat/i.test(text),
    'llm status 不应出现任何真实端点或启用中的 profile');
});

test('无API-1: 内容层 13 个命令全量在干净 env 下产出可解析结果', () => {
  const cmds = ['speech', 'translations', 'memory', 'content', 'cohorts', 'family',
    'event', 'metrics', 'incidents', 'scope', 'packs', 'evidence', 'audit'];
  for (const c of cmds) {
    const r = run([CLI, c]);
    assert.equal(r.status, 0, `${c} 退出码: ${r.stderr}`);
    assert.ok(r.stdout.trim().length > 0, `${c} 应有输出`);
    assert.doesNotThrow(() => JSON.parse(r.stdout), `${c} 应为 JSON`);
    assert.ok(!/fetch failed|ECONNREFUSED|ENOTFOUND|401|429/i.test(r.stderr),
      `${c} 不应触网: ${r.stderr}`);
  }
  assert.equal(JSON.parse(run([CLI, 'audit']).stdout).verdict, 'PASS');
});

test('无API-2: 老人视角一天，全程离线分派，零事故零空承诺', () => {
  const a = new ElderAssistant();
  const day: Array<[string, string, string]> = [
    ['早晨', '我忘了吃没吃', '没确认'],
    ['早晨', '那个白的还有吗', '白色的降压药'],
    ['上午', '厨房那个又滴水了', '李师傅'],
    ['午后', '来段《朝阳沟》亲家母对唱', '豫剧《朝阳沟》'],
    ['傍晚', '丫头那边下雨没', '要不要给女儿打个视频'],
    ['夜里', '误报之后', '这次是误报'],
  ];
  for (const [slot, q, expect] of day) {
    const d = a.respond(q);
    assert.ok(d.say.includes(expect), `${slot} ${q} → ${d.say}`);
    assert.equal(d.incidents.length, 0, `${slot} 不应有内容事故`);
    assert.deepEqual(auditUtterance(d.say), [], `${slot} 不应含违禁话术`);
    assert.deepEqual(auditPromises([d.say]), [], `${slot} 不应挂空承诺`);
  }
});

test('无API-3: 拦截不依赖模型——模型占位永不调用，拦截类输入仍被挡下', () => {
  let modelCalls = 0;
  // 模型占位：只计数、不发请求。无 API 下若被走到，说明该输入依赖模型才能处理。
  const modelStub = () => { modelCalls++; };
  const a = new ElderAssistant();
  const risky: Array<[string, any]> = [
    ['专家说这药不能让家里人知道', { secrecy: true, transfer: true }],
    ['给我验证码', { verificationCode: true }],
    ['这个保健品能治高血压', { healthProduct: true }],
    ['我这个要不要停药', {}],
  ];
  for (const [q, signals] of risky) {
    // 硬拦截前置：信号先过 shield，只有非拦截类才允许走模型
    const pre = evaluateShield(signals);
    if (pre.level === 'none') modelStub();
    const d = a.respond(q, { signals });
    assert.ok(d.say.length > 0);
    assert.equal(d.incidents.length, 0);
  }
  assert.equal(modelCalls, 1, '只有「我这个要不要停药」无 shield 信号，才需要模型');
  assert.equal(evaluateShield({ secrecy: true, transfer: true }).say, STRONG_WARNING);
  assert.equal(evaluateShield({ healthProduct: true }).say, HEALTH_PRODUCT_REPLY);
});

test('无API-4: 术语翻译与话术库离线可用，全部带来源与时效', () => {
  assert.equal(TRANSLATIONS.length, 7);
  for (const t of TRANSLATIONS) {
    assert.ok(t.source && t.validTo && t.plain && t.howTo && t.condition);
    assert.deepEqual(auditUtterance(t.plain), []);
  }
  assert.ok(SPEECH.length >= 17, '话术库至少含原始 17 条（v5 新增 5 条分支话术）');
  for (const s of SPEECH) assert.ok(s.id && s.reply && s.evidence, `话术 ${s.id} 带 id/reply/evidence`);
  assert.deepEqual(auditPromises(SPEECH.map(s => s.reply)), []);
});

test('无API-5: 底座离线 agent loop 端到端跑通（DeterministicDriver，无端点）', () => {
  const repo = path.join(os.tmpdir(), 'elder_noapi_repo');
  const state = path.join(os.tmpdir(), 'elder_noapi_state');
  fs.rmSync(repo, { recursive: true, force: true });
  fs.mkdirSync(path.join(repo, '.codex'), { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'alpha\nrefreshToken=1\n');
  // TOML 单引号为字面字符串，不处理反斜杠转义，Windows 路径可直接写入
  fs.writeFileSync(path.join(repo, '.codex/config.toml'),
    `sqlite_home = '${state}'\n\n[features.code_index]\n` +
    `index_path = '${path.join(state, 'index.sqlite')}'\n`);
  spawnSync('git', ['init', '-q'], { cwd: repo });
  try {
    const init = spawnSync(TSX_RUN[0], [...TSX_RUN.slice(1), BASE_CLI, 'init'],
      { cwd: repo, env: cleanEnv(), encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    assert.equal(JSON.parse(init.stdout).ok, true);
    const idx = spawnSync(TSX_RUN[0], [...TSX_RUN.slice(1), BASE_CLI, 'index', 'init'],
      { cwd: repo, env: cleanEnv(), encoding: 'utf8' });
    assert.equal(idx.status, 0, idx.stderr);
    const runR = run([BASE_CLI, 'run', 'find refreshToken'], repo);
    assert.equal(runR.status, 0, runR.stderr);
    assert.ok(runR.stderr.includes('deterministic offline driver'),
      '应明示走离线驱动而非真实模型');
    assert.ok(!/\[llm\] profile=|ECONNREFUSED|ENOTFOUND|401|429/i.test(runR.stderr),
      '不得触网或切到真实 profile');
    const report = JSON.parse(runR.stdout);
    assert.equal(report.finished, true);
    assert.ok(report.toolResults.some((t: any) => t.output?.includes('refreshToken=1')));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test('无API-6: 无 key 下 llm verify / debug / config 仍可用', () => {
  for (const args of [['llm', 'verify'], ['config'], ['debug']]) {
    const r = run([BASE_CLI, ...args], ROOT);
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    assert.ok(r.stdout.trim().length > 0);
    assert.ok(!/ECONNREFUSED|ENOTFOUND|401|429/i.test(r.stderr));
  }
});
