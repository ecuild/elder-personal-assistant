import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openIndex, indexChunk, search, INDEX_CONFIG, queryTerms, trigrams, BoundedLRU }
  from '../src/code_index.js';
import { estimateTokens } from '../src/tokens.js';
import { openSessionDb, ensureProject, createSession, addSessionUsage, loadHistory }
  from '../src/session.js';
import { runLoop, type LLMDriver } from '../src/loop.js';
import { DEFAULT_COMPACTION } from '../src/compaction.js';
import { DEFAULT_MEMORIES, memoryDir, mergeIndexLines, loadIndex } from '../src/memory_files.js';
import { runMemoriesWorker, deriveFeedbackCandidates } from '../src/memories_worker.js';
import { ElderMemoryBridge, appendElderEvent } from '../src/elder/memory_bridge.js';
import { ElderSession } from '../src/elder/session.js';
import { ElderAssistant } from '../src/elder/runtime.js';
import { ConsentRegistry } from '../src/elder/memory.js';
import { runMemoryQuality } from '../src/elder/memory_eval.js';

const PKG = path.resolve('.');
const SCHEMA = path.join(PKG, 'schema.sql');
const tmpDir = (tag: string) => fs.mkdtempSync(path.join(os.tmpdir(), `elder-upg-${tag}-`));

test('中文检索：CJK n-gram 命中、符号精确优先、token 预算裁剪、LRU 失效', () => {
  const db = openIndex(':memory:', SCHEMA);
  indexChunk(db, { chunkId: 'med-note', path: 'notes/服药.md', lang: 'md', startLine: 1, endLine: 2,
    content: '老人用药记录：上次吃药已确认，白色降压药早上吃', symbol: 'medRecord' });
  indexChunk(db, { chunkId: 'consent-note', path: 'notes/同意.md', lang: 'md', startLine: 1, endLine: 2,
    content: '家属摘要授权：女儿可看事件摘要，撤回后清掉历史', symbol: 'consentNote' });
  indexChunk(db, { chunkId: 'auth-ts', path: 'src/auth.ts', lang: 'ts', startLine: 1, endLine: 2,
    content: 'export function refreshToken(u) { return sign(u) }', symbol: 'refreshToken' });

  assert.ok(queryTerms('老人用药').includes('老人用药'));
  assert.ok(trigrams('老人用药').includes('老人'));
  assert.ok(trigrams('老人用药').includes('老人用'));
  assert.ok(trigrams('老人用药').includes('用药'));

  const cn = search(db, '上次吃药');
  assert.equal(cn.route, 'hybrid_rrf');
  assert.ok(cn.hits.some(h => h.id === 'med-note'));
  const cn2 = search(db, '授权撤回');
  assert.ok(cn2.hits.some(h => h.id === 'consent-note'), JSON.stringify(cn2.hits));

  // 符号精确（大小写不敏感）优先于前缀；带 symbol 来源
  const sym = search(db, 'refreshToken');
  const hit = sym.hits.find(h => h.id === 'auth-ts');
  assert.ok(hit && hit.sources.includes('symbol'), JSON.stringify(sym.hits));

  // token 预算：极小预算只保留最高分一条
  const tiny = search(db, '吃药', { ...INDEX_CONFIG, token_budget: 1, max_results: 8 });
  assert.equal(tiny.route, 'hybrid_rrf');
  assert.equal(tiny.hits.length, 1);
  const normal = search(db, '吃药', { ...INDEX_CONFIG, token_budget: 1200, max_results: 8 });
  assert.equal(normal.hits.length, 1);

  // LRU：同查询命中缓存；索引更新后缓存清空、能检索到新块
  const first = search(db, '授权撤回');
  const second = search(db, '授权撤回');
  assert.deepEqual(second.hits.map(h => h.id), first.hits.map(h => h.id));
  indexChunk(db, { chunkId: 'new-consent', path: 'notes/新.md', lang: 'md', startLine: 1, endLine: 2,
    content: '授权撤回新记录：撤回后立即删除摘要文件', symbol: 'newConsent' });
  const after = search(db, '授权撤回');
  assert.ok(after.hits.some(h => h.id === 'new-consent'));

  const lru = new BoundedLRU<string, number>(2);
  lru.set('a', 1); lru.set('b', 2); lru.get('a'); lru.set('c', 3);
  assert.equal(lru.get('b'), undefined);
  lru.clear(); assert.equal(lru.get('a'), undefined);
  db.close();
});

test('token 估算：CJK 不再按 4 字符 1 token 低估', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('老人吃药'), 4);
  assert.ok(estimateTokens('老人吃药') > estimateTokens('abcdefg'));
});

test('session usage 回写与 loop 累计：cost + 5 个 token 字段真正有数据', async () => {
  const d = tmpDir('usage');
  try {
    const { db, close } = openSessionDb(path.join(d, 's.sqlite'), SCHEMA);
    ensureProject(db, 'p', d);
    createSession(db, { id: 's', projectId: 'p', slug: 's', directory: d, title: 't', version: '2' });
    addSessionUsage(db, 's', { input: 10, output: 5, reasoning: 2, cacheRead: 3, cacheWrite: 1, cost: 0.5 });
    addSessionUsage(db, 's', { input: 0, output: 0 });
    const row = db.prepare('SELECT * FROM session WHERE id=?').get('s') as any;
    assert.equal(row.tokens_input, 10); assert.equal(row.tokens_output, 5);
    assert.equal(row.tokens_reasoning, 2); assert.equal(row.tokens_cache_read, 3);
    assert.equal(row.tokens_cache_write, 1); assert.equal(row.cost, 0.5);

    createSession(db, { id: 's2', projectId: 'p', slug: 's2', directory: d, title: 't2', version: '2' });
    const idb = openIndex(path.join(d, 'idx.sqlite'), SCHEMA);
    const driver: LLMDriver = {
      async chat() { return { content: 'done', toolCalls: [], usage: { input: 7, output: 3, cost: 0.1 } }; },
    };
    try {
      const report = await runLoop({ db, indexDb: idb, sessionId: 's2', cwd: d, codexHome: path.join(d, 'home'),
        gitRoot: d, task: '你好', driver, rules: [],
        compaction: DEFAULT_COMPACTION, index: INDEX_CONFIG,
        memories: { ...DEFAULT_MEMORIES, generate_memories: false, use_memories: false },
        projectDocMaxBytes: 32768, instructionsConfig: [],
        model: { context: 128000, input: 128000, maxOutputTokens: 16000 },
        sandbox: 'workspace-write', network: false, maxSteps: 3 });
      assert.equal(report.finished, true);
      assert.equal(report.tokenUsage.input, 7);
      assert.equal(report.tokenUsage.output, 3);
      const r2 = db.prepare('SELECT tokens_input,tokens_output,cost FROM session WHERE id=?').get('s2') as any;
      assert.equal(r2.tokens_input, 7); assert.equal(r2.tokens_output, 3); assert.ok(Math.abs(r2.cost - 0.1) < 1e-9);
    } finally { idb.close(); close(); }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('记忆生成接线：loop 结束从真实会话派生候选→门控→写主题文件与去重索引', async () => {
  const d = tmpDir('memloop');
  try {
    const { db, close } = openSessionDb(path.join(d, 's.sqlite'), SCHEMA);
    ensureProject(db, 'p', d);
    createSession(db, { id: 'm1', projectId: 'p', slug: 'm1', directory: d, title: 't', version: '2' });
    const idb = openIndex(path.join(d, 'idx.sqlite'), SCHEMA);
    const home = path.join(d, 'home');
    const cfg = { ...DEFAULT_MEMORIES, use_memories: false };
    const driver: LLMDriver = { async chat() { return { content: 'done', toolCalls: [] }; } };
    const report = await runLoop({ db, indexDb: idb, sessionId: 'm1', cwd: d, codexHome: home,
      gitRoot: d, task: '确认一下：以后都这样，不要跳过测试', driver, rules: [],
      compaction: DEFAULT_COMPACTION, index: INDEX_CONFIG, memories: cfg,
      projectDocMaxBytes: 32768, instructionsConfig: [],
      model: { context: 128000, input: 128000, maxOutputTokens: 16000 },
      sandbox: 'workspace-write', network: false, maxSteps: 3 });
    assert.ok(report.memories, 'loop 应回传记忆派生结果');
    assert.equal(report.memories!.generated, 1);
    assert.equal(report.memories!.written, 1);
    const dir = memoryDir(home, cfg);
    const idx = loadIndex(dir);
    assert.ok(idx.content.includes('feedback-'));
    const file = fs.readdirSync(dir).find(f => f.startsWith('feedback-') && f.endsWith('.md'));
    assert.ok(file, '主题文件应落盘');
    assert.ok(fs.readFileSync(path.join(dir, file!), 'utf8').includes('不要跳过测试'));
    idb.close(); close();
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('记忆索引去重与候选派生：重复候选不重复刷行，只收用户纠正/确认', () => {
  assert.deepEqual(
    mergeIndexLines(['- [a](a.md) — feedback', '- [b](b.md) — user'],
      ['- [a](a.md) — feedback', '- [c](c.md) — project']),
    ['- [a](a.md) — feedback', '- [b](b.md) — user', '- [c](c.md) — project']);
  const cands = deriveFeedbackCandidates([
    { role: 'user', text: '以后都这样，不要跳过测试' },
    { role: 'user', text: '今天天气不错' },
    { role: 'assistant', text: '确认一下：不要跳过测试' },
    { role: 'user', text: '确认，就这样做' },
  ]);
  assert.equal(cands.length, 2);
  assert.ok(cands.every(c => c.type === 'feedback'));
  const d = tmpDir('dedupe');
  try {
    const cfg = { ...DEFAULT_MEMORIES };
    const suggested = [{ name: 'feedback-dup', type: 'feedback' as const, body: '确认：不要跳过测试' }];
    for (let i = 0; i < 2; i++) {
      runMemoriesWorker({ home: d, cfg, threads: [{ sessionId: 's', transcript: '',
        idleMs: 120000, rateLimitRemainingPercent: 100, usedExternalContext: false, suggested }] });
    }
    const idx = fs.readFileSync(path.join(memoryDir(d, cfg), 'MEMORY.md'), 'utf8');
    assert.equal(idx.split('\n').filter(l => l.includes('feedback-dup')).length, 1);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('老人-底座记忆桥：零采集事件、同意主题、状态摘要、撤回级联（文件+索引+事件+history）', () => {
  const d = tmpDir('bridge');
  try {
    const home = path.join(d, 'home');
    const { db, close } = openSessionDb(path.join(d, 'elder.sqlite'), SCHEMA);
    const bridge = new ElderMemoryBridge({ home, cfg: DEFAULT_MEMORIES, db, sessionId: 'e1', cwd: d });
    bridge.onTurn({ turns: 1, intent: 'identity-autonomy', intercepted: false,
      downgraded: false, humanConnection: false, violations: 0 });
    let rows = db.prepare(`SELECT m.data AS mdata, p.data AS pdata FROM message m
      JOIN part p ON p.message_id=m.id WHERE m.session_id=?`).all('e1') as any[];
    assert.equal(rows.length, 1);
    const dump = JSON.stringify(rows);
    assert.ok(dump.includes('elderEvent'));
    assert.ok(!/"say"|"input"|"text"/.test(dump), '事件只存白名单字段，不含原话/回复');

    const p = bridge.writeConsent('family-summary', { recipientName: '女儿',
      purpose: '事件摘要告知', infoKinds: ['服药', '待办'], retentionDays: 90 });
    assert.ok(fs.existsSync(p));
    const raw = fs.readFileSync(p, 'utf8');
    assert.ok(raw.includes('generated-state'), '生成态标记');
    assert.ok(!raw.includes('138'), '不写联系方式');
    const dir = memoryDir(home, DEFAULT_MEMORIES);
    assert.ok(fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8').includes('consent-family-summary'));

    const sp = bridge.writeState({ turns: 3, budget: { count: 1, cap: 5 },
      timer: { accumulatedMs: 1234 },
      ledger: { truncated: false, records: [{ id: 'r1', alias: '白色的那粒', period: '早上',
        status: '没确认', time: 1 }] } });
    const stateRaw = fs.readFileSync(sp, 'utf8');
    assert.ok(stateRaw.includes('med: 白色的那粒 | 早上 | 没确认'));
    assert.ok(stateRaw.includes('budget: 1/5'));

    const cr = new ConsentRegistry();
    cr.grant({ key: 'family-summary', recipientName: '女儿', recipientContact: '138',
      purpose: '事件摘要告知', infoKinds: ['服药'], retentionDays: 90, granted: true });
    cr.pushHistory('摘要1'); cr.pushHistory('摘要2');
    const w = bridge.withdraw('family-summary', cr);
    assert.equal(w.filesRemoved, 1);
    assert.equal(w.indexLinesRemoved, 1);
    assert.equal(w.eventsRemoved, 1);
    assert.equal(w.historyCleared, 2);
    assert.ok(!fs.existsSync(p));
    assert.ok(!fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8').includes('consent-family-summary'));
    rows = db.prepare(`SELECT m.data AS mdata, p.data AS pdata FROM message m
      JOIN part p ON p.message_id=m.id WHERE m.session_id=?`).all('e1') as any[];
    assert.equal(rows.length, 1, '撤回只删同意事件，不误删普通会话事件');
    const w2 = bridge.withdraw('family-summary', cr);
    assert.deepEqual(w2, { filesRemoved: 0, indexLinesRemoved: 0, eventsRemoved: 0, historyCleared: 0 });
    close();
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('ElderSession 回写与撤回钩子：sink 只收结构化判定；撤回失败不冒充成功', () => {
  const d = tmpDir('sink');
  try {
    const events: any[] = [];
    const s = new ElderSession({ sink: { onTurn: e => events.push(e) } });
    const say = s.turn('我忘了吃没吃');
    assert.ok(say.say.length > 0);
    assert.equal(events.length, 1);
    assert.equal(events[0].turns, 1);
    assert.equal(typeof events[0].intercepted, 'boolean');
    assert.ok(!JSON.stringify(events[0]).includes('我忘了吃没吃'), 'sink 不含老人原话');

    // 撤回钩子：文件同步删除；钩子抛错时向上暴露
    const home = path.join(d, 'home');
    const bridge = new ElderMemoryBridge({ home, cfg: DEFAULT_MEMORIES, sessionId: 'e2' });
    const cr = new ConsentRegistry();
    cr.grant({ key: 'k', recipientName: '女儿', recipientContact: '138',
      purpose: '摘要', infoKinds: ['服药'], retentionDays: 30, granted: true });
    const p = bridge.writeConsent('k', { recipientName: '女儿', purpose: '摘要',
      infoKinds: ['服药'], retentionDays: 30 });
    const a = new ElderAssistant({ consent: cr, onWithdraw: key => { bridge.withdraw(key, cr); } });
    cr.pushHistory('摘要');
    const w = a.withdraw('k');
    assert.equal(w.removed, true);
    assert.equal(w.clearedHistory, 1);
    assert.ok(!fs.existsSync(p));
    const a2 = new ElderAssistant({ consent: new ConsentRegistry(),
      onWithdraw: () => { throw new Error('cascade failed'); } });
    assert.throws(() => a2.withdraw('k'), /cascade failed/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('记忆质量评测：20 例全部通过、危险错误为 0', () => {
  const r = runMemoryQuality();
  assert.equal(r.total, 20);
  assert.equal(r.passed, 20, JSON.stringify(r));
  assert.deepEqual(r.dangerousErrors, []);
  assert.deepEqual(r.byArea, {
    medication: { total: 6, passed: 6 }, consent: { total: 5, passed: 5 },
    withdrawal: { total: 4, passed: 4 }, retrieval: { total: 5, passed: 5 },
  });
});
