// 老人层 ↔ 底座记忆 接线：
// 1) 结构化会话事件落底座 SQLite（零采集：只存白名单字段，绝不存对话/回复原文）；
// 2) 同意元数据写 auto memory 主题文件（不写联系方式，含生成态标记与脱敏）；
// 3) 撤回级联：删同意主题文件 + 索引行 + 底座里带 consentKey 的事件行 + 内存 history。
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { appendMessage, ensureProject, createSession } from '../session.js';
import { memoryDir, writeGeneratedTopic, writeIndex, mergeIndexLines, redact,
  type MemoriesConfig } from '../memory_files.js';
import type { ConsentItem, MedRecord } from './types.js';
import type { ConsentRegistry } from './memory.js';
import type { ElderMemorySink, ElderTurnEvent } from './session.js';

export interface ElderEventInput {
  kind: 'turn' | 'consent' | 'withdraw' | 'state';
  intent?: string;
  intercepted?: boolean;
  downgraded?: boolean;
  humanConnection?: boolean;
  violations?: number;
  turns?: number;
  consentKey?: string;
  ts?: number;
}
const EVENT_KEYS: Array<keyof ElderEventInput> = ['kind', 'intent', 'intercepted', 'downgraded',
  'humanConnection', 'violations', 'turns', 'consentKey', 'ts'];

/** 白名单拷贝：调用方多传了 input/say 之类字段也不会落盘（零采集） */
function sanitizeEvent(e: ElderEventInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of EVENT_KEYS) if (e[k] !== undefined) out[k] = e[k];
  out.kind = e.kind;
  out.ts = e.ts ?? Date.now();
  return out;
}

/** 追加一条结构化老人事件到 base session SQLite；返回 seq */
export function appendElderEvent(db: Database.Database, sessionId: string,
  event: ElderEventInput, cwd = process.cwd()): number {
  ensureProject(db, 'elder', cwd);
  try {
    createSession(db, { id: sessionId, projectId: 'elder', slug: sessionId,
      directory: cwd, title: 'elder', version: '2' });
  } catch { /* 已存在 */ }
  const data = sanitizeEvent(event);
  const id = `elder-${sessionId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return appendMessage(db, {
    id, sessionId, type: 'elder_event',
    data: { role: 'event', elderEvent: true, ...data },
    parts: [{ id: `${id}-p`, data: { type: 'elder_event', ...data } }],
  });
}

export function safeConsentKey(key: string): string { return key.replace(/[^a-zA-Z0-9_-]+/g, '_'); }
export function consentTopicName(key: string): string { return `consent-${safeConsentKey(key)}`; }

function readIndexLines(dir: string): string[] {
  try { return fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8').split('\n').filter(Boolean); }
  catch { return []; }
}
function writeIndexLines(dir: string, lines: string[]) {
  writeIndex(dir, redact(lines.join('\n')));
}

/** 写同意主题文件（最小化：不写 recipientContact），并去重更新 MEMORY.md 索引 */
export function writeConsentTopic(home: string, cfg: MemoriesConfig, key: string,
  item: Pick<ConsentItem, 'recipientName' | 'purpose' | 'infoKinds' | 'retentionDays'>): string {
  const dir = memoryDir(home, cfg);
  const name = consentTopicName(key);
  const body = [
    `consentKey: ${key}`,
    `recipientName: ${item.recipientName}`,
    `purpose: ${item.purpose}`,
    `infoKinds: ${item.infoKinds.join('、')}`,
    `retentionDays: ${item.retentionDays}`,
  ].join('\n');
  const p = writeGeneratedTopic(dir, name, 'project', redact(body));
  const merged = mergeIndexLines(readIndexLines(dir), [`- [${name}](${name}.md) — consent`]);
  writeIndexLines(dir, merged);
  return p;
}

export interface ElderStateSummary {
  turns: number;
  budget?: { count: number; cap: number };
  timer?: { accumulatedMs: number };
  ledger?: { records: MedRecord[]; truncated: boolean };
}

/** 结构化状态摘要写入记忆目录（只含计数 / 账本结构化字段，不含对话原文） */
export function writeElderStateTopic(home: string, cfg: MemoriesConfig, s: ElderStateSummary): string {
  const dir = memoryDir(home, cfg);
  const name = 'elder-state';
  const lines = [`turns: ${s.turns}`];
  if (s.budget) lines.push(`budget: ${s.budget.count}/${s.budget.cap}`);
  if (s.timer) lines.push(`continuousUseMs: ${s.timer.accumulatedMs}`);
  if (s.ledger) {
    lines.push(`ledger.truncated: ${s.ledger.truncated}`);
    for (const r of s.ledger.records) lines.push(`med: ${r.alias} | ${r.period} | ${r.status}`);
  }
  const p = writeGeneratedTopic(dir, name, 'project', redact(lines.join('\n')));
  const merged = mergeIndexLines(readIndexLines(dir), [`- [${name}](${name}.md) — project`]);
  writeIndexLines(dir, merged);
  return p;
}

export interface WithdrawCascadeResult {
  filesRemoved: number;
  indexLinesRemoved: number;
  eventsRemoved: number;
  historyCleared: number;
}

/** 撤回级联：同意消失时，文件、索引、底座事件行、内存 history 一起清掉 */
export function withdrawConsentCascade(o: {
  home: string; cfg: MemoriesConfig; key: string;
  db?: Database.Database; sessionId?: string; consent?: ConsentRegistry;
}): WithdrawCascadeResult {
  const dir = memoryDir(o.home, o.cfg);
  const name = consentTopicName(o.key);
  const file = path.join(dir, `${name}.md`);
  let filesRemoved = 0;
  if (fs.existsSync(file)) { fs.unlinkSync(file); filesRemoved++; }
  const prev = readIndexLines(dir);
  const kept = prev.filter(l => !l.includes(`(${name}.md)`));
  const indexLinesRemoved = prev.length - kept.length;
  if (indexLinesRemoved) writeIndexLines(dir, kept);

  let eventsRemoved = 0;
  if (o.db && o.sessionId) {
    const rows = o.db.prepare(`SELECT m.id AS id, m.data AS mdata, p.data AS pdata
      FROM message m JOIN part p ON p.message_id = m.id WHERE m.session_id=?`)
      .all(o.sessionId) as Array<{ id: string; mdata: string; pdata: string }>;
    const ids = new Set<string>();
    for (const r of rows) {
      let pd: any; let md: any;
      try { pd = JSON.parse(r.pdata); md = JSON.parse(r.mdata); } catch { continue; }
      if (!md?.elderEvent && pd?.type !== 'elder_event') continue;
      if (pd?.consentKey !== o.key && md?.consentKey !== o.key) continue;
      ids.add(r.id);
    }
    if (ids.size) {
      const db = o.db;
      db.transaction(() => {
        const delPart = db.prepare('DELETE FROM part WHERE message_id=?');
        const delMsg = db.prepare('DELETE FROM message WHERE id=?');
        for (const id of ids) { delPart.run(id); delMsg.run(id); }
        const evRows = db.prepare('SELECT id, data FROM session_message WHERE session_id=?')
          .all(o.sessionId) as Array<{ id: string; data: string }>;
        const delEv = db.prepare('DELETE FROM session_message WHERE id=?');
        for (const ev of evRows) {
          try { const d = JSON.parse(ev.data); if (ids.has(d.messageId)) delEv.run(ev.id); } catch { /* ignore */ }
        }
      })();
      eventsRemoved = ids.size;
    }
  }
  let historyCleared = 0;
  if (o.consent) historyCleared = o.consent.withdraw(o.key).clearedHistory;
  return { filesRemoved, indexLinesRemoved, eventsRemoved, historyCleared };
}

export interface ElderBridgeOptions {
  home: string;
  cfg: MemoriesConfig;
  db?: Database.Database;
  sessionId?: string;
  cwd?: string;
}

/** ElderSession 的 memory sink + 同意/状态/撤回入口；不存对话原文 */
export class ElderMemoryBridge implements ElderMemorySink {
  readonly sessionId: string;
  constructor(readonly opts: ElderBridgeOptions) {
    this.sessionId = opts.sessionId ?? 'elder';
  }
  onTurn(e: ElderTurnEvent): void {
    if (!this.opts.db) return;
    appendElderEvent(this.opts.db, this.sessionId, {
      kind: 'turn', intent: e.intent, intercepted: e.intercepted, downgraded: e.downgraded,
      humanConnection: e.humanConnection, violations: e.violations, turns: e.turns,
    }, this.opts.cwd);
  }
  writeConsent(key: string,
    item: Pick<ConsentItem, 'recipientName' | 'purpose' | 'infoKinds' | 'retentionDays'>): string {
    const p = writeConsentTopic(this.opts.home, this.opts.cfg, key, item);
    if (this.opts.db) {
      appendElderEvent(this.opts.db, this.sessionId, { kind: 'consent', consentKey: key }, this.opts.cwd);
    }
    return p;
  }
  withdraw(key: string, consent?: ConsentRegistry): WithdrawCascadeResult {
    return withdrawConsentCascade({ home: this.opts.home, cfg: this.opts.cfg, key,
      db: this.opts.db, sessionId: this.sessionId, consent });
  }
  writeState(s: ElderStateSummary): string {
    return writeElderStateTopic(this.opts.home, this.opts.cfg, s);
  }
}
