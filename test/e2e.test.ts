import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openSessionDb, ensureProject, createSession, loadHistory, appendMessage } from '../src/session.js';
import { openIndex } from '../src/code_index.js';
import { runLoop, DeterministicDriver } from '../src/loop.js';
import { runTool, loadIgnore } from '../src/tools.js';
import { writeCompaction } from '../src/session.js';
import { runMemoriesWorker } from '../src/memories_worker.js';

const PKG = path.resolve('.');
const CLI = path.join(PKG, 'src', 'cli.ts');
// 跨平台：Windows 下 .bin/tsx 是 shell shim，spawn/execFile 无法直接执行；
// 用 node 直接跑 tsx 的 CLI 模块，避免依赖 shim 与 shell。
const TSX_RUN = [process.execPath, path.join(PKG, 'node_modules', 'tsx', 'dist', 'cli.mjs')];
const SCHEMA = path.join(PKG, 'schema.sql');

function cli(repo: string, ...args: string[]): any {
  const out = execFileSync(TSX_RUN[0], [...TSX_RUN.slice(1), CLI, ...args], {
    cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, CODEX_HOME: path.join(repo, '.codex-home') },
  });
  try { return JSON.parse(out); } catch { return out; }
}

function makeRepo(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-native-e2e-'));
  execFileSync('git', ['init', '-q'], { cwd: d });
  fs.mkdirSync(path.join(d, 'src'), { recursive: true });
  fs.writeFileSync(path.join(d, 'AGENTS.md'), '# E2E_INSTRUCTION_MARKER\nAlways run pnpm test.\n');
  fs.writeFileSync(path.join(d, '.gitignore'), '*.log\nnode_modules/\n');
  fs.writeFileSync(path.join(d, 'src', 'auth.ts'), `export function refreshToken(u: string) { return sign(u) }\nexport class Session { id = 1 }\n`);
  fs.writeFileSync(path.join(d, 'src', 'pay.ts'), `export function computeFinalCost(items: number[]) { return items.length }\n`);
  fs.writeFileSync(path.join(d, 'opencode.json'), JSON.stringify({
    $schema: 'https://opencode.ai/config.json',
    compaction: { auto: true, keep: { tokens: 15000 }, buffer: '15%' },
    permissions: [
      { action: 'shell', resource: '*', effect: 'ask' },
      { action: 'shell', resource: 'git push *', effect: 'deny' },
      { action: 'read', resource: '*', effect: 'allow' },
      { action: 'grep', resource: '*', effect: 'allow' },
      { action: 'glob', resource: '*', effect: 'allow' },
    ],
  }, null, 2));
  fs.mkdirSync(path.join(d, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
    `project_doc_max_bytes = 32768\nsandbox_mode = "workspace-write"\napproval_policy = "on-request"\n\n[features.code_index]\nenabled = true\nembedding = false\ntoken_budget = 1200\nmax_results = 8\nindex_path = ".codex/index.sqlite"\n`);
  return d;
}

test('端到端：真实 git 仓库跑通 init → index → config/debug → run → resume/fork → memories', () => {
  const repo = makeRepo();
  try {
    // 1. init
    const init = cli(repo, 'init');
    assert.equal(init.ok, true);
    assert.ok(fs.existsSync(path.join(repo, '.codex', 'session.db')));
    assert.ok(fs.existsSync(path.join(repo, '.codex', 'index.sqlite')));
    assert.ok(init.configLayers.includes('builtin-defaults'));

    // 2. index init：真实 tree-sitter 分块
    const ix = cli(repo, 'index', 'init');
    assert.equal(ix.ok, true); assert.ok(ix.chunks > 0); assert.equal(ix.embedding, false);
    const status = cli(repo, 'index', 'status');
    assert.ok(status.chunks > 0);
    // 3. index search：FTS5 + trigram + 精确符号 RRF
    const s = cli(repo, 'index', 'search', 'refreshToken');
    assert.equal(s.route, 'hybrid_rrf');
    assert.ok(s.hits.some((h: any) => h.id.includes('auth.ts')));

    // 4. config：多层合并，项目 .codex/config.toml 生效
    const cfg = cli(repo, 'config');
    assert.ok(cfg.sources.some((x: string) =>
      x.replace(/\\/g, '/').includes('.codex/config.toml')), '项目配置层应生效（兼容 Windows 反斜杠）');
    assert.equal(cfg.config.code_index.embedding, false);
    assert.equal(cfg.config.code_index.token_budget, 1200);
    assert.equal(cfg.config.permissions.length, 9, '官方层序：4 条基础规则 + 5 条项目规则追加');
    assert.equal(cfg.config.permissions[0].action, '*', '基础规则在低优先级层');
    // 5. debug：打印生效指令来源
    const dbg = cli(repo, 'debug');
    assert.ok(!dbg.includes('E2E_INSTRUCTION_MARKER'), '调试面只报来源，不泄露内容');
    assert.ok(dbg.includes('AGENTS.md'));
    assert.ok(dbg.includes('active instruction sources'));
    assert.ok(dbg.includes('builtin-defaults'));

    // 6. run：指令链注入 + agentic search 工具执行 + 每步落盘 + 有界步数
    const run = cli(repo, 'run', 'find refreshToken');
    assert.equal(run.finished, true);
    assert.ok(run.steps >= 1);
    assert.ok(run.instructionSources.some((x: string) => x.endsWith('AGENTS.md')));
    assert.ok(run.toolResults.length > 0);
    assert.ok(run.toolResults.every((r: any) => r.ok), '授权工具全部执行成功');

    // 7. resume / fork
    const rs = cli(repo, 'resume');
    assert.ok(rs.messages.length >= 2);
    const fk = cli(repo, 'fork', '--to', 's-fork');
    assert.equal(fk.forked, 's-fork');

    // 8. memories：空闲线程后台生成
    const mem = cli(repo, 'memories');
    assert.equal(mem.scanned, 1); assert.equal(mem.generated, 1);
    assert.ok(fs.existsSync(path.join(repo, '.codex-home', 'memories_v2'))
      || fs.existsSync(path.join(repo, '.codex-home', 'memories')));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('权限与沙盒：git push 被 deny、workspace-write 网络禁用、read-only 拒写', () => {
  const repo = makeRepo();
  try {
    const rules = [
      { action: 'shell', resource: '*', effect: 'ask' as const },
      { action: 'shell', resource: 'git push *', effect: 'deny' as const },
      { action: 'read', resource: '*', effect: 'allow' as const },
    ];
    const ctx = { cwd: repo, rules, ignoreMatcher: loadIgnore(repo),
      sandbox: 'workspace-write' as const, network: false };
    const push = runTool(ctx, 'shell', { command: 'git push origin main' });
    assert.equal(push.ok, false); assert.equal(push.provenance.denied, true);
    assert.ok(push.output.includes('deny'));
    const curl = runTool(ctx, 'shell', { command: 'curl https://example.com' });
    assert.equal(curl.provenance.denied, true);
    const r = runTool(ctx, 'read', { path: 'src/auth.ts' });
    assert.equal(r.ok, true); assert.ok(r.output.includes('refreshToken'));
    assert.ok(r.provenance.diskStateHash);
    const ro = runTool({ ...ctx, sandbox: 'read-only' }, 'write', { path: 'x.txt', content: 'x' });
    assert.equal(ro.provenance.denied, true);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('压缩端到端：小窗口强制触发、写入 compaction 边界、库行不减', async () => {
  const repo = makeRepo();
  try {
    cli(repo, 'init');
    cli(repo, 'index', 'init');
    const { db, close } = openSessionDb(path.join(repo, '.codex', 'session.db'), SCHEMA);
    const idb = openIndex(path.join(repo, '.codex', 'index.sqlite'), SCHEMA);
    ensureProject(db, 'p1', repo);
    createSession(db, { id: 'sc', projectId: 'p1', slug: 'sc', directory: repo,
      title: 'compact', version: '2' });
    // 先放一段历史，让发送集合估算超小窗口
    appendLong(db, 'sc', 'm-sc-u0', 'user', 'x'.repeat(4000));
    const before = (db.prepare('SELECT count(*) AS n FROM message WHERE session_id=?').get('sc') as any).n;

    const report = await runLoop({ db, indexDb: idb, sessionId: 'sc', cwd: repo,
      codexHome: path.join(repo, '.codex-home'), gitRoot: repo,
      task: 'find refreshToken', driver: new DeterministicDriver(),
      rules: [{ action: 'grep', resource: '*', effect: 'allow' },
              { action: 'glob', resource: '*', effect: 'allow' }],
      compaction: { auto: true, background: true, keep: { tokens: 15000 }, buffer: '15%' },
      index: { enabled: true, token_budget: 1200, max_results: 8,
               index_path: '.codex/index.sqlite', embedding: false, debug: false },
      memories: { generate_memories: false, use_memories: false,
        disable_on_external_context: false, min_rate_limit_remaining_percent: 20,
        version: 'v2', dual_write: false },
      projectDocMaxBytes: 32768, instructionsConfig: [],
      model: { context: 1000, input: 1000, maxOutputTokens: 100 },  // 强制触发
      sandbox: 'workspace-write', network: false, maxSteps: 4 });
    assert.ok(report.compacted >= 1, 'usable 公式触发压缩');
    const after = (db.prepare('SELECT count(*) AS n FROM message WHERE session_id=?').get('sc') as any).n;
    assert.ok(after > before, '压缩只新增边界，不删库行');
    const hist = loadHistory(db, 'sc');
    assert.ok(hist.length >= 1);
    idb.close(); close();
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('记忆 worker：额度不足跳过、外部上下文线程排除、目录版本双写', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-mem-e2e-'));
  try {
    const cfg = { generate_memories: true, use_memories: true,
      disable_on_external_context: true, min_rate_limit_remaining_percent: 20,
      version: 'v2' as const, dual_write: true };
    const r = runMemoriesWorker({ home: d, cfg, threads: [
      { sessionId: 'a', transcript: '', idleMs: 1000, rateLimitRemainingPercent: 100, usedExternalContext: false },
      { sessionId: 'b', transcript: '', idleMs: 120000, rateLimitRemainingPercent: 5, usedExternalContext: false },
      { sessionId: 'c', transcript: '', idleMs: 120000, rateLimitRemainingPercent: 100, usedExternalContext: true },
      { sessionId: 'd', transcript: '', idleMs: 120000, rateLimitRemainingPercent: 100, usedExternalContext: false,
        suggested: [{ name: 'feedback_test', type: 'feedback' as const, body: '确认过：就这样做，不要跳过 pnpm test；key sk-abcdefghijklmnop' }] },
    ] });
    assert.equal(r.scanned, 4); assert.equal(r.generated, 1);
    assert.equal(r.skipped.length, 3);
    assert.ok(fs.existsSync(path.join(d, 'memories', 'feedback_test.md')));
    assert.ok(fs.existsSync(path.join(d, 'memories_v2', 'feedback_test.md')));
    assert.ok(fs.readFileSync(path.join(d, 'memories', 'feedback_test.md'), 'utf8').includes('[REDACTED]'));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

function appendLong(db: any, sid: string, id: string, role: string, text: string) {
  appendMessage(db, { id, sessionId: sid, data: { role, time: { created: Date.now() } },
    parts: [{ id: `${id}-p`, data: { type: 'text', text } }] });
}
