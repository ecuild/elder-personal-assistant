// Codex [features.code_index]：SQLite FTS5 + trigram + 精确符号三路并行 + weighted RRF
// 成熟轮子：SQLite FTS5、tree-sitter 分块形状、内容哈希增量、ignore 规则。
// 官方：embedding=false 默认；索引缺失/不可读 → 降级 ignore-aware 文件搜索，不使本轮失败。
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export interface IndexConfig {
  enabled: boolean; token_budget: number; max_results: number;
  index_path: string; embedding: boolean; debug: boolean;
}
export const INDEX_CONFIG: IndexConfig = {
  enabled: true, token_budget: 1200, max_results: 8,
  index_path: '.codex/index.sqlite', embedding: false, debug: false,
};
export const TERM_LIMITS = { query: 64, symbol: 48, selective: 3 } as const;

export function openIndex(file: string, schemaPath: string): Database.Database {
  fs.mkdirSync(path.dirname(file) || '.', { recursive: true });
  let db: Database.Database;
  try { db = new Database(file); }
  catch (e) {
    for (const ext of ['-wal', '-shm']) try { fs.rmSync(file + ext, { force: true }); } catch { /* ignore */ }
    try { db = new Database(file); }
    catch { throw new Error(`sqlite open failed at ${file}: ${(e as Error).message}. ` +
      'This filesystem may not support SQLite file locking; set code_index.index_path to a writable local path.'); }
  }
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
  return db;
}

/** tree-sitter 节点分块形状；解析失败走安全 fallback（按行块） */
export interface Chunk { chunkId: string; path: string; lang?: string;
  startLine: number; endLine: number; content: string; symbol?: string; nodeType?: string; }
export function hash(s: string): string {
  let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `h${(h >>> 0).toString(16)}`;
}
export function trigrams(s: string): string[] {
  const t = s.toLowerCase().replace(/[^a-z0-9_]+/g, ' ');
  const out = new Set<string>();
  for (const w of t.split(/\s+/).filter(Boolean))
    for (let i = 0; i + 3 <= w.length; i++) out.add(w.slice(i, i + 3));
  return [...out];
}

export function indexChunk(db: Database.Database, c: Chunk) {
  const ch = hash(c.content);
  db.transaction(() => {
    db.prepare(`INSERT INTO chunk (chunk_id,path,lang,start_line,end_line,content,content_hash,symbol,node_type)
      VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(chunk_id) DO UPDATE SET content=excluded.content, content_hash=excluded.content_hash`)
      .run(c.chunkId, c.path, c.lang ?? null, c.startLine, c.endLine, c.content, ch,
           c.symbol ?? null, c.nodeType ?? null);
    const rowid = (db.prepare('SELECT rowid AS r FROM chunk WHERE chunk_id=?').get(c.chunkId) as any).r;
    db.prepare('DELETE FROM chunk_fts WHERE rowid=?').run(rowid);
    db.prepare('INSERT INTO chunk_fts(rowid,content,path,symbol) VALUES (?,?,?,?)')
      .run(rowid, c.content, c.path, c.symbol ?? '');
    // 自持内容表：ON CONFLICT 更新时 rowid 不变，但 content 变了，故先删后插
    db.prepare('DELETE FROM chunk_trigram WHERE chunk_id=?').run(c.chunkId);
    const ins = db.prepare('INSERT OR IGNORE INTO chunk_trigram (gram,chunk_id) VALUES (?,?)');
    for (const g of trigrams(`${c.content} ${c.path} ${c.symbol ?? ''}`)) ins.run(g, c.chunkId);
  })();
}

/** 三路并行读取（独立 statement）+ weighted RRF 融合 */
export interface RankedHit { id: string; rank: number; source: string; }
export function rrfFuse(lists: RankedHit[][], k = 2, weights: number[] = [1, 1, 1]):
  Array<{ id: string; score: number; sources: string[] }> {
  const acc = new Map<string, { score: number; sources: Set<string> }>();
  lists.forEach((list, i) => list.forEach((h, rank) => {
    const cur = acc.get(h.id) ?? { score: 0, sources: new Set<string>() };
    cur.score += (weights[i] ?? 1) / (k + rank + 1);
    cur.sources.add(h.source); acc.set(h.id, cur);
  }));
  return [...acc.entries()].map(([id, v]) => ({ id, score: v.score, sources: [...v.sources] }))
    .sort((a, b) => b.score - a.score);
}

/** selective term：按文档频率选最多 3 个；全常见时只查最低频；trigram 仅在有 selective term 时启用 */
export function selectTerms(terms: string[], df: (t: string) => number): string[] {
  const uniq = [...new Set(terms)].slice(0, TERM_LIMITS.query);
  const scored = uniq.map(t => ({ t, n: df(t) })).sort((a, b) => a.n - b.n);
  const selective = scored.filter(x => x.n > 0 && x.n <= 5).slice(0, TERM_LIMITS.selective);
  return selective.length ? selective.map(x => x.t) : scored.slice(0, 1).map(x => x.t);
}

export function search(db: Database.Database, query: string, cfg: IndexConfig = INDEX_CONFIG,
  fallbackRunner?: (q: string) => string[]): {
  route: 'hybrid_rrf' | 'fallback_file_search';
  hits: Array<{ id: string; score: number; sources: string[] }>;
} {
  if (!cfg.enabled) return { route: 'fallback_file_search',
    hits: runFallback(query, fallbackRunner) };
  const terms = query.toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean)
    .slice(0, TERM_LIMITS.query);
  const df = (t: string) => {
    try { return (db.prepare('SELECT count(*) AS n FROM chunk_fts WHERE chunk_fts MATCH ?')
      .get(`"${t}"`) as any).n as number; } catch { return 0; }
  };
  const sel = selectTerms(terms, df);
  const lists: RankedHit[][] = [];
  // 路 1：FTS5
  try {
    const rows = db.prepare('SELECT rowid AS r FROM chunk_fts WHERE chunk_fts MATCH ? LIMIT ?')
      .all(sel.map(t => `"${t}"`).join(' OR '), cfg.max_results * 3) as any[];
    lists.push(rows.map((r, i) => ({ id: (db.prepare('SELECT chunk_id FROM chunk WHERE rowid=?').get(r.r) as any).chunk_id,
      rank: i, source: 'fts5' })));
  } catch { /* 索引不可读 → 走 fallback */ }
  // 路 2：trigram（仅 selective term 存在）
  if (sel.length) {
    const grams = sel.flatMap(trigrams).slice(0, TERM_LIMITS.symbol);
    if (grams.length) {
      const ph = grams.map(() => '?').join(',');
      const rows = db.prepare(`SELECT chunk_id, count(*) AS n FROM chunk_trigram
        WHERE gram IN (${ph}) GROUP BY chunk_id ORDER BY n DESC LIMIT ?`)
        .all(...grams, cfg.max_results * 3) as any[];
      lists.push(rows.map((r, i) => ({ id: r.chunk_id, rank: i, source: 'trigram' })));
    }
  }
  // 路 3：精确符号 prefix
  const sp = db.prepare('SELECT chunk_id FROM chunk WHERE symbol LIKE ? LIMIT ?')
    .all(`${terms[0] ?? ''}%`, cfg.max_results * 3) as any[];
  lists.push(sp.map((r, i) => ({ id: r.chunk_id, rank: i, source: 'symbol' })));

  if (lists.length === 0 || lists.every(l => l.length === 0))
    return { route: 'fallback_file_search', hits: runFallback(query, fallbackRunner) };
  return { route: 'hybrid_rrf', hits: rrfFuse(lists).slice(0, cfg.max_results) };
}

/** 降级为 ignore-aware 文件搜索并产出候选（绝不使本轮失败） */
function runFallback(q: string, runner?: (s: string) => string[]) {
  if (!runner) return [];
  try {
    return runner(q).slice(0, 8).map((id, rank) =>
      ({ id, score: 1 / (2 + rank), sources: ['fallback_file_search'] }));
  } catch { return []; }
}

/** 索引遵循 ignore 规则：过滤隐藏/生成/二进制/超大/敏感文件 */
export function respectsIgnore(p: string, ignore: (x: string) => boolean, maxBytes = 1_000_000): boolean {
  if (ignore(p)) return false;
  if (/(^|\/)\./.test(p)) return false;
  if (/\.(env|pem|key|p12|sqlite|db|png|jpg|gif|pdf|zip|zst)$/i.test(p)) return false;
  try { return fs.statSync(p).size <= maxBytes; } catch { return false; }
}

/** 查询 embedding 与完整搜索响应走有界 LRU；embedding 用内容哈希+provider+model 持久缓存（形状） */
export class BoundedLRU<K, V> {
  private m = new Map<K, V>();
  constructor(private cap = 128) {}
  get(k: K): V | undefined {
    const v = this.m.get(k); if (v === undefined) return undefined;
    this.m.delete(k); this.m.set(k, v); return v;
  }
  set(k: K, v: V) { if (this.m.has(k)) this.m.delete(k); this.m.set(k, v);
    while (this.m.size > this.cap) this.m.delete(this.m.keys().next().value!); }
}
