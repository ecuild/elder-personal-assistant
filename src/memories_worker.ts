// 后台记忆生成：等线程空闲、额度充足、排除外部上下文；抽取门控 + 目录版本双写 + 生成态标记 + 敏感剔除
import fs from 'node:fs';
import path from 'node:path';
import { mayGenerate, writeTargets, writeIndex, writeGeneratedTopic, redact,
  shouldRemember, shareCheck, type MemoriesConfig, type MemoryType,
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
      // 索引保持"一行一条、细节在主题文件"，超限写入仍成功但要求重写
      const indexLines = accepted.map(s => `- [${s.name}](${s.name}.md) — ${s.type}`);
      const existing = path.join(dir, 'MEMORY.md');
      const prev = fs.existsSync(existing) ? fs.readFileSync(existing, 'utf8').split('\n') : [];
      const merged = [...prev, ...indexLines].filter(Boolean);
      writeIndex(dir, redact(merged.join('\n')));
    }
    report.generated++;
  }
  report.written = report.files.length;
  return report;
}
