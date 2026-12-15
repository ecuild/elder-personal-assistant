// OpenCode V2 permissions：有序规则表、last-match-wins、any-deny-wins、整值通配
// 与 Claude Code 的 deny→ask→allow 首匹配方向相反，本形态按 V2 语义复刻。
export type Effect = 'allow' | 'deny' | 'ask';
export interface Rule { action: string; resource: string; effect: Effect; }

/** 整值匹配：* 含 /，? 恰好一个字符；路径反斜杠归一化；Windows 大小写不敏感 */
export function wildcard(pattern: string, value: string, win = false): boolean {
  const norm = (s: string) => s.replace(/\\/g, '/');
  let p = norm(pattern), v = norm(value);
  if (win) { p = p.toLowerCase(); v = v.toLowerCase(); }
  const esc = p.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '\x01').replace(/\?/g, '\x02')
    .replace(/\x01/g, '.*').replace(/\x02/g, '.');
  return new RegExp(`^${esc}$`).test(v);
}

/** shell 模式以 `*` 结尾时同时命中无参命令：git status * → git status / git status --short */
export function matchesAction(action: string, ruleAction: string, resource: string,
                              ruleResource: string, win = false): boolean {
  if (!wildcard(ruleAction, action, win)) return false;   // 官方基础规则 action 为 '*'
  if (wildcard(ruleResource, resource, win)) return true;
  if (action === 'shell' && ruleResource.trim().endsWith('*')) {
    const bare = ruleResource.trim().replace(/\s*\*\s*$/, '');
    return wildcard(bare, resource, win);
  }
  return false;
}

/** last-match-wins：规则按顺序组合，最后一条匹配生效；宽规则在前、具体例外在后。无匹配默认 ask */
export function evaluate(rules: Rule[], action: string, resource: string, win = false): Effect {
  for (let i = rules.length - 1; i >= 0; i--) {
    const r = rules[i];
    if (matchesAction(action, r.action, resource, r.resource, win)) return r.effect;
  }
  // V2 官方：external_directory 默认 allow，要"访问项目外先问"必须显式加规则
  if (action === 'external_directory') return 'allow';
  return 'ask';
}

/** 多资源操作：任一条 deny 则整体 deny；否则任一条 ask 则 ask；否则 allow */
export function evaluateMany(rules: Rule[], checks: Array<[string, string]>, win = false): Effect {
  const e = checks.map(([a, r]) => evaluate(rules, a, r, win));
  if (e.includes('deny')) return 'deny';
  if (e.includes('ask')) return 'ask';
  return 'allow';
}

/** 规则来源层序：低优先级配置先加载、全局其后、agent/child 规则最后，且 agent 规则不得扩大 scope */
export function composeLayers(...layers: Rule[][]): Rule[] { return layers.flat(); }
export function childScopeAllowed(parent: string[], child: string[]): boolean {
  return child.every(c => parent.includes(c));
}

/** V2 内置 action 集合（开放字符串，插件可扩展）；doom_loop 与 lsp 不是当前 V2 Core 的 action */
export const V2_ACTIONS = ['read', 'edit', 'glob', 'grep', 'shell', 'subagent', 'skill',
  'question', 'webfetch', 'websearch', 'generate_image', 'external_directory',
  'opencode_list_mcp_resources', 'opencode_read_mcp_resource'] as const;

/** `grep` 的 resource 是正则本身不是路径；MCP 工具 action 名 = server_工具名，非法字符转 _ */
export function mcpAction(server: string, tool: string): string {
  return `${server}_${tool}`.replace(/[^A-Za-z0-9_]/g, '_');
}

/** ask 三态：once / always（会话内有效）/ reject；always 把工具建议的模式加入白名单 */
export type AskAnswer = 'once' | 'always' | 'reject';
export class AskSession {
  private whitelist: Rule[] = [];
  answer(a: AskAnswer, suggested?: { action: string; resource: string }): Effect {
    if (a === 'reject') return 'deny';
    if (a === 'always' && suggested)
      this.whitelist.push({ ...suggested, effect: 'allow' });
    return 'allow';
  }
  get rules() { return this.whitelist; }
}

/** V1→V2 改名映射与"忽略旧键并告警" */
export const RENAME: Record<string, string> = {
  permission: 'permissions', bash: 'shell', task: 'subagent',
  preserve_recent_tokens: 'keep.tokens', reserved: 'buffer',
  tail_turns: '(V2 ignored, warn)', prune: '(V2 ignored, warn)',
};
export function migrationWarnings(oldKeys: string[]): string[] {
  return oldKeys.filter(k => k === 'tail_turns' || k === 'prune')
    .map(k => `V2 ignores ${k}; use compaction.keep.tokens / compaction.buffer`);
}

/** 可选 profile：Claude Code 风格首匹配（与 V2 相反，别混用） */
export function evaluateFirstMatch(rules: Rule[], action: string, resource: string, win = false): Effect {
  for (const phase of ['deny', 'ask', 'allow'] as Effect[])
    for (const r of rules)
      if (r.effect === phase && matchesAction(action, r.action, resource, r.resource, win))
        return phase;
  return 'ask';
}

/** 沙盒与审批正交（Codex 官方）：三档 × 三档，workspace-write 下网络默认关闭 */
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';
export type ApprovalPolicy = 'untrusted' | 'on-request' | 'never';
export const PRESETS: Record<string, { sandbox: SandboxMode; approval: ApprovalPolicy; network: boolean }> = {
  untrusted: { sandbox: 'read-only', approval: 'untrusted', network: false },
  auto: { sandbox: 'workspace-write', approval: 'on-request', network: false },
  full_access: { sandbox: 'danger-full-access', approval: 'never', network: true },
  ci_readonly: { sandbox: 'read-only', approval: 'never', network: false },
};
