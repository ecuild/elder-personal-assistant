// 配置多层合并（官方：冲突键后者胜、非冲突键全保留）+ 工具名与能力面
import type { Rule, SandboxMode, ApprovalPolicy } from './permissions.js';
import type { CompactionConfig } from './compaction.js';
import type { MemoriesConfig } from './memory_files.js';

export interface EffectiveConfig {
  compaction: CompactionConfig;
  permissions: Rule[];
  memories: MemoriesConfig;
  sandbox_mode: SandboxMode;
  approval_policy: ApprovalPolicy;
  network_access: boolean;
  project_doc_max_bytes: number;
  instructions: string[];
  code_index: { enabled: boolean; token_budget: number; max_results: number;
                index_path: string; embedding: boolean; debug: boolean };
  sqlite_home: string;              // 会话库落盘位置可配置（官方键）
  compact_prompt?: string;          // 压缩提示词覆盖键（官方只公开键的存在）
  verify_commands: string[];        // 验证外落成项目自带命令序列
  disable_project_config: boolean;
  disable_claude_prompt: boolean;
  disable_claude: boolean;
  mcp: Record<string, MCPServer>;
  project_root_markers: string[];   // Codex 官方：项目根标记，默认 [".git"]
}
export interface MCPServer {
  type: 'local' | 'remote';
  command?: string[]; environment?: Record<string, string>; enabled?: boolean; timeout?: Record<string, number>;
  url?: string; headers?: Record<string, string>; oauth?: Record<string, unknown>;
}

/**
 * OpenCode V2 官方基础规则：所有 agent（含自定义 agent）先获得这一组，
 * 之后才追加内置 agent 限制、全局及 agent 级配置。
 * 因此"没配 permissions"不等于"所有操作都 ask"。
 */
export const BASE_PERMISSIONS: Rule[] = [
  { action: '*', resource: '*', effect: 'allow' },
  { action: 'read', resource: '*.env', effect: 'ask' },
  { action: 'read', resource: '*.env.*', effect: 'ask' },
  { action: 'read', resource: '*.env.example', effect: 'allow' },
];

/**
 * 官方加载序（OpenCode 九层 / Codex 七层）：冲突键后者胜、非冲突键全保留。
 * 三个数组/字典类字段按官方语义特殊处理：
 * - permissions: 规则**追加**（低优先级配置先加载 → 全局 → agent 级最后）
 * - mcp: 按 server 名合并，同名 server 对象整体替换
 * - instructions: 数组追加（配置里的 instructions 排在 AGENTS.md 之后按数组序）
 */
export function mergeLayers(...layers: Array<Partial<EffectiveConfig>>): Partial<EffectiveConfig> {
  const acc: any = {};
  for (const l of layers) {
    for (const [k, v] of Object.entries(l)) {
      if (v === undefined) continue;
      if (k === 'permissions' && Array.isArray(v)) acc.permissions = [...(acc.permissions ?? []), ...v];
      else if (k === 'instructions' && Array.isArray(v)) acc.instructions = [...(acc.instructions ?? []), ...v];
      else if (k === 'mcp' && v && typeof v === 'object') acc.mcp = { ...(acc.mcp ?? {}), ...v };
      else acc[k] = v;
    }
  }
  return acc as Partial<EffectiveConfig>;
}
export function configWarnings(oldKeys: string[]): string[] {
  return oldKeys.filter(k => ['tail_turns', 'prune', 'permission', 'bash', 'task',
    'preserve_recent_tokens', 'reserved'].includes(k))
    .map(k => `deprecated key ${k}: see migration map (ignore+warn for tail_turns/prune)`);
}

/** 内置工具名与权限 action 对齐（OpenCode V2） */
export const TOOLS = ['read', 'edit', 'write', 'patch', 'glob', 'grep', 'bash',
  'webfetch', 'websearch', 'question', 'skill', 'task'] as const;
/** V2 明确不运行 LSP runtime；验证外落成可配置命令序列 */
export const VERIFY_COMMANDS = ['lint', 'typecheck', 'test', 'compiler'] as const;
/** V1→V2 改名映射：normalize 用此表把旧键实际转换为新键生效，同时保留告警 */
export const KEY_MIGRATION: Record<string, string> = {
  preserve_recent_tokens: 'compaction.keep.tokens',
  reserved: 'compaction.buffer',
  permission: 'permissions',
  bash: 'shell',
  task: 'subagent',
};

/** 提供可复现排查面：环境变量切 HOME、日志开关、一条打印生效指令来源与配置合并结果的命令 */
export const DEBUG_ENV = {
  home: 'CODEX_HOME', config: 'OPENCODE_CONFIG', inline: 'OPENCODE_CONFIG_CONTENT',
  disableProjectConfig: 'OPENCODE_DISABLE_PROJECT_CONFIG',
  disableClaudePrompt: 'OPENCODE_DISABLE_CLAUDE_CODE_PROMPT',
  disableClaude: 'OPENCODE_DISABLE_CLAUDE_CODE',
  logDir: 'log_dir',
} as const;
export function debugCommand(): string {
  return 'cli debug config --show-instruction-sources --show-merged-config';
}

/** 命令面（Codex 官方 + OpenCode 会话命令） */
export const COMMANDS = {
  index: ['codex index init [PATH] [--db PATH] [--background] [--jobs N]',
    'codex index update', 'codex index watch [--debounce-ms N]', 'codex index status',
    'codex index search "QUERY" [--path PATH] [--budget N] [--limit N]'],
  session: ['codex resume', 'codex resume --last', 'codex resume --all', 'codex fork',
    'codex exec resume --last', '/resume', '/new', '/compact', '/export', '/archive',
    '/delete', '/status', '/rollout', '/memories'],
} as const;
