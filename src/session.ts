// 会话落盘：真 SQLite（better-sqlite3）+ OpenCode V2 形态
// 主体塞 JSON data 列、倒序分页 50 再 reverse、遇 compaction 点停止前溯、压缩不删库只改发送集合。
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export interface SessionDb { db: Database.Database; close(): void; }

export function openSessionDb(file: string, schemaPath: string): SessionDb {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let db: Database.Database;
  try { db = new Database(file); }
  catch (e) {
    // 构造阶段的 SQLITE_IOERR 多由残留 -wal/-shm 或挂载不支持 SQLite 文件锁引起：
    // 清残留重试一次，仍失败给出带路径的可读诊断（而不是裸 "disk I/O error"）
    for (const ext of ['-wal', '-shm']) try { fs.rmSync(file + ext, { force: true }); } catch { /* ignore */ }
    try { db = new Database(file); }
    catch { throw new Error(`sqlite open failed at ${file}: ${(e as Error).message}. ` +
      'This filesystem may not support SQLite file locking; set sqlite_home to a writable local path.'); }
  }
  db.pragma('foreign_keys = ON');
  // 某些文件系统（网络盘 / 受限挂载）不支持 WAL；降级而不阻断启动
  try { db.pragma('journal_mode = WAL'); }
  catch { try { db.pragma('journal_mode = PERSIST'); } catch { db.pragma('journal_mode = MEMORY'); } }
  try { db.exec(fs.readFileSync(schemaPath, 'utf8')); }
  catch (e) {
    // 首次创建时 WAL 切换与建表可能撞上瞬时 disk I/O error：关掉 WAL 重开一次
    if (!/disk I\/O error|SQLITE_IOERR/i.test(String(e))) throw e;
    try { db.close(); } catch { /* ignore */ }
    db = new Database(file);
    db.pragma('foreign_keys = ON');
    db.pragma('journal_mode = DELETE');
    db.exec(fs.readFileSync(schemaPath, 'utf8'));
  }
  return { db, close: () => db.close() };
}

export function ensureProject(db: Database.Database, id: string, worktree: string) {
  const t = Date.now();
  db.prepare(`INSERT OR IGNORE INTO project (id,worktree,vcs,name,time_created,time_updated)
              VALUES (?,?,'git',?,?,?)`).run(id, worktree, path.basename(worktree), t, t);
}

export function createSession(db: Database.Database, s: {
  id: string; projectId: string; slug: string; directory: string; title: string; version: string;
  parentId?: string;
}) {
  const t = Date.now();
  db.prepare(`INSERT INTO session (id,project_id,parent_id,slug,directory,title,version,
              metadata,cost,tokens_input,tokens_output,tokens_reasoning,tokens_cache_read,
              tokens_cache_write,time_created,time_updated)
              VALUES (?,?,?,?,?,?,?,'{}',0,0,0,0,0,0,?,?)`)
    .run(s.id, s.projectId, s.parentId ?? null, s.slug, s.directory, s.title, s.version, t, t);
}

export function nextSeq(db: Database.Database, sessionId: string): number {
  const r = db.prepare('SELECT COALESCE(MAX(seq),0)+1 AS n FROM session_message WHERE session_id=?')
    .get(sessionId) as { n: number };
  return r.n;
}

export interface SessionUsage {
  input?: number; output?: number; reasoning?: number;
  cacheRead?: number; cacheWrite?: number; cost?: number;
}

/** 回写 provider 返回的 usage 到 session 表（cost + 5 个 token 字段）；只做增量累加 */
export function addSessionUsage(db: Database.Database, sessionId: string, u: SessionUsage): void {
  const n = (x: unknown) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.floor(Number(x)) : 0);
  const cost = Number.isFinite(Number(u.cost)) && Number(u.cost) > 0 ? Number(u.cost) : 0;
  if (!n(u.input) && !n(u.output) && !n(u.reasoning) && !n(u.cacheRead) && !n(u.cacheWrite) && !cost) return;
  db.prepare(`UPDATE session SET tokens_input=tokens_input+?, tokens_output=tokens_output+?,
      tokens_reasoning=tokens_reasoning+?, tokens_cache_read=tokens_cache_read+?,
      tokens_cache_write=tokens_cache_write+?, cost=cost+?, time_updated=? WHERE id=?`)
    .run(n(u.input), n(u.output), n(u.reasoning), n(u.cacheRead), n(u.cacheWrite), cost, Date.now(), sessionId);
}

export function appendMessage(db: Database.Database, o: {
  id: string; sessionId: string; data: Record<string, unknown>;
  parts: Array<{ id: string; data: Record<string, unknown> }>;
  type?: string;
}) {
  const t = Date.now();
  const seq = nextSeq(db, o.sessionId);
  db.transaction(() => {
    db.prepare('INSERT INTO message (id,session_id,data,time_created,time_updated) VALUES (?,?,?,?,?)')
      .run(o.id, o.sessionId, JSON.stringify(o.data), t, t);
    const ins = db.prepare('INSERT INTO part (id,message_id,session_id,data,time_created,time_updated) VALUES (?,?,?,?,?,?)');
    for (const p of o.parts)
      ins.run(p.id, o.id, o.sessionId, JSON.stringify(p.data), t, t);
    db.prepare('INSERT INTO session_message (id,session_id,type,seq,data) VALUES (?,?,?,?,?)')
      .run(`ev-${seq}-${o.id}`, o.sessionId, o.type ?? 'message', seq,
           JSON.stringify({ messageId: o.id }));
  })();
  return seq;
}

/** 倒序分页（page 50）再 reverse，遇 compaction 点停止前溯；压缩只影响发送集合 */
export function loadHistory(db: Database.Database, sessionId: string, opts: {
  page?: number; keepId?: string;
} = {}): Array<{ id: string; data: any; parts: any[] }> {
  const page = opts.page ?? 50;
  const rows = db.prepare(
    `SELECT id,data,time_created FROM message WHERE session_id=?
     ORDER BY time_created DESC, id DESC LIMIT ?`).all(sessionId, page) as
    Array<{ id: string; data: string; time_created: number }>;
  const out: Array<{ id: string; data: any; parts: any[] }> = [];
  const completed = new Set<string>();
  const partsStmt = db.prepare('SELECT id,data FROM part WHERE message_id=? ORDER BY id');
  for (const r of rows) {
    const d = JSON.parse(r.data);
    const parts = (partsStmt.all(r.id) as Array<{ id: string; data: string }>)
      .map(p => ({ ...JSON.parse(p.data), id: p.id }));
    out.push({ id: r.id, data: d, parts });
    if (d.role === 'user' && completed.has(r.id) && parts.some(p => p.type === 'compaction')) break;
    if (d.role === 'assistant' && d.summary && d.finish && !d.error) completed.add(d.parentID);
  }
  out.reverse();
  if (opts.keepId) return out.filter(m => m.id >= opts.keepId!);
  return out;
}

/** 写入 compaction 边界：不删任何行，只标记 keepID */
export function writeCompaction(db: Database.Database, o: {
  id: string; sessionId: string; parentId: string; summary: string; keepId: string;
}) {
  const t = Date.now();
  return appendMessage(db, {
    id: o.id, sessionId: o.sessionId, type: 'compaction',
    data: { role: 'assistant', summary: true, finish: 'stop', parentID: o.parentId,
            time: { created: t }, tokens: {}, cost: 0 },
    parts: [
      { id: `${o.id}-p1`, data: { type: 'compaction', id: `${o.id}-p1`,
        sessionID: o.sessionId, messageID: o.id, auto: true, overflow: false } },
      { id: `${o.id}-p2`, data: { type: 'text', text: o.summary,
        metadata: { keepID: o.keepId } } },
    ],
  });
}

/** 主循环退出条件：lastAssistant.parentID === lastUser.id（PR #29480 改掉了 ID 字典序比较） */
export function loopDone(lastAssistant: { parentID?: string; finish?: string } | undefined,
                         lastUser: { id: string } | undefined,
                         maxSteps: number, steps: number): boolean {
  if (steps >= maxSteps) return true;                 // 有界步数：修复异常 finish 无限请求
  if (!lastAssistant || !lastUser) return false;
  return lastAssistant.parentID === lastUser.id
    && !['tool-calls', 'unknown'].includes(lastAssistant.finish ?? '');
}

/** resume / fork：fork 复制历史到新 session_id，原会话不变 */
export function fork(db: Database.Database, fromId: string, toId: string, projectId: string) {
  const s = db.prepare('SELECT * FROM session WHERE id=?').get(fromId) as any;
  if (!s) throw new Error(`fork failed: source session "${fromId}" not found`);
  if (db.prepare('SELECT 1 FROM session WHERE id=?').get(toId))
    throw new Error(`fork failed: target session "${toId}" already exists (pick another --to)`);
  createSession(db, { id: toId, projectId, slug: s.slug, directory: s.directory,
    title: `${s.title} (fork)`, version: s.version, parentId: fromId });
  const msgs = db.prepare('SELECT * FROM message WHERE session_id=? ORDER BY time_created,id').all(fromId) as any[];
  for (const m of msgs) {
    const nid = `f-${toId}-${m.id}`;
    appendMessage(db, { id: nid, sessionId: toId, data: JSON.parse(m.data),
      parts: (db.prepare('SELECT id,data FROM part WHERE message_id=?').all(m.id) as any[])
        .map(p => ({ id: `f-${p.id}`, data: JSON.parse(p.data) })) });
  }
  return toId;
}
