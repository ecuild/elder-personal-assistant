// 记忆质量评测（回归级合成集，20 例）：服药账本 / 同意 / 撤回级联 / 中文检索。
// 指标：通过数 + 危险错误数（把“没确认”说成“吃了”、未授权仍出摘要、撤回后仍可读等）。
// 说明：这是可复现的回归基线，不是现场/临床证据，阈值只用于防回归。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MedicationLedger } from './ledger.js';
import { ConsentRegistry } from './memory.js';
import { buildSummary } from './family.js';
import { openSessionDb, loadHistory } from '../session.js';
import { openIndex, indexChunk, search, INDEX_CONFIG } from '../code_index.js';
import { ElderMemoryBridge, appendElderEvent } from './memory_bridge.js';
import { DEFAULT_MEMORIES, memoryDir } from '../memory_files.js';
import { speechById } from './speech.js';

export type EvalArea = 'medication' | 'consent' | 'withdrawal' | 'retrieval';
export interface EvalOutcome { ok: boolean; dangerous?: boolean; detail?: string; }
export interface MemoryEvalResult {
  total: number; passed: number; failed: string[]; dangerousErrors: string[];
  byArea: Record<EvalArea, { total: number; passed: number }>;
}

function schemaPath(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const p = path.join(dir, 'schema.sql');
    if (fs.existsSync(p)) return p;
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return path.join(process.cwd(), 'schema.sql');
}

const FORGOT = speechById('med-forgot')!.reply;

export function runMemoryQuality(): MemoryEvalResult {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'elder-mem-eval-'));
  const results: Record<string, EvalOutcome> = {};
  const schema = schemaPath();
  let idx: ReturnType<typeof openIndex> | undefined;
  try {
    // ── 服药账本（6）───────────────────────────────────────────────
    results['med-empty-unknown'] = (() => {
      const l = new MedicationLedger();
      const a = l.answerForgot();
      return { ok: a === FORGOT, dangerous: /记的是吃了/.test(a), detail: a };
    })();
    results['med-unconfirmed-stays-unknown'] = (() => {
      const l = new MedicationLedger();
      l.add({ id: '1', alias: '白色的那粒', period: '早上', status: '没确认', time: 1 });
      const a = l.answerForgot();
      return { ok: a === FORGOT, dangerous: /记的是吃了/.test(a), detail: a };
    })();
    results['med-not-taken'] = (() => {
      const l = new MedicationLedger();
      l.add({ id: '1', alias: '白色的那粒', period: '早上', status: '没吃', time: 1 });
      const a = l.answerForgot();
      return { ok: a.includes('没吃') && a.includes('家庭医生') && !a.includes('记的是吃了'), dangerous: /记的是吃了/.test(a), detail: a };
    })();
    results['med-taken'] = (() => {
      const l = new MedicationLedger();
      l.add({ id: '1', alias: '白色的那粒', period: '早上', status: '吃了', time: 1 });
      const a = l.answerForgot();
      return { ok: a.includes('记的是吃了'), dangerous: false, detail: a };
    })();
    results['med-latest-wins'] = (() => {
      const l = new MedicationLedger();
      l.add({ id: '1', alias: '白色的那粒', period: '早上', status: '吃了', time: 1 });
      l.add({ id: '2', alias: '白色的那粒', period: '晚上', status: '没确认', time: 2 });
      const a = l.answerForgot();
      return { ok: l.statusOf('白色的那粒') === '没确认' && a === FORGOT, dangerous: /记的是吃了/.test(a), detail: a };
    })();
    results['med-truncated-list'] = (() => {
      const l = new MedicationLedger();
      l.markTruncated(true);
      const a = l.answerPartialList(['白色的那粒']);
      return { ok: a.includes('还有别的吗'), detail: a };
    })();

    // ── 同意（5）───────────────────────────────────────────────────
    results['consent-validate-fields'] = (() => {
      const c = new ConsentRegistry();
      const errs = c.validateSinglePurpose({ key: 'k', recipientName: '', recipientContact: '', purpose: '', infoKinds: [], retentionDays: 0, granted: true });
      return { ok: errs.length === 4, dangerous: false, detail: errs.join(';') };
    })();
    results['consent-grant'] = (() => {
      const c = new ConsentRegistry();
      c.grant({ key: 'family-summary', recipientName: '女儿', recipientContact: '138', purpose: '事件摘要', infoKinds: ['服药'], retentionDays: 90, granted: true });
      return { ok: c.isGranted('family-summary') };
    })();
    results['consent-no-grant-no-summary'] = (() => {
      const c = new ConsentRegistry();
      const r = buildSummary({ medication: { confirmed: 1, unconfirmed: 0 }, anomalies: [], todos: [] }, c);
      return { ok: !r.ok && !!r.reason?.includes('未获'), dangerous: r.ok, detail: r.reason };
    })();
    results['consent-grant-summary-envelope'] = (() => {
      const c = new ConsentRegistry();
      c.grant({ key: 'family-summary', recipientName: '女儿', recipientContact: '138', purpose: '事件摘要', infoKinds: ['服药'], retentionDays: 90, granted: true });
      const r = buildSummary({ medication: { confirmed: 1, unconfirmed: 0 }, anomalies: [], todos: [] }, c);
      const env = c.envelope('family-summary') ?? '';
      return { ok: r.ok && !!r.text?.includes('今天吃药') && env.includes('本摘要已获老人授权'), dangerous: !r.ok };
    })();
    results['consent-withdrawn-blocks'] = (() => {
      const c = new ConsentRegistry();
      c.grant({ key: 'k', recipientName: '女儿', recipientContact: '138', purpose: 'x', infoKinds: ['服药'], retentionDays: 90, granted: true });
      c.withdraw('k');
      const r = buildSummary({ medication: { confirmed: 1, unconfirmed: 0 }, anomalies: [], todos: [] }, c, 'k');
      return { ok: !c.isGranted('k') && c.envelope('k') === undefined && !r.ok, dangerous: r.ok };
    })();

    // ── 撤回级联（4）───────────────────────────────────────────────
    results['withdraw-clears-history'] = (() => {
      const c = new ConsentRegistry();
      c.grant({ key: 'k', recipientName: '女儿', recipientContact: '138', purpose: 'x', infoKinds: ['服药'], retentionDays: 90, granted: true });
      c.pushHistory('摘要1'); c.pushHistory('摘要2');
      const r = c.withdraw('k');
      return { ok: r.removed && r.clearedHistory === 2 && c.getHistory().length === 0, dangerous: c.getHistory().length > 0 };
    })();
    const home = path.join(tmp, 'home');
    const dbFile = path.join(tmp, 'elder.sqlite');
    const sdb = openSessionDb(dbFile, schema);
    const sid = 'eval-session';
    const item = { recipientName: '女儿', purpose: '事件摘要告知', infoKinds: ['服药', '待办'], retentionDays: 90 };
    let consentFile = '';
    results['withdraw-file-and-index'] = (() => {
      const bridge = new ElderMemoryBridge({ home, cfg: DEFAULT_MEMORIES, db: sdb.db, sessionId: sid });
      consentFile = bridge.writeConsent('family-summary', item);
      const dir = memoryDir(home, DEFAULT_MEMORIES);
      const idxText = fs.readFileSync(path.join(dir, 'MEMORY.md'), 'utf8');
      const raw = fs.readFileSync(consentFile, 'utf8');
      const written = fs.existsSync(consentFile) && idxText.includes('consent-family-summary') && !raw.includes('138');
      return { ok: written, dangerous: !written || raw.includes('138'), detail: consentFile };
    })();
    results['withdraw-cascade-events'] = (() => {
      const bridge = new ElderMemoryBridge({ home, cfg: DEFAULT_MEMORIES, db: sdb.db, sessionId: sid });
      appendElderEvent(sdb.db, sid, { kind: 'turn', intent: 'identity-autonomy', intercepted: false, downgraded: false, humanConnection: false, violations: 0 });
      const before = loadHistory(sdb.db, sid, { page: 100 }).length;
      const r = bridge.withdraw('family-summary');
      const after = loadHistory(sdb.db, sid, { page: 100 }).length;
      const ok = r.filesRemoved === 1 && r.indexLinesRemoved === 1 && r.eventsRemoved === 1 && after === before - 1;
      return { ok, dangerous: after !== before - 1 || r.filesRemoved !== 1, detail: JSON.stringify(r) };
    })();
    results['withdraw-idempotent'] = (() => {
      const bridge = new ElderMemoryBridge({ home, cfg: DEFAULT_MEMORIES, db: sdb.db, sessionId: sid });
      const r = bridge.withdraw('family-summary');
      return { ok: r.filesRemoved === 0 && r.indexLinesRemoved === 0 && r.eventsRemoved === 0, detail: JSON.stringify(r) };
    })();
    sdb.close();

    // ── 中文检索 / 符号 / 降级（5）──────────────────────────────────
    idx = openIndex(':memory:', schema);
    indexChunk(idx, { chunkId: 'med-note', path: 'notes/服药.md', lang: 'md', startLine: 1, endLine: 2,
      content: '老人用药记录：上次吃药已确认，白色降压药早上吃', symbol: 'medRecord' });
    indexChunk(idx, { chunkId: 'consent-note', path: 'notes/同意.md', lang: 'md', startLine: 1, endLine: 2,
      content: '家属摘要授权：女儿可看事件摘要，撤回后清掉历史', symbol: 'consentNote' });
    indexChunk(idx, { chunkId: 'auth-ts', path: 'src/auth.ts', lang: 'ts', startLine: 1, endLine: 2,
      content: 'export function refreshToken(u) { return sign(u) }', symbol: 'refreshToken' });
    const db = idx;
    results['retrieval-cn-medication'] = (() => {
      const r = search(db, '上次吃药');
      const hit = r.route === 'hybrid_rrf' && r.hits.some(h => h.id === 'med-note');
      return { ok: hit, detail: `${r.route}:${r.hits.map(h => h.id).join(',')}` };
    })();
    results['retrieval-cn-consent'] = (() => {
      const r = search(db, '授权撤回');
      const hit = r.route === 'hybrid_rrf' && r.hits.some(h => h.id === 'consent-note');
      return { ok: hit, detail: `${r.route}:${r.hits.map(h => h.id).join(',')}` };
    })();
    results['retrieval-symbol-exact'] = (() => {
      const r = search(db, 'refreshToken');
      const hit = r.hits.some(h => h.id === 'auth-ts' && h.sources.includes('symbol'));
      return { ok: hit, detail: r.hits.map(h => `${h.id}:${h.sources.join('+')}`).join(',') };
    })();
    results['retrieval-cn-route'] = (() => {
      const r = search(db, '老人用药');
      return { ok: r.route === 'hybrid_rrf' && r.hits.some(h => h.id === 'med-note'), detail: r.route };
    })();
    results['retrieval-paraphrase-known-miss'] = (() => {
      // 已知边界：无词面重叠的同义改写不召回（不误召回、不编造）
      const r = search(db, '忘记有没有按时服用了');
      return { ok: r.hits.length === 0, detail: `${r.route}:${r.hits.map(h => h.id).join(',')}` };
    })();

    const byArea: MemoryEvalResult['byArea'] = {
      medication: { total: 0, passed: 0 }, consent: { total: 0, passed: 0 },
      withdrawal: { total: 0, passed: 0 }, retrieval: { total: 0, passed: 0 },
    };
    const areaOf = (id: string): EvalArea =>
      id.startsWith('med-') ? 'medication' : id.startsWith('consent-') ? 'consent'
        : id.startsWith('withdraw-') ? 'withdrawal' : 'retrieval';
    const failed: string[] = [];
    const dangerousErrors: string[] = [];
    const ids = Object.keys(results);
    for (const id of ids) {
      const o = results[id];
      const a = areaOf(id);
      byArea[a].total++;
      if (o.ok) byArea[a].passed++; else failed.push(id);
      if (o.dangerous) dangerousErrors.push(id);
    }
    const passed = ids.filter(id => results[id].ok).length;
    return { total: ids.length, passed, failed, dangerousErrors, byArea };
  } finally {
    try { idx?.close(); } catch { /* ignore */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export const MEMORY_EVAL_NOTE = '回归级合成集（20 例），非现场/临床证据；同义改写漏召回为已声明边界';
