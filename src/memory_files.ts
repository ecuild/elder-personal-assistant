// auto memory：Claude Code 官方规格（索引+主题文件）+ Codex 官方节流语义（延迟生成、额度跳过、目录版本）
// 成熟轮子：Markdown 文件 + YAML frontmatter + 目录版本 + 双写。无数据库、无向量。
import fs from 'node:fs';
import path from 'node:path';

export const INDEX_LIMIT = { lines: 200, bytes: 25 * 1024 };
export const CLAUDE_MD_MAX = 4 * 1024 * 1024;     // 超过 4 MiB 直接跳过、一点不加载
export type MemoryType = 'user' | 'feedback' | 'project' | 'reference';

/** 只记无法从代码或 git 历史推导的东西；feedback 同时捕获纠正与确认 */
export const MEMORY_GUIDE: Record<MemoryType, string> = {
  user: '角色/专长/工作偏好',
  feedback: '用户给的更正，以及用户确认过的方法（双向捕获）',
  project: '进行中工作、截止日期、无法从代码或 git 历史推导的决策',
  reference: '项目外去哪里找信息（issue tracker、dashboard）',
};

export interface TopicFile { path: string; type: MemoryType; modified: string; body: string; }

/** MEMORY.md 前 200 行或前 25KB（先到者为准）在会话开始时加载 */
export function loadIndex(dir: string): { content: string; truncated: boolean } {
  const p = path.join(dir, 'MEMORY.md');
  try {
    const full = fs.readFileSync(p, 'utf8');
    const byLines = full.split('\n').slice(0, INDEX_LIMIT.lines).join('\n');
    const buf = Buffer.from(byLines, 'utf8');
    const content = buf.length > INDEX_LIMIT.bytes
      ? buf.subarray(0, INDEX_LIMIT.bytes).toString('utf8') : byLines;
    return { content, truncated: content.length < full.length };
  } catch { return { content: '', truncated: false }; }
}

/** 索引超限时写入仍成功，但返回错误要求重写（下次加载会丢弃超出部分） */
export function writeIndex(dir: string, content: string): { ok: boolean; error?: string } {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'MEMORY.md'), content, 'utf8');
  const lines = content.split('\n').length;
  const bytes = Buffer.byteLength(content, 'utf8');
  if (lines > INDEX_LIMIT.lines || bytes > INDEX_LIMIT.bytes)
    return { ok: true, error: 'index over limit: rewrite required, overflow dropped on next load' };
  return { ok: true };
}

/** 合并索引行：按主题名 `- [name](...)` 去重（后写覆盖先写），避免重复候选刷出重复行 */
export function mergeIndexLines(prev: string[], next: string[]): string[] {
  const keyOf = (line: string) => {
    const m = line.match(/^- \[([^\]]+)\]/);
    return m ? m[1] : line;
  };
  const order: string[] = [];
  const map = new Map<string, string>();
  for (const line of [...prev, ...next]) {
    const l = line.trim();
    if (!l) continue;
    const k = keyOf(l);
    if (!map.has(k)) order.push(k);
    map.set(k, l);
  }
  return order.map(k => map.get(k)!);
}

/** frontmatter 官方确认字段：type、modified（ISO 8601）。name/description 可用但未获官方确认 */
export function readTopic(p: string): TopicFile {
  const raw = fs.readFileSync(p, 'utf8');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const f: Record<string, string> = {};
  if (m) for (const line of m[1].split('\n')) {
    const i = line.indexOf(':'); if (i > 0) f[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { path: p, type: (f.type ?? 'project') as MemoryType,
    modified: f.modified ?? '', body: (m ? m[2] : raw).trim() };
}
export function writeTopic(dir: string, name: string, type: MemoryType, body: string, now = new Date().toISOString()) {
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, name.endsWith('.md') ? name : `${name}.md`);
  fs.writeFileSync(p, `---\ntype: ${type}\nmodified: ${now}\n---\n\n${body}\n`, 'utf8');
  return p;
}

/** 主题文件启动时不加载，需要时才用常规文件工具按需读取 */
export function readTopicOnDemand(dir: string, name: string): TopicFile | undefined {
  try { return readTopic(path.join(dir, name)); } catch { return undefined; }
}

/**
 * Codex 节流：记忆生成等线程空闲足够久才做；剩余额度低于阈值则跳过；
 * disable_on_external_context 时把含 MCP/网络搜索/工具搜索的线程排除出生成。
 */
export interface MemoriesConfig {
  generate_memories: boolean; use_memories: boolean;
  disable_on_external_context: boolean;
  min_rate_limit_remaining_percent: number;
  version: 'v1' | 'v2'; dual_write: boolean;
}
export const DEFAULT_MEMORIES: MemoriesConfig = {
  generate_memories: true, use_memories: true, disable_on_external_context: false,
  min_rate_limit_remaining_percent: 20, version: 'v2', dual_write: false,
};
export function memoryDir(home: string, cfg: MemoriesConfig): string {
  const name = cfg.version === 'v2' ? 'memories_v2' : 'memories';
  const legacy = path.join(home, 'memories');
  // 新建主目录默认 v2；若 memories/ 已存在则继续用它
  if (cfg.version === 'v2' && fs.existsSync(legacy)) return legacy;
  return path.join(home, name);
}
export function mayGenerate(cfg: MemoriesConfig, s: {
  threadIdle: boolean; rateLimitRemainingPercent: number; usedExternalContext: boolean;
}): boolean {
  if (!cfg.generate_memories) return false;
  if (!s.threadIdle) return false;                        // 不打断仍在进行的工作
  if (s.rateLimitRemainingPercent < cfg.min_rate_limit_remaining_percent) return false;
  if (cfg.disable_on_external_context && s.usedExternalContext) return false;
  return true;
}
/** 迁移期：从 memories/ 读，向两个目录写 */
export function writeTargets(home: string, cfg: MemoriesConfig): string[] {
  if (!cfg.dual_write) return [memoryDir(home, cfg)];
  return [path.join(home, 'memories'), path.join(home, 'memories_v2')];
}

/** 会话清理周期排除记忆目录；记忆只随人写或 agent 编辑而变 */
export function cleanupSessionLogs(home: string, days: number, now = Date.now()): string[] {
  const out: string[] = [];
  const sess = path.join(home, 'sessions');
  const cutoff = now - days * 86400_000;
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (p.includes('memories')) continue;           // 排除记忆目录
      if (e.isDirectory()) walk(p);
      else if (fs.statSync(p).mtimeMs < cutoff) { fs.unlinkSync(p); out.push(p); }
    }
  };
  walk(sess);
  return out;
}

/** 子代理不继承主对话 auto memory，fork 例外；子代理自有记忆用独立目录 */
export function memoryDirFor(subject: 'primary' | 'subagent' | 'fork', home: string,
                             cfg: MemoriesConfig, subagentId?: string): string {
  if (subject === 'subagent' && subagentId) return path.join(home, 'memories', 'subagents', subagentId);
  return memoryDir(home, cfg);
}

/**
 * #47 抽取门控：只记无法从代码或 git 历史推导的东西。
 * 候选 body 若在仓库文本或 git log 中可查到 → 拒绝（可从源码重建）。
 * feedback 双向捕获：既记纠正（"不要…"）也记确认（"就这样做"）。
 */
export interface DeriveEvidence { repoText?: string; gitLog?: string; }
export function shouldRemember(candidate: { type: MemoryType; body: string },
                               evidence: DeriveEvidence = {}): { keep: boolean; reason: string } {
  const b = candidate.body.trim();
  if (!b) return { keep: false, reason: 'empty' };
  if (candidate.type === 'feedback') {
    // 双向捕获：纠正与确认都进记忆，且这类内容本来就不在代码里
    if (/(不要|别|不应|禁止|改用|instead|don't|do not|就这样做|确认|approved|keep doing|正确)/i.test(b))
      return { keep: true, reason: 'feedback: correction or confirmation' };
    return { keep: false, reason: 'feedback: neither correction nor confirmation' };
  }
  const probe = (s?: string) => !!s && b.length >= 8 && s.includes(b);
  if (probe(evidence.repoText)) return { keep: false, reason: 'derivable from repo text' };
  if (probe(evidence.gitLog)) return { keep: false, reason: 'derivable from git history' };
  return { keep: true, reason: 'not derivable from code or git history' };
}

/** #51 生成态、勿手改：写入时带 marker + 内容哈希；运行时可检测手改 */
export const GENERATED_MARKER = '<!-- generated-state: do not edit by hand -->';
export function generatedStamp(body: string): string {
  // 用与主题文件一致的简单哈希，写在 marker 行里
  let h = 0; for (const c of body) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `${GENERATED_MARKER}\n<!-- stamp: ${h.toString(16)} -->`;
}
export function writeGeneratedTopic(dir: string, name: string, type: MemoryType,
  body: string, now = new Date().toISOString()): string {
  return writeTopic(dir, name, type, `${generatedStamp(body)}\n\n${body}`, now);
}
/** 返回"手改 / 缺 marker / 完整"三态，供共享前人工检查调用 */
export function verifyGenerated(p: string): 'ok' | 'missing_marker' | 'hand_edited' {
  try {
    const t = readTopic(p);
    if (!t.body.includes(GENERATED_MARKER)) return 'missing_marker';
    const body = t.body.split(GENERATED_MARKER)[1]?.replace(/^[\s\S]*?-->\s*/, '').trim() ?? '';
    return t.body.includes(generatedStamp(body).split('\n')[1]) ? 'ok' : 'hand_edited';
  } catch { return 'missing_marker'; }
}
/** 共享前检查：敏感串扫描 + 手改检测 + 提示人工复核 */
export function shareCheck(p: string): { safe: boolean; issues: string[]; advice: string } {
  const issues: string[] = [];
  let raw = ''; try { raw = fs.readFileSync(p, 'utf8'); } catch { issues.push('unreadable'); }
  if (/sk-[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(raw)) issues.push('sensitive pattern');
  const g = verifyGenerated(p);
  if (g !== 'ok') issues.push(`generated state: ${g}`);
  return { safe: issues.length === 0, issues,
    advice: issues.length ? 'review manually before sharing' : 'human review recommended before sharing' };
}

/** 产物定位：生成态、勿手改；含敏感数据剔除；共享前人工检查 */
export function redact(s: string): string {
  return s.replace(/sk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED]')
    .replace(/[a-z]+:\/\/[^:\s]+:[^@\s]+@/gi, '[REDACTED]@');
}
