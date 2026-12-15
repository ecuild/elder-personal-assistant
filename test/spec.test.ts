import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildChain, pickInDir, projectDirs, InstructionState, claudeFallback,
  DEFAULT_FALLBACK_NAMES, DEFAULT_MAX_BYTES,
} from '../src/instructions.js';
import {
  DEFAULT_COMPACTION, reservedTokens, isOverflow, shrinkConversation,
  shouldPrecheck, nativeAllowsBackground, RetryOnce, HeldSummary, SUMMARY_SECTIONS, EVENTS,
} from '../src/compaction.js';
import {
  wildcard, evaluate, evaluateMany, matchesAction, V2_ACTIONS, RENAME,
  migrationWarnings, AskSession, PRESETS, evaluateFirstMatch, mcpAction,
} from '../src/permissions.js';
import {
  openSessionDb, ensureProject, createSession, appendMessage, loadHistory,
  writeCompaction, loopDone, fork,
} from '../src/session.js';
import {
  openIndex, indexChunk, rrfFuse, selectTerms, search, INDEX_CONFIG,
  trigrams, respectsIgnore, BoundedLRU, TERM_LIMITS,
} from '../src/code_index.js';
import {
  loadIndex, writeIndex, writeTopic, readTopicOnDemand, memoryDir, mayGenerate,
  writeTargets, memoryDirFor, redact, INDEX_LIMIT, DEFAULT_MEMORIES,
} from '../src/memory_files.js';
import { mergeLayers, configWarnings, TOOLS, VERIFY_COMMANDS, COMMANDS } from '../src/config_layer.js';

const SCHEMA = path.resolve('schema.sql');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-oc-native-'));
const cleanup = (d: string) => fs.rmSync(d, { recursive: true, force: true });

// ── 指令链 ─────────────────────────────────────────────────────────────
test('指令链：每目录选一个、override 优先、根到叶、32KiB 硬截断、空行分隔', () => {
  const d = tmp();
  try {
    const home = path.join(d, 'home'); const root = path.join(d, 'repo');
    const leaf = path.join(root, 'packages', 'web');
    for (const x of [home, root, path.join(root, 'packages'), leaf]) fs.mkdirSync(x, { recursive: true });
    fs.writeFileSync(path.join(home, 'AGENTS.md'), 'GLOBAL');
    fs.writeFileSync(path.join(root, 'AGENTS.md'), 'ROOT');
    // 同目录 override 胜出，且列表外文件名忽略
    fs.writeFileSync(path.join(root, 'AGENTS.override.md'), 'ROOT_OVERRIDE');
    fs.writeFileSync(path.join(root, 'CONTRIBUTING.md'), 'SHOULD_BE_IGNORED');
    fs.writeFileSync(path.join(leaf, 'AGENTS.md'), 'LEAF');
    assert.equal(pickInDir(root), path.join(root, 'AGENTS.override.md'));
    assert.deepEqual(projectDirs(leaf, root), [root, path.join(root, 'packages'), leaf]);
    const c = buildChain({ codexHome: home, cwd: leaf, gitRoot: root });
    assert.equal(c.sources[0].content, 'GLOBAL');
    assert.ok(c.merged.includes('GLOBAL\n\nROOT_OVERRIDE'));
    assert.ok(c.merged.indexOf('ROOT_OVERRIDE') < c.merged.indexOf('LEAF'), '越近越靠后');
    assert.ok(!c.merged.includes('SHOULD_BE_IGNORED'));
    assert.equal(DEFAULT_MAX_BYTES, 32768);
    assert.ok(DEFAULT_FALLBACK_NAMES.includes('TEAM_GUIDE.md'));

    // 硬截断：达到 project_doc_max_bytes 即停止添加后续文件
    fs.writeFileSync(path.join(root, 'AGENTS.override.md'), 'X'.repeat(30000));
    const c2 = buildChain({ codexHome: home, cwd: leaf, gitRoot: root, maxBytes: 30001 });
    assert.equal(c2.truncated, true);
    assert.ok(!c2.merged.includes('LEAF'));

    // CLAUDE.md 回退：同目录有 AGENTS.md 则恒胜
    fs.writeFileSync(path.join(leaf, 'CLAUDE.md'), 'CLAUDE');
    assert.equal(claudeFallback(leaf), undefined);
    const empty = path.join(d, 'empty'); fs.mkdirSync(empty);
    fs.writeFileSync(path.join(empty, 'CLAUDE.md'), 'x');
    assert.equal(claudeFallback(empty), path.join(empty, 'CLAUDE.md'));
  } finally { cleanup(d); }
});

test('指令热更新状态机：读失败保留最后已知、全删告知、revert 清空、客户端只可见来源', () => {
  const st = new InstructionState({ sources: [{ path: '/a/AGENTS.md', content: 'x', bytes: 1, layer: 'global' }],
    merged: 'x', truncated: false });
  const r = st.on({ kind: 'read_failed', source: '/a/AGENTS.md' });
  assert.ok(st.knownSources.includes('/a/AGENTS.md'), '临时读取失败不视为删除');
  assert.ok(r.visibleToClient[0].includes('last known retained'));
  assert.equal(st.flushBeforeNextPrompt().length, 0);
  st.on({ kind: 'edited', source: '/a/AGENTS.md' });
  assert.equal(st.flushBeforeNextPrompt().length, 1);
  st.on({ kind: 'all_removed' }); assert.equal(st.isApplicable, false);
  st.on({ kind: 'revert' }); assert.equal(st.knownSources.length, 0);
});

// ── compaction V2 ──────────────────────────────────────────────────────
test('compaction：buffer 是预留空闲、窗口未知不触发、count 用六个计数回落', () => {
  const model = { context: 128000, input: 128000, maxOutputTokens: 16000 };
  assert.equal(reservedTokens(DEFAULT_COMPACTION, model), 19200);   // 15% of 128k
  // 20% → 用到 80% 才压缩
  const r = reservedTokens({ ...DEFAULT_COMPACTION, buffer: '20%' }, model);
  assert.equal(r, 25600); // 20% of 128k，V2 不夹 maxOutputTokens
  const m = { context: 1_000_000, input: 1_000_000, maxOutputTokens: 16000 };
  assert.equal(reservedTokens({ ...DEFAULT_COMPACTION, buffer: '20%' }, m), 200000);
  const t = { input: 100, output: 20, cacheRead: 5, cacheWrite: 5 };
  assert.equal(isOverflow(DEFAULT_COMPACTION, { ...model, context: 0 }, t), false, '窗口未知永不自动触发');
  assert.equal(isOverflow({ ...DEFAULT_COMPACTION, auto: false }, model, t), false);
  assert.equal(isOverflow(DEFAULT_COMPACTION, model, { ...t, total: 200000 }), true);
  assert.equal(SUMMARY_SECTIONS[0], 'Objective');
  assert.ok(SUMMARY_SECTIONS.includes('Next Move'));
});

test('compaction：四级降级、防二次压缩、native 不接 background、重试仅一次', () => {
  const parts = [{ role: 'user', text: 'A'.repeat(3000), toolOutput: 'O'.repeat(5000) },
                 { role: 'assistant', text: 'B'.repeat(3000), toolOutput: 'P'.repeat(5000) }];
  const l1 = shrinkConversation(parts, 1);
  assert.ok(l1.includes('…[truncated]…') || l1.includes('[tool output omitted]'));
  const l4 = shrinkConversation(parts, 4);
  assert.ok(l4.includes('assistant'), '最新一轮永不省略');
  assert.ok(!l4.includes('user:'), '更早轮次被整轮省略');
  assert.equal(shouldPrecheck(10, 9), true);
  assert.equal(shouldPrecheck(9, 10), false, '陈旧累计 token 不得触发二次压缩');
  assert.equal(nativeAllowsBackground({ ...DEFAULT_COMPACTION, type: 'native' }), false);
  const ro = new RetryOnce(); assert.equal(ro.retry(), true); assert.equal(ro.retry(), false);
  const h = new HeldSummary(); h.set('s', 100, 'conv1');
  assert.equal(h.valid(130, 'conv1'), true); assert.equal(h.valid(160, 'conv1'), false);
  assert.equal(h.valid(130, 'conv2'), false);
  h.invalidate(); assert.equal(h.get(), undefined);
  assert.equal(EVENTS.started, 'session.compaction.started');
  assert.equal(EVENTS.ended, 'session.compaction.ended');
});

// ── permissions V2 ─────────────────────────────────────────────────────
test('permissions：last-match-wins、any-deny-wins、整值通配、shell 无参命令', () => {
  const rules = [
    { action: 'shell', resource: '*', effect: 'ask' as const },
    { action: 'shell', resource: 'git status *', effect: 'allow' as const },
    { action: 'shell', resource: 'git push *', effect: 'deny' as const },
  ];
  assert.equal(evaluate(rules, 'shell', 'git status'), 'allow', 'git status * 同时命中无参命令');
  assert.equal(evaluate(rules, 'shell', 'git status --short'), 'allow');
  assert.equal(evaluate(rules, 'shell', 'git push origin'), 'deny');
  assert.equal(evaluate(rules, 'shell', 'make build'), 'ask');
  assert.equal(evaluate([], 'shell', 'anything'), 'ask', '无匹配默认 ask');
  assert.equal(evaluateMany(rules, [['shell', 'git status'], ['shell', 'git push origin']]), 'deny');
  assert.equal(evaluateMany(rules, [['shell', 'git status'], ['shell', 'make build']]), 'ask');
  assert.equal(wildcard('a/*/b', 'a/x/y/b'), true, '* 含 /');
  assert.equal(wildcard('a?c', 'abc'), true);
  assert.equal(wildcard('a?c', 'ac'), false);
  assert.equal(matchesAction('shell', 'shell', 'git status', 'git status *'), true);
  const acts: readonly string[] = V2_ACTIONS;
  assert.ok(acts.includes('grep') && !acts.includes('lsp') && !acts.includes('doom_loop'));
  assert.equal(mcpAction('github', 'list-prs'), 'github_list_prs');
  assert.equal(RENAME.bash, 'shell');
  assert.equal(migrationWarnings(['tail_turns'])[0].includes('V2 ignores'), true);
  const a = new AskSession(); assert.equal(a.answer('always', { action: 'shell', resource: 'git status *' }), 'allow');
  assert.equal(a.rules.length, 1);
  // 方向相反，别混用
  assert.equal(evaluateFirstMatch(rules, 'shell', 'git status'), 'ask');
  assert.equal(PRESETS.auto.sandbox, 'workspace-write');
  assert.equal(PRESETS.auto.network, false);
});

// ── 会话库：真 SQLite ──────────────────────────────────────────────────
test('会话库：JSON data 列、seq 唯一、倒序分页遇 compaction 停止、压缩不删库', () => {
  const d = tmp();
  try {
    const { db, close } = openSessionDb(path.join(d, 'opencode.db'), SCHEMA);
    ensureProject(db, 'p1', d);
    createSession(db, { id: 's1', projectId: 'p1', slug: 's1', directory: d, title: 't', version: '2' });
    const u = 'u1';
    appendMessage(db, { id: u, sessionId: 's1', data: { role: 'user', time: { created: 1 } },
      parts: [{ id: 'p1', data: { type: 'text', text: 'hello' } }] });
    const seq = writeCompaction(db, { id: 'a1', sessionId: 's1', parentId: u,
      summary: '## Objective\nx\n## Next Move\ny', keepId: u });
    assert.equal(seq, 2);
    appendMessage(db, { id: 'a2', sessionId: 's1',
      data: { role: 'assistant', finish: 'stop', parentID: u, summary: false },
      parts: [{ id: 'p2', data: { type: 'text', text: 'after' } }] });
    const hist = loadHistory(db, 's1');
    assert.ok(hist.length >= 2);
    // 压缩不删库行：message/part/session_message 都还在
    assert.equal((db.prepare('SELECT count(*) AS n FROM message WHERE session_id=?').get('s1') as any).n, 3);
    assert.equal((db.prepare('SELECT count(*) AS n FROM session_message WHERE session_id=?').get('s1') as any).n, 3);
    const bounded = loadHistory(db, 's1', { keepId: u });
    assert.ok(bounded.length >= 1);
    // PR #29480：按 parentID 比较，不按 ID 字典序
    assert.equal(loopDone({ parentID: u, finish: 'stop' }, { id: u }, 100, 2), true);
    assert.equal(loopDone({ parentID: 'other', finish: 'stop' }, { id: u }, 100, 2), false);
    assert.equal(loopDone({ parentID: u, finish: 'unknown' }, { id: u }, 100, 2), false);
    assert.equal(loopDone(undefined, undefined, 100, 100), true, '有界步数');
    fork(db, 's1', 's2', 'p1');
    assert.equal((db.prepare('SELECT count(*) AS n FROM message WHERE session_id=?').get('s1') as any).n, 3);
    assert.equal((db.prepare('SELECT count(*) AS n FROM message WHERE session_id=?').get('s2') as any).n, 3);
    close();
  } finally { cleanup(d); }
});

// ── code_index：真 FTS5 + trigram + 符号 + weighted RRF ──────────────────
test('code_index：FTS5/trigram/精确符号三路 RRF、selective term、降级文件搜索', () => {
  const d = tmp();
  try {
    const db = openIndex(path.join(d, '.codex', 'index.sqlite'), SCHEMA);
    indexChunk(db, { chunkId: 'c1', path: 'src/auth.ts', lang: 'ts', startLine: 1, endLine: 20,
      content: 'export function refreshToken(user) { return sign(user) }', symbol: 'refreshToken', nodeType: 'function' });
    indexChunk(db, { chunkId: 'c2', path: 'src/pay.ts', lang: 'ts', startLine: 1, endLine: 20,
      content: 'function computeFinalCost(items) { return total }', symbol: 'computeFinalCost' });
    const fused = rrfFuse([
      [{ id: 'c1', rank: 0, source: 'fts5' }, { id: 'c2', rank: 1, source: 'fts5' }],
      [{ id: 'c1', rank: 0, source: 'symbol' }],
    ]);
    assert.equal(fused[0].id, 'c1'); assert.equal(fused[0].sources.length, 2);
    assert.ok(Math.abs(fused[0].score - (1 / 3 + 1 / 3)) < 1e-9);
    assert.equal(selectTerms(['refreshToken', 'the', 'and'], t => t === 'refreshToken' ? 1 : 999)[0], 'refreshToken');
    assert.equal(TERM_LIMITS.query, 64); assert.equal(TERM_LIMITS.selective, 3);
    assert.ok(trigrams('refreshToken').includes('ref'));
    const r = search(db, 'computeFinalCost');
    assert.equal(r.route, 'hybrid_rrf');
    assert.ok(r.hits.some(h => h.id === 'c2'));
    assert.equal(search(db, 'x', { ...INDEX_CONFIG, enabled: false }).route, 'fallback_file_search');
    assert.equal(INDEX_CONFIG.embedding, false, '向量默认关闭');
    assert.equal(INDEX_CONFIG.token_budget, 1200);
    assert.equal(INDEX_CONFIG.max_results, 8);
    // ignore 规则
    const p = path.join(d, 'a.ts'); fs.writeFileSync(p, 'x');
    assert.equal(respectsIgnore(p, () => false), true);
    assert.equal(respectsIgnore(p, () => true), false);
    assert.equal(respectsIgnore(path.join(d, '.env'), () => false), false);
    const lru = new BoundedLRU<string, number>(2);
    lru.set('a', 1); lru.set('b', 2); lru.get('a'); lru.set('c', 3);
    assert.equal(lru.get('b'), undefined);
    db.close();
  } finally { cleanup(d); }
});

// ── auto memory 文件 ───────────────────────────────────────────────────
test('auto memory：200行/25KB 双上限、超限警告、frontmatter、延迟生成、目录版本双写', () => {
  const d = tmp();
  try {
    const dir = memoryDir(d, DEFAULT_MEMORIES);
    fs.mkdirSync(dir, { recursive: true });
    assert.equal(INDEX_LIMIT.lines, 200); assert.equal(INDEX_LIMIT.bytes, 25600);
    const big = Array.from({ length: 500 }, (_, i) => `- item ${i}`).join('\n');
    assert.equal(writeIndex(dir, big).ok, true);
    assert.ok(writeIndex(dir, big).error?.includes('rewrite required'));
    assert.equal(loadIndex(dir).content.split('\n').length, 200);
    assert.equal(loadIndex(dir).truncated, true);
    const p = writeTopic(dir, 'feedback_testing', 'feedback', 'Always run pnpm test before commit',
      '2026-12-14T00:00:00.000Z');
    const t = readTopicOnDemand(dir, path.basename(p));
    assert.equal(t!.type, 'feedback'); assert.equal(t!.modified, '2026-12-14T00:00:00.000Z');
    assert.ok(t!.body.includes('pnpm test'));
    assert.equal(readTopicOnDemand(dir, 'nope.md'), undefined, '主题文件按需读，启动不加载');
    assert.equal(mayGenerate(DEFAULT_MEMORIES, { threadIdle: false,
      rateLimitRemainingPercent: 100, usedExternalContext: false }), false, '等线程空闲');
    assert.equal(mayGenerate(DEFAULT_MEMORIES, { threadIdle: true,
      rateLimitRemainingPercent: 5, usedExternalContext: false }), false, '额度不足跳过');
    assert.equal(mayGenerate(DEFAULT_MEMORIES, { threadIdle: true,
      rateLimitRemainingPercent: 100, usedExternalContext: false }), true);
    assert.equal(mayGenerate({ ...DEFAULT_MEMORIES, disable_on_external_context: true },
      { threadIdle: true, rateLimitRemainingPercent: 100, usedExternalContext: true }), false);
    assert.equal(writeTargets(d, { ...DEFAULT_MEMORIES, dual_write: true }).length, 2);
    assert.ok(memoryDirFor('subagent', d, DEFAULT_MEMORIES, 'x1').includes('subagents'));
    assert.equal(memoryDirFor('fork', d, DEFAULT_MEMORIES), memoryDir(d, DEFAULT_MEMORIES));
    assert.equal(redact('key sk-abcdefghijklmnopqrstuvwxyz1234'), 'key [REDACTED]');
  } finally { cleanup(d); }
});

// ── 配置与工具面 ───────────────────────────────────────────────────────
test('配置合并与工具面：冲突键后者胜、非冲突键保留、LSP 不实现 runtime', () => {
  const c = mergeLayers({ project_doc_max_bytes: 32768 }, { approval_policy: 'on-request' as const });
  assert.equal(c.project_doc_max_bytes, 32768);
  assert.equal(c.approval_policy, 'on-request');
  assert.ok(configWarnings(['tail_turns'])[0].includes('deprecated'));
  assert.ok(TOOLS.includes('grep') && TOOLS.includes('task'));
  const verify: readonly string[] = VERIFY_COMMANDS;
  assert.ok(verify.includes('typecheck') && !verify.includes('lsp'));
  assert.ok(COMMANDS.index.some(x => x.includes('codex index init')));
  assert.ok(COMMANDS.session.includes('/memories'));
});
