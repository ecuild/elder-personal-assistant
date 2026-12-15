// AGENTS.md 指令链：Codex 官方规则 + OpenCode V2 指令组装/热更新状态机/惰性嵌套发现
// 成熟轮子：文件系统、Markdown、路径解析。无 embedding、无索引。
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_FALLBACK_NAMES = [
  'AGENTS.override.md', 'AGENTS.md', 'TEAM_GUIDE.md', '.agents.md',
];
export const DEFAULT_MAX_BYTES = 32 * 1024;   // Codex project_doc_max_bytes 默认 32 KiB

export interface InstructionSource { path: string; content: string; bytes: number; layer: string; }
export interface InstructionChain { sources: InstructionSource[]; merged: string; truncated: boolean; }

/** symlink 归一：同目录两文件用 symlink 只加载一次 */
export function realKey(p: string): string {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

/**
 * 每层目录最多选一个文件，查找序 AGENTS.override.md → AGENTS.md → 备用名。
 * 列表外的文件名一律忽略；空文件跳过。
 */
export function pickInDir(dir: string, names = DEFAULT_FALLBACK_NAMES): string | undefined {
  for (const n of names) {
    const p = path.join(dir, n);
    try {
      if (!fs.statSync(p).isFile()) continue;
      const s = fs.readFileSync(p, 'utf8');
      if (s.trim().length > 0) return p;
    } catch { /* 不存在或读失败：继续下一个候选名 */ }
  }
  return undefined;
}

/** 全局层：CODEX_HOME 内 override 优先，否则 AGENTS.md，只用第一个非空文件 */
export function globalInstruction(codexHome: string, names = DEFAULT_FALLBACK_NAMES) {
  return pickInDir(codexHome, names);
}

/** 从 git 根逐级到 cwd；找不到根时只查 cwd */
export function projectDirs(cwd: string, gitRoot?: string): string[] {
  if (!gitRoot) return [cwd];
  const rel = path.relative(gitRoot, cwd);
  const out = [gitRoot];
  let cur = gitRoot;
  for (const seg of rel.split(path.sep).filter(Boolean)) { cur = path.join(cur, seg); out.push(cur); }
  return out;
}

/** 根到叶拼接、空行分隔，越近越靠后（可覆盖前者）；达到 maxBytes 即停止添加后续文件 */
export function buildChain(opts: {
  codexHome: string; cwd: string; gitRoot?: string;
  names?: string[]; maxBytes?: number;
  instructionsConfig?: string[];   // OpenCode `instructions` 数组，排在 AGENTS.md 之后按数组序
  disableProjectConfig?: boolean;  // OPENCODE_DISABLE_PROJECT_CONFIG
  disableClaudePrompt?: boolean;   // OPENCODE_DISABLE_CLAUDE_CODE_PROMPT
  disableClaude?: boolean;         // OPENCODE_DISABLE_CLAUDE_CODE（连带 .claude skills）
}): InstructionChain {
  const names = opts.names ?? DEFAULT_FALLBACK_NAMES;
  const max = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const srcs: InstructionSource[] = [];
  const seen = new Set<string>();
  let bytes = 0, truncated = false;
  const add = (p: string, layer: string) => {
    const key = realKey(p);                    // symlink 只加载一次
    if (seen.has(key)) return true;
    const content = fs.readFileSync(p, 'utf8');
    const b = Buffer.byteLength(content, 'utf8');
    if (bytes + b > max) { truncated = true; return false; }  // 硬截断：静默不进上下文
    seen.add(key);
    srcs.push({ path: p, content, bytes: b, layer }); bytes += b; return true;
  };
  // 全局层：无全局 AGENTS.md 时回退 ~/.claude/CLAUDE.md
  const g = globalInstruction(opts.codexHome, names);
  if (g) add(g, 'global');
  else if (!opts.disableClaudePrompt && !opts.disableClaude) {
    const claude = path.join(opts.codexHome, '..', '.claude', 'CLAUDE.md');
    try { if (fs.statSync(claude).isFile()) add(claude, 'global-claude-fallback'); } catch { /* 无 */ }
  }
  if (!opts.disableProjectConfig) {
    for (const d of projectDirs(opts.cwd, opts.gitRoot)) {
      const p = pickInDir(d, names)
        ?? (!opts.disableClaudePrompt && !opts.disableClaude ? claudeFallback(d, names) : undefined);
      if (p && !add(p, 'project')) { truncated = true; break; }
    }
  }
  for (const i of opts.instructionsConfig ?? []) {
    try { if (!add(path.resolve(i), 'instructions')) { truncated = true; break; } } catch { /* 缺失跳过 */ }
  }
  return { sources: srcs, merged: srcs.map(s => s.content).join('\n\n'), truncated };
}

/** OpenCode V2 初始指令六层组装顺序（合并而非覆盖） */
export const INIT_ORDER = [
  'agent_or_provider_system_prompt',
  'code_mode_tool_guidance',
  'mcp_reference_skill_guidance',
  'agents_md_then_instructions_config',
  'date_and_environment_context',
  'session_level_instruction_items',
] as const;

/** 六层组装：按官方顺序把六段内容合并进 system prefix（内容特权，不向客户端暴露） */
export function assembleInitialInstruction(layers: Partial<Record<typeof INIT_ORDER[number], string>>): string {
  return INIT_ORDER.map(k => layers[k]).filter(Boolean).join('\n\n');
}

/**
 * 惰性发现嵌套指令：读文件/列目录时加载目标与工作区之间的 AGENTS.md，
 * nearest-first 去重；若条目曾被 compaction 或 revert 移除则允许重新加载。
 */
export class NestedDiscovery {
  private loaded = new Map<string, string>();   // realKey → content
  private removed = new Set<string>();          // 曾被 compaction/revert 移除
  constructor(private workspaceRoot: string, private names = DEFAULT_FALLBACK_NAMES) {}

  /** 返回本次新加载的内容（nearest-first，即离目标最近的先返回） */
  discover(target: string): Array<{ path: string; content: string }> {
    const abs = path.resolve(target);
    const rel = path.relative(this.workspaceRoot, abs);
    if (rel.startsWith('..')) return [];
    const dirs: string[] = [this.workspaceRoot];   // 目标与工作区之间，含工作区根
    let cur = this.workspaceRoot;
    for (const seg of rel.split(path.sep).filter(Boolean)) { cur = path.join(cur, seg); dirs.push(cur); }
    dirs.reverse();                                    // nearest-first
    const out: Array<{ path: string; content: string }> = [];
    for (const d of dirs) {
      if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) continue;
      const p = pickInDir(d, this.names) ?? claudeFallback(d, this.names);
      if (!p) continue;
      const key = realKey(p);
      if (this.loaded.has(key) && !this.removed.has(key)) continue;   // 去重
      const content = fs.readFileSync(p, 'utf8');
      this.loaded.set(key, content);
      this.removed.delete(key);                        // 移除过 → 允许重新加载
      out.push({ path: p, content });
    }
    return out;
  }
  markRemovedByCompactionOrRevert(sources: string[]) {
    for (const s of sources) this.removed.add(realKey(s));
  }
  get knownSources() { return [...this.loaded.keys()]; }
}

/**
 * 运行时热更新状态机（OpenCode 官方）：
 * 编辑 → 下次请求前插入 instruction update；全删 → 告知不再适用；
 * 临时读取失败 → 保留最后已知指令，不视为删除；revert → 清空并重载；
 * 嵌套文件加载后不自动检测编辑。客户端只可见来源变化，不可见内容。
 */
export type InstructionEvent =
  | { kind: 'edited'; source: string }
  | { kind: 'all_removed' }
  | { kind: 'read_failed'; source: string }
  | { kind: 'session_moved' }
  | { kind: 'revert' }
  | { kind: 'nested_loaded'; source: string }
  | { kind: 'compaction_or_revert_removed'; source: string };

export class InstructionState {
  private known = new Map<string, string>();
  private pending: string[] = [];
  private applicable = true;
  constructor(initial: InstructionChain) {
    for (const s of initial.sources) this.known.set(s.path, s.content);
  }
  on(e: InstructionEvent): { injectUpdate: boolean; visibleToClient: string[] } {
    const visible: string[] = [];
    switch (e.kind) {
      case 'edited':
        this.known.set(e.source, ''); this.pending.push(e.source);
        visible.push(`source changed: ${e.source}`); break;
      case 'all_removed':
        this.applicable = false; visible.push('all environment instructions no longer applicable'); break;
      case 'read_failed':
        visible.push(`source unavailable (last known retained): ${e.source}`); break;
      case 'session_moved':
        visible.push('instruction state preserved'); break;
      case 'revert':
        this.known.clear(); this.pending = []; visible.push('instruction state cleared, reload before next prompt'); break;
      case 'nested_loaded':
        this.known.set(e.source, ''); visible.push(`nested source loaded: ${e.source}`); break;
      case 'compaction_or_revert_removed':
        this.known.delete(e.source); visible.push(`source eligible for reload: ${e.source}`); break;
    }
    return { injectUpdate: this.pending.length > 0, visibleToClient: visible };
  }
  flushBeforeNextPrompt() { const p = this.pending; this.pending = []; return p; }
  get isApplicable() { return this.applicable; }
  get knownSources() { return [...this.known.keys()]; }
}

/** CLAUDE.md 回退逐目录生效，同目录 AGENTS.md 恒胜 */
export function claudeFallback(dir: string, agentsNames = DEFAULT_FALLBACK_NAMES): string | undefined {
  if (pickInDir(dir, agentsNames)) return undefined;
  const p = path.join(dir, 'CLAUDE.md');
  try { return fs.statSync(p).isFile() ? p : undefined; } catch { return undefined; }
}
