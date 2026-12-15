// 真实配置面：TOML(smol-toml) / JSONC(jsonc-parser) 解析 + 多层合并 + V1 旧键转换与告警 + 排查面
import fs from 'node:fs';
import path from 'node:path';
import * as toml from 'smol-toml';
import * as jsonc from 'jsonc-parser';
import { mergeLayers, configWarnings, DEBUG_ENV, KEY_MIGRATION, VERIFY_COMMANDS,
  BASE_PERMISSIONS, type EffectiveConfig, type MCPServer } from './config_layer.js';
import { DEFAULT_COMPACTION } from './compaction.js';
import { DEFAULT_MEMORIES } from './memory_files.js';
import { INDEX_CONFIG } from './code_index.js';
import type { Rule } from './permissions.js';

const DEFAULTS: EffectiveConfig = {
  compaction: DEFAULT_COMPACTION,
  permissions: BASE_PERMISSIONS,
  memories: DEFAULT_MEMORIES,
  sandbox_mode: 'workspace-write',
  approval_policy: 'on-request',
  network_access: false,
  project_doc_max_bytes: 32768,
  instructions: [],
  code_index: INDEX_CONFIG,
  sqlite_home: '.codex',
  verify_commands: [...VERIFY_COMMANDS],
  disable_project_config: false,
  disable_claude_prompt: false,
  disable_claude: false,
  mcp: {},
  project_root_markers: ['.git'],
};

export function parseToml(s: string): Record<string, unknown> {
  return toml.parse(s) as Record<string, unknown>;
}
/** jsonc-parser 的 ParseErrorCode 是数字枚举，转成可读文本并带位置 */
const JSONC_ERRORS: Record<number, string> = {
  1: 'invalid symbol', 2: 'invalid number format', 3: 'property name expected',
  4: 'value expected', 5: 'colon expected', 6: 'comma expected',
  7: 'close brace expected', 8: 'close bracket expected', 9: 'end of file expected',
  10: 'invalid comment token', 11: 'unexpected end of comment',
  12: 'unexpected end of string', 13: 'unexpected end of number',
  14: 'invalid unicode', 15: 'invalid escape character', 16: 'invalid character',
};
export function parseJsonc(s: string): Record<string, unknown> {
  const errors: jsonc.ParseError[] = [];
  const v = jsonc.parse(s, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) {
    const e = errors[0];
    throw new Error(`jsonc parse error at offset ${e.offset} (length ${e.length}): ` +
      `${JSONC_ERRORS[e.error] ?? `code ${e.error}`}`);
  }
  return v as Record<string, unknown>;
}

/** 配置多层合并：后者仅覆盖冲突键，非冲突键全保留；受管层最高且用户不可覆盖 */
export function loadConfig(opts: {
  codexHome: string; cwd: string; gitRoot?: string;
  env?: NodeJS.ProcessEnv; managed?: string;
}): { config: EffectiveConfig; warnings: string[]; sources: string[] } {
  const env = opts.env ?? process.env;
  const sources: string[] = [];
  const layers: Array<Partial<EffectiveConfig>> = [];
  const warnings: string[] = [];

  // 1. 内置默认
  layers.push(DEFAULTS); sources.push('builtin-defaults');
  // 2. 系统/受管
  const sys = '/etc/codex/config.toml';
  if (fs.existsSync(sys)) { layers.push(normalize(parseToml(fs.readFileSync(sys, 'utf8')))); sources.push(sys); }
  // 3. 用户 ~/.codex/config.toml
  const user = path.join(opts.codexHome, 'config.toml');
  if (fs.existsSync(user)) { layers.push(normalize(parseToml(fs.readFileSync(user, 'utf8')))); sources.push(user); }
  // 4. --profile 等价
  const profile = env.CODEX_PROFILE;
  if (profile) {
    const p = path.join(opts.codexHome, `${profile}.config.toml`);
    if (fs.existsSync(p)) { layers.push(normalize(parseToml(fs.readFileSync(p, 'utf8')))); sources.push(p); }
  }
  // 5. 项目 .codex/config.toml：从项目根逐级到 cwd，最近者优先
  if (opts.gitRoot) {
    const rel = path.relative(opts.gitRoot, opts.cwd);
    let cur = opts.gitRoot;
    for (const seg of ['', ...rel.split(path.sep).filter(Boolean)]) {
      if (seg) cur = path.join(cur, seg);
      const p = path.join(cur, '.codex', 'config.toml');
      if (fs.existsSync(p)) { layers.push(normalize(parseToml(fs.readFileSync(p, 'utf8')))); sources.push(p); }
    }
  }
  // 6. OpenCode 项目 opencode.json(c)
  const oc = path.join(opts.cwd, 'opencode.json');
  const occ = path.join(opts.cwd, 'opencode.jsonc');
  const ocPath = fs.existsSync(oc) ? oc : fs.existsSync(occ) ? occ : undefined;
  if (ocPath) {
    const raw = parseJsonc(fs.readFileSync(ocPath, 'utf8'));
    warnings.push(...configWarnings(Object.keys(raw)));
    for (const k of Object.keys(raw)) if (k in KEY_MIGRATION)
      warnings.push(`V1 key ${k} migrated to ${KEY_MIGRATION[k]}`);
    layers.push({
      permissions: (raw.permissions ?? []) as Rule[],
      compaction: raw.compaction ? { ...DEFAULT_COMPACTION, ...(raw.compaction as any),
        keep: (raw.compaction as any).keep ?? DEFAULT_COMPACTION.keep } : undefined,
      instructions: (raw.instructions ?? []) as string[],
      compact_prompt: raw.compact_prompt as string | undefined,
      mcp: (raw.mcp ?? {}) as Record<string, MCPServer>,
      verify_commands: raw.verify_commands as string[] | undefined,
    }); sources.push(ocPath);
  }
  // 7. OPENCODE_CONFIG / OPENCODE_CONFIG_CONTENT 内联
  const ext = env[DEBUG_ENV.config];
  if (ext && fs.existsSync(ext)) { layers.push(normalize(parseToml(fs.readFileSync(ext, 'utf8')))); sources.push(ext); }
  const inline = env[DEBUG_ENV.inline];
  if (inline) { layers.push(normalize(parseJsonc(inline))); sources.push('OPENCODE_CONFIG_CONTENT'); }
  // 8. CLI 标志等价（环境变量覆盖）
  const cli: Partial<EffectiveConfig> = {};
  if (env.CODEX_SANDBOX) cli.sandbox_mode = env.CODEX_SANDBOX as any;
  if (env.CODEX_APPROVAL) cli.approval_policy = env.CODEX_APPROVAL as any;
  if (env.CODEX_PROJECT_DOC_MAX_BYTES) cli.project_doc_max_bytes = Number(env.CODEX_PROJECT_DOC_MAX_BYTES);
  if (env[DEBUG_ENV.disableProjectConfig]) cli.disable_project_config = true;
  if (env[DEBUG_ENV.disableClaudePrompt]) cli.disable_claude_prompt = true;
  if (env[DEBUG_ENV.disableClaude]) cli.disable_claude = true;
  if (env.CODEX_SQLITE_HOME) cli.sqlite_home = env.CODEX_SQLITE_HOME;
  if (Object.keys(cli).length) { layers.push(cli); sources.push('cli-overrides'); }
  // 9. 受管层：不可覆盖
  if (opts.managed && fs.existsSync(opts.managed)) {
    layers.push(normalize(parseToml(fs.readFileSync(opts.managed, 'utf8')))); sources.push('managed(highest)');
  }
  const config = mergeLayers(...layers) as EffectiveConfig;
  // V1 旧键告警：按原始文件键收集（normalize 已把它们转换成新键）
  for (const p of sources) {
    // 内联层（如 OPENCODE_CONFIG_CONTENT）不是磁盘文件；其余按绝对路径判断，兼容 Windows 反斜杠
    if (!path.isAbsolute(p) || !fs.existsSync(p)) continue;
    try {
      const raw = p.endsWith('.toml') ? parseToml(fs.readFileSync(p, 'utf8'))
        : parseJsonc(fs.readFileSync(p, 'utf8'));
      for (const k of Object.keys(raw)) if (k in KEY_MIGRATION) {
        warnings.push(`deprecated key ${k} → ${KEY_MIGRATION[k]} (see migration map)`);
        warnings.push(`V1 key ${k} migrated to ${KEY_MIGRATION[k]}`);
      }
    } catch { /* 非配置层 */ }
  }
  return { config, warnings: [...new Set(warnings)], sources };
}

/** 把官方键名收敛到 EffectiveConfig 形状；V1 旧键按 KEY_MIGRATION 实际转换后生效 */
function normalize(raw: Record<string, unknown>): Partial<EffectiveConfig> {
  const o: Partial<EffectiveConfig> = {};
  const r: any = raw;
  if (r.project_doc_max_bytes) o.project_doc_max_bytes = Number(r.project_doc_max_bytes);
  if (r.sandbox_mode) o.sandbox_mode = r.sandbox_mode;
  if (r.approval_policy) o.approval_policy = r.approval_policy;
  if (r.sandbox_workspace_write?.network_access !== undefined)
    o.network_access = Boolean(r.sandbox_workspace_write.network_access);
  if (r.features?.code_index) o.code_index = { ...INDEX_CONFIG, ...r.features.code_index };
  if (r.features?.memories !== undefined)
    o.memories = { ...DEFAULT_MEMORIES, generate_memories: Boolean(r.features.memories) };
  if (r.memories) o.memories = { ...DEFAULT_MEMORIES, ...r.memories };
  if (r.instructions) o.instructions = r.instructions as string[];
  if (r.compaction) o.compaction = { ...DEFAULT_COMPACTION, ...r.compaction };
  if (r.buffer_mode) o.compaction = { ...(o.compaction ?? DEFAULT_COMPACTION), buffer_mode: r.buffer_mode };
  if (r.permissions) o.permissions = r.permissions as Rule[];
  if (r.sqlite_home) o.sqlite_home = String(r.sqlite_home);
  if (r.compact_prompt) o.compact_prompt = String(r.compact_prompt);
  if (r.experimental_compact_prompt_file) {
    try { o.compact_prompt = fs.readFileSync(String(r.experimental_compact_prompt_file), 'utf8'); }
    catch { /* 文件缺失：保留内建提示词 */ }
  }
  if (r.verify_commands) o.verify_commands = r.verify_commands as string[];
  if (r.mcp) o.mcp = r.mcp as Record<string, MCPServer>;
  // Codex 官方 [mcp_servers.NAME]：command / args / env → local MCP 形状
  if (r.mcp_servers) {
    const local: Record<string, MCPServer> = {};
    for (const [name, v] of Object.entries(r.mcp_servers as Record<string, any>)) {
      if (v?.url) local[name] = { type: 'remote', url: String(v.url), headers: v.headers ?? {} };
      else if (v?.command) local[name] = { type: 'local',
        command: [String(v.command), ...(Array.isArray(v.args) ? v.args.map(String) : [])],
        environment: v.env ?? {}, enabled: v.enabled !== false };
    }
    o.mcp = { ...(o.mcp ?? {}), ...local };
  }
  if (r.project_root_markers) o.project_root_markers = (r.project_root_markers as any[]).map(String);
  // V1→V2 改名：同时接受旧键并告警，且实际转换为新键生效
  if (r.preserve_recent_tokens !== undefined)
    o.compaction = { ...(o.compaction ?? DEFAULT_COMPACTION),
      keep: { tokens: Number(r.preserve_recent_tokens) } };
  if (r.reserved !== undefined)
    o.compaction = { ...(o.compaction ?? DEFAULT_COMPACTION), buffer: r.reserved };
  if (r.permission && !r.permissions) o.permissions = v1PermissionRules(r.permission);
  return o;
}

/** V1 以工具名为键的 permission 对象 → V2 有序规则数组（bash→shell, task→subagent） */
export function v1PermissionRules(v1: Record<string, Record<string, string>>): Rule[] {
  const out: Rule[] = [];
  for (const [tool, patterns] of Object.entries(v1)) {
    const action = tool === 'bash' ? 'shell' : tool === 'task' ? 'subagent' : tool;
    for (const [resource, effect] of Object.entries(patterns))
      if (['allow', 'deny', 'ask'].includes(effect))
        out.push({ action, resource, effect: effect as Rule['effect'] });
  }
  return out;
}

/** 排查面：打印生效的指令来源与配置合并结果 */
export function debugConfig(c: { config: EffectiveConfig; warnings: string[]; sources: string[] },
                            chainSources: string[]): string {
  return [
    'effective config layers (low → high):',
    ...c.sources.map((s, i) => `  ${i + 1}. ${s}`),
    `warnings: ${c.warnings.length ? c.warnings.join('; ') : 'none'}`,
    `compaction: auto=${c.config.compaction.auto} keep=${c.config.compaction.keep.tokens} buffer=${c.config.compaction.buffer} background=${c.config.compaction.background}`,
    `permissions: ${c.config.permissions.length} rules (base=${BASE_PERMISSIONS.length}, appended)`, 
    `project_root_markers=[${c.config.project_root_markers.join(',')}]`, 
    `code_index: enabled=${c.config.code_index.enabled} embedding=${c.config.code_index.embedding} budget=${c.config.code_index.token_budget}`,
    `sandbox: ${c.config.sandbox_mode} / ${c.config.approval_policy} network=${c.config.network_access}`,
    `sqlite_home=${c.config.sqlite_home} compact_prompt=${c.config.compact_prompt ? 'overridden' : 'builtin'}`,
    `verify_commands=[${c.config.verify_commands.join(',')}] mcp_servers=${Object.keys(c.config.mcp).length}`,
    `disable: project_config=${c.config.disable_project_config} claude_prompt=${c.config.disable_claude_prompt} claude=${c.config.disable_claude}`,
    `memories: generate=${c.config.memories.generate_memories} version=${c.config.memories.version} dual_write=${c.config.memories.dual_write}`,
    'active instruction sources:',
    ...chainSources.map(s => `  - ${s}`),
  ].join('\n');
}
