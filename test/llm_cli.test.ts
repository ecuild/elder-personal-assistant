import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openSessionDb } from '../src/session.js';

const ROOT = process.cwd();
const CLI = path.join(ROOT, 'src/cli.ts');
const TSX_RUN = [process.execPath, path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')];
const SCHEMA = path.join(ROOT, 'schema.sql');

function run(cwd: string, ...args: string[]): string {
  return execFileSync(TSX_RUN[0], [...TSX_RUN.slice(1), CLI, ...args], { cwd, encoding: 'utf8',
    env: { ...process.env, MOCK_API_KEY: 'sk-not-a-real-key' },
    timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
}
function cliJson(cwd: string, ...args: string[]): any { return JSON.parse(run(cwd, ...args)); }

// 全量并发下多个 CLI 子进程抢启动可能让事件循环空转；文件级并发已降到 4，
// 另给每个子进程显式 timeout，避免挂起时把整个文件拖成 cancelled。不改产品行为。
test('CLI: llm profiles / status / verify / calls 命令面', { timeout: 180000 }, () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-cli-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: d });
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "mock"\nmodel = "mock-chat"\n' +
      '[model_providers.mock]\nname = "Local Mock"\n' +
      'base_url = "http://127.0.0.1:9/v1"\nenv_key = "MOCK_API_KEY"\nwire_api = "chat"\n');
    fs.writeFileSync(path.join(d, 'opencode.jsonc'),
      '{ // custom\n "providers": { "alt": { "npm": "@ai-sdk/openai-compatible",\n' +
      ' "env": ["MOCK_API_KEY"], "settings": { "baseURL": "http://127.0.0.1:9/v1" },\n' +
      ' "compatibility": ["omit_temperature_zero"], "models": { "alt-chat": {} } } }, }');

    const profiles = cliJson(d, 'llm', 'profiles');
    assert.ok(Array.isArray(profiles));
    assert.deepEqual(profiles.map((p: any) => p.id).sort(), ['alt', 'mock']);
    assert.equal(profiles.find((p: any) => p.id === 'mock').wire, 'chat');
    assert.equal(profiles.find((p: any) => p.id === 'mock').chatUrl,
      'http://127.0.0.1:9/v1/chat/completions');
    assert.equal(profiles.find((p: any) => p.id === 'alt').wire, 'chat', 'npm 包名当 wire 声明');
    assert.ok(profiles.find((p: any) => p.id === 'alt').quirks.includes('omit_temperature_zero'));

    const status = run(d, 'llm', 'status');
    assert.ok(status.includes('effective config layers'));
    assert.ok(status.includes('active profile: mock'));
    assert.ok(status.includes('fallback assumptions: IN USE'));
    assert.ok(status.includes('$MOCK_API_KEY'));
    assert.ok(!status.includes('sk-not-a-real-key'), 'debug 不泄露 key 明文');

    const verify = cliJson(d, 'llm', 'verify');
    assert.equal(verify.ok, true);
    assert.deepEqual(verify.errors, []);
    assert.equal(verify.profiles, 2);
    assert.deepEqual(verify.credentialErrors, []);
    assert.ok(verify.note.includes('informational'), 'verify 的凭据错误明确标为信息性');

    // 第二轮 bug：help 要列 llm；未知子命令清单要含 calls
    const help = run(d, 'help');
    assert.ok(help.includes('llm status|profiles|verify|calls'));
    let unknown: any;
    try { unknown = cliJson(d, 'llm', 'frobnicate'); }
    catch (e: any) { unknown = JSON.parse(e.stdout); }   // 未知子命令 exitCode=1，但 stdout 仍有结构化错误
    assert.ok(unknown.error.includes('calls'));

    cliJson(d, 'init');
    const calls = cliJson(d, 'llm', 'calls');
    assert.equal(calls.count, 0, '未发生模型调用时表为空');

    // 落库形状直接可查，且不含凭据字段
    const { db, close } = openSessionDb(path.join(d, '.codex', 'session.db'), SCHEMA);
    const cols = (db.prepare('PRAGMA table_info(llm_call)').all() as any[]).map(c => c.name);
    assert.ok(cols.includes('profile')); assert.ok(cols.includes('degraded'));
    assert.ok(cols.includes('input_tokens')); assert.ok(cols.includes('warnings'));
    assert.ok(!cols.some(c => /key|token_value|secret|credential/i.test(c)));
    db.prepare(`INSERT INTO llm_call (profile,model,latency_ms,input_tokens,output_tokens,
      stop_reason,degraded,warnings,transport,time_created)
      VALUES ('mock','mock-chat',12,10,5,'stop',0,'[]','undici-fetch',?)`).run(Date.now());
    close();
    const after = cliJson(d, 'llm', 'calls');
    assert.equal(after.count, 1);
    assert.equal(after.calls[0].profile, 'mock');
    assert.equal(after.calls[0].degraded, 0);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
