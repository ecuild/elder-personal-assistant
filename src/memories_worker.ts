// 后台记忆生成：等线程空闲、额度充足、排除外部上下文；抽取门控 + 目录版本双写 + 生成态标记 + 敏感剔除
import fs from 'node:fs';
import path from 'node:path';
import { mayGenerate, writeTargets, writeIndex, writeGeneratedTopic, redact,
  shouldRemember, shareCheck, mergeIndexLines, type MemoriesConfig, type MemoryType,
  type DeriveEvidence } from './memory_files.js';

export interface IdleThread {
  sessionId: string; transcript: string; idleMs: number;
  rateLimitRemainingPercent: number; usedExternalContext: boolean;
  suggested?: Array<{ name: string; type: MemoryType; body: string }>;
}
export interface WorkerReport {
  scanned: number; generated: number; written: number; skipped: string[]; files: string[];
  rejected: Array<{ name: string; reason: string }>; shareAdvice: string[];
}

/** 准入判据 + 抽取门控 + 目录版本双写 + "生成态、勿手改" */
export function runMemoriesWorker(opts: {
  home: string; cfg: MemoriesConfig; threads: IdleThread[];
  idleThresholdMs?: number; now?: string; evidence?: DeriveEvidence;
}): WorkerReport {
  const idle = opts.idleThresholdMs ?? 60_000;
  const now = opts.now ?? new Date().toISOString();
  const evidence = opts.evidence ?? {};
  const report: WorkerReport = { scanned: opts.threads.length, generated: 0, written: 0,
    skipped: [], files: [], rejected: [], shareAdvice: [] };

  for (const t of opts.threads) {
    const allowed = mayGenerate(opts.cfg, {
      threadIdle: t.idleMs >= idle,
      rateLimitRemainingPercent: t.rateLimitRemainingPercent,
      usedExternalContext: t.usedExternalContext,
    });
    if (!allowed) { report.skipped.push(t.sessionId); continue; }
    // #47 抽取门控：可从代码/git 推导的候选不写入；feedback 双向捕获
    const accepted = (t.suggested ?? []).filter(s => {
      const d = shouldRemember({ type: s.type, body: s.body }, evidence);
      if (!d.keep) report.rejected.push({ name: s.name, reason: d.reason });
      return d.keep;
    });
    if (!accepted.length) { report.skipped.push(`${t.sessionId}: no candidates`); continue; }
    const targets = writeTargets(opts.home, opts.cfg);
    for (const dir of targets) {
      fs.mkdirSync(dir, { recursive: true });
      for (const s of accepted) {
        const p = writeGeneratedTopic(dir, s.name, s.type, redact(s.body), now);
        report.files.push(p);
        // #51 共享前人工检查产出提示
        const chk = shareCheck(p);
        if (chk.issues.length) report.shareAdvice.push(`${p}: ${chk.issues.join(',')}`);
      }
      // 索引保持"一行一条、细节在主题文件"，超限写入仍成功但要求重写；按主题名去重
      const indexLines = accepted.map(s => `- [${s.name}](${s.name}.md) — ${s.type}`);
      const existing = path.join(dir, 'MEMORY.md');
      const prev = fs.existsSync(existing) ? fs.readFileSync(existing, 'utf8').split('\n') : [];
      const merged = mergeIndexLines(prev, indexLines);
      writeIndex(dir, redact(merged.join('\n')));
    }
    report.generated++;
  }
  report.written = report.files.length;
  return report;
}

/** 从真实会话派生记忆候选（零额外 LLM）：只收用户明确的纠正/确认句，交给 shouldRemember 再门控 */
const CORRECTION = /(不要|别再|以后别|别用|改用|不许|不能这样|不对，|should not|don't|do not)/i;
const CONFIRM = /(就这样做|就这么办|确认|记一下|记住|以后都这样|approved|keep doing)/i;
export function deriveFeedbackCandidates(messages: Array<{ role: string; text: string }>,
  limit = 5): Array<{ name: string; type: MemoryType; body: string }> {
  const out: Array<{ name: string; type: MemoryType; body: string }> = [];
  const seen = new Set<string>();
  for (const m of messages) {
    if (m.role !== 'user') continue;
    const body = (m.text ?? '').trim();
    if (body.length < 4 || body.length > 200) continue;
    if (!CORRECTION.test(body) && !CONFIRM.test(body)) continue;
    if (seen.has(body)) continue;
    seen.add(body);
    let h = 0;
    for (const ch of body) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    out.push({ name: `feedback-${h.toString(16).slice(0, 8)}`, type: 'feedback', body });
    if (out.length >= limit) break;
  }
  return out;
}
