import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assembleInitialInstruction, INIT_ORDER, NestedDiscovery, buildChain,
  realKey } from '../src/instructions.js';
import { evaluate, type Rule } from '../src/permissions.js';
import { loadConfig, v1PermissionRules } from '../src/config_parse.js';
import { enumerateMCP, mcpDebugLine, verifyRestoreCopy } from '../src/mcp.js';
import { runTool, loadIgnore } from '../src/tools.js';
import { search, INDEX_CONFIG, openIndex, type IndexConfig } from '../src/code_index.js';
import { runLoop, DeterministicDriver } from '../src/loop.js';
import { openSessionDb, ensureProject, createSession } from '../src/session.js';
import { HeldSummary } from '../src/compaction.js';
import { DEFAULT_MEMORIES } from '../src/memory_files.js';

const PKG = path.resolve('.');
const SCHEMA = path.join(PKG, 'schema.sql');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-wire-'));
const clean = (d: string) => fs.rmSync(d, { recursive: true, force: true });

test('六层初始指令按官方顺序组装', () => {
  const s = assembleInitialInstruction({
    agent_or_provider_system_prompt: 'A', code_mode_tool_guidance: 'B',
    mcp_reference_skill_guidance: 'C', agents_md_then_instructions_config: 'D',
    date_and_environment_context: 'E', session_level_instruction_items: 'F',
  });
  assert.equal(s, 'A\n\nB\n\nC\n\nD\n\nE\n\nF');
  assert.deepEqual([...INIT_ORDER], [
    'agent_or_provider_system_prompt', 'code_mode_tool_guidance',
    'mcp_reference_skill_guidance', 'agents_md_then_instructions_config',
    'date_and_environment_context', 'session_level_instruction_items']);
});

test('惰性嵌套发现：nearest-first 去重、compaction 后可重新加载', () => {
  const d = tmp();
  try {
    const a = path.join(d, 'packages', 'web'); fs.mkdirSync(a, { recursive: true });
    fs.writeFileSync(path.join(d, 'AGENTS.md'), 'ROOT');
    fs.writeFileSync(path.join(a, 'AGENTS.md'), 'LEAF');
    const n = new NestedDiscovery(d);
    const first = n.discover(path.join(a, 'file.ts'));
    assert.equal(first.length, 2);
    assert.ok(first[0].content === 'LEAF', 'nearest-first');
    assert.equal(n.discover(path.join(a, 'file.ts')).length, 0, 'nearest-first 去重');
    n.markRemovedByCompactionOrRevert([path.join(d, 'AGENTS.md')]);
    const again = n.discover(path.join(d, 'packages', 'web', 'x.ts'));
    assert.ok(again.some(x => x.path === path.join(d, 'AGENTS.md')), '移除后可重载');
    assert.equal(again.length, 1);
  } finally { clean(d); }
});

test('symlink 去重与环境变量开关', (t) => {
  const d = tmp();
  try {
    const home = path.join(d, 'home'); fs.mkdirSync(home);
    fs.writeFileSync(path.join(d, 'AGENTS.md'), 'X');
    try {
      fs.symlinkSync(path.join(d, 'AGENTS.md'), path.join(d, 'AGENTS.override.md'));
    } catch (err) {
      // Windows 创建 symlink 需管理员/开发者模式；无权限时跳过 symlink 专项断言
      if ((err as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('当前平台无 symlink 创建权限（Windows 需管理员/开发者模式）');
        return;
      }
      throw err;
    }
    const c = buildChain({ codexHome: home, cwd: d });
    assert.equal(c.sources.length, 1, 'symlink 只加载一次');
    assert.equal(realKey(path.join(d, 'AGENTS.override.md')), realKey(path.join(d, 'AGENTS.md')));
    const off = buildChain({ codexHome: home, cwd: d, disableProjectConfig: true });
    assert.equal(off.sources.length, 0);
  } finally { clean(d); }
});

test('external_directory 默认 allow，显式规则可改 ask', () => {
  assert.equal(evaluate([], 'external_directory', '/*'), 'allow');
  const rules: Rule[] = [{ action: 'external_directory', resource: '*', effect: 'ask' }];
  assert.equal(evaluate(rules, 'external_directory', '/*'), 'ask');
});

test('V1 旧键实际转换生效、compact_prompt 读入、环境变量开关键', () => {
  const d = tmp();
  try {
    const home = path.join(d, 'home'); fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, 'config.toml'), `preserve_recent_tokens = 9000\nreserved = "20%"\ncompact_prompt = "MY_COMPACT_PROMPT"\nsqlite_home = ".state"\n[permission]\nbash = { "git push *" = "deny" }\n`);
    const c = loadConfig({ codexHome: home, cwd: d,
      env: { OPENCODE_DISABLE_PROJECT_CONFIG: '1' } as any });
    assert.equal(c.config.compaction.keep.tokens, 9000, 'preserve_recent_tokens → keep.tokens');
    assert.equal(c.config.compaction.buffer, '20%', 'reserved → buffer');
    assert.equal(c.config.compact_prompt, 'MY_COMPACT_PROMPT');
    assert.equal(c.config.sqlite_home, '.state');
    assert.equal(c.config.disable_project_config, true);
    assert.ok(c.config.permissions.some(r => r.action === 'shell' && r.effect === 'deny'),
      'V1 permission 对象 → V2 shell 规则');
    assert.equal(v1PermissionRules({ task: { '*': 'ask' } })[0].action, 'subagent');
    assert.ok(c.warnings.some(w => w.includes('deprecated')));
    assert.ok(c.warnings.some(w => w.includes('V1 key')));
  } finally { clean(d); }
});

test('MCP：local/remote 字段形状、计量、按 server 关、deferred', () => {
  const servers = {
    gh: { type: 'local' as const, command: ['npx', 'list-prs,create-pr'], enabled: true },
    docs: { type: 'remote' as const, url: 'https://docs.example.com/mcp/search', enabled: true },
    off: { type: 'local' as const, command: ['x'], enabled: false },
    bad: { type: 'local' as const },
  };
  const { tools, report } = enumerateMCP(servers, { tokenBudget: 1000 });
  assert.equal(report.servers, 4); assert.equal(report.enabled, 2);
  assert.ok(report.disabled.includes('off') && report.disabled.includes('bad'));
  assert.ok(tools.some(t => t.action === 'gh_list_prs'));
  assert.equal(report.tools, 3);
  assert.ok(report.toolDefinitionsChars > 0 && report.estimatedTokens > 0);
  const small = enumerateMCP(servers, { tokenBudget: 1 });
  assert.equal(small.report.overBudget, true); assert.equal(small.report.deferred, true);
  assert.ok(mcpDebugLine(servers, '.').includes('est_tokens='));
  const disabled = enumerateMCP(servers, { disabled: ['gh'] });
  assert.ok(disabled.report.disabled.includes('gh'));
});

test('工具补齐：patch/question/skill/task/verify/filesearch_fallback 与网络门控', () => {
  const d = tmp();
  try {
    fs.writeFileSync(path.join(d, 'a.ts'), 'const OLD = 1\n');
    fs.mkdirSync(path.join(d, '.opencode', 'skills'), { recursive: true });
    fs.writeFileSync(path.join(d, '.opencode', 'skills', 'review.md'), 'REVIEW_SKILL');
    const ctx = { cwd: d, rules: [
      { action: 'edit', resource: '*', effect: 'allow' as const },
      { action: 'question', resource: '*', effect: 'allow' as const },
      { action: 'skill', resource: '*', effect: 'allow' as const },
      { action: 'task', resource: '*', effect: 'allow' as const },
      { action: 'verify', resource: '*', effect: 'allow' as const },
      { action: 'filesearch_fallback', resource: '*', effect: 'allow' as const },
      { action: 'grep', resource: '*', effect: 'allow' as const },
    ], ignoreMatcher: loadIgnore(d), network: false, sandbox: 'workspace-write' as const };
    const p = runTool(ctx, 'patch', { changes: [{ path: 'a.ts', old: 'OLD', new: 'NEW' }] });
    assert.equal(p.ok, true);
    assert.ok(fs.readFileSync(path.join(d, 'a.ts'), 'utf8').includes('NEW'));
    assert.equal(runTool(ctx, 'question', { question: 'which?' }).output, 'which?');
    assert.ok(runTool(ctx, 'skill', { id: 'review' }).output.includes('REVIEW_SKILL'));
    assert.equal(runTool(ctx, 'task', { tool: 'shell' }).provenance.denied, true, 'subagent 不扩 scope');
    assert.ok(runTool(ctx, 'verify', { commands: ['lint', 'typecheck'] }).output.includes('lint: ok'));
    assert.ok(runTool(ctx, 'filesearch_fallback', { query: 'a' }).output.includes('a.ts'));
    assert.equal(runTool(ctx, 'webfetch', { url: 'https://x' }).provenance.denied, true);
  } finally { clean(d); }
});

test('索引降级真跑文件搜索并产出候选', () => {
  const d = tmp();
  try {
    const db = openIndex(path.join(d, '.codex', 'index.sqlite'), SCHEMA);
    const r = search(db, 'anything', { ...INDEX_CONFIG, enabled: false },
      q => [`src/${q}.ts`, 'src/other.ts']);
    assert.equal(r.route, 'fallback_file_search');
    assert.equal(r.hits.length, 2);
    assert.ok(r.hits.every(h => h.sources.includes('fallback_file_search')));
    db.close();
  } finally { clean(d); }
});

test('loop 接线：六层、热更新、MCP 计量、ask 三态、降级、compact_prompt 全进报告', async () => {
  const d = tmp();
  try {
    fs.writeFileSync(path.join(d, 'AGENTS.md'), '# instruction');
    fs.writeFileSync(path.join(d, 'src.ts'), 'export const X = 1\n');
    const { db, close } = openSessionDb(path.join(d, 's.db'), SCHEMA);
    const idb = openIndex(path.join(d, 'i.db'), SCHEMA);
    ensureProject(db, 'p1', d);
    createSession(db, { id: 'sw', projectId: 'p1', slug: 'sw', directory: d, title: 't', version: '2' });
    const r = await runLoop({ db, indexDb: idb, sessionId: 'sw', cwd: d,
      codexHome: path.join(d, 'home'), task: 'find X', driver: new DeterministicDriver(),
      rules: [{ action: 'grep', resource: '*', effect: 'allow' },
              { action: 'glob', resource: '*', effect: 'allow' }],
      compaction: { auto: true, background: true, keep: { tokens: 15000 }, buffer: '15%' },
      index: { enabled: false, token_budget: 1200, max_results: 8,
        index_path: '.codex/index.sqlite', embedding: false, debug: false } as IndexConfig,
      memories: DEFAULT_MEMORIES, projectDocMaxBytes: 32768, instructionsConfig: [],
      model: { context: 128000, input: 128000, maxOutputTokens: 16000 },
      sandbox: 'workspace-write', network: false,
      compactPrompt: 'CUSTOM_COMPACT', verifyCommands: ['lint', 'typecheck'],
      mcpServers: { gh: { type: 'local', command: ['npx', 'list-prs'] } },
      askHandler: () => 'always', fallbackRunner: q => [`src/${q}.ts`],
      subagentRules: [{ action: 'grep', resource: '*', effect: 'allow' }],
      maxSteps: 6 });
    assert.equal(r.initialLayers.length, 6);
    assert.ok(r.instructionSources.some((s: string) => s.endsWith('AGENTS.md')));
    assert.ok(r.mcp && r.mcp.tools >= 1);
    assert.equal(r.externalDirDefault, 'allow');
    assert.ok(Array.isArray(r.nestedSources));
    assert.ok(Array.isArray(r.instructionUpdates));
    assert.equal(r.finished, true);
    idb.close(); close();
  } finally { clean(d); }
});

test('HeldSummary 等待未完成摘要与恢复副本验证', async () => {
  const h = new HeldSummary();
  h.start(Promise.resolve('LATE_SUMMARY'));
  assert.equal(h.hasPending, true);
  assert.equal(await h.awaitPending(), 'LATE_SUMMARY');
  assert.equal(h.hasPending, false);
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, 'memories'));
    const r = verifyRestoreCopy({ home: d, copy: d });
    assert.equal(r.ok, true);
    assert.ok(r.message.includes('restore copy verified'));
    assert.equal(verifyRestoreCopy({ home: d, copy: path.join(d, 'none') }).ok, false);
  } finally { clean(d); }
});
