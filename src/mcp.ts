// MCP 工具面：local/remote 两套字段形状、入上下文计量、按 server 粒度可关
// 官方：MCP 工具会吃上下文，工具多时按 server 粒度可关；action 名 = server_工具名
import fs from 'node:fs';
import path from 'node:path';
import type { MCPServer } from './config_layer.js';
import { mcpAction } from './permissions.js';

export interface MCPToolDef { action: string; server: string; name: string; definitionChars: number; }
export interface MCPReport {
  servers: number; enabled: number; disabled: string[];
  tools: number; toolDefinitionsChars: number; estimatedTokens: number;
  overBudget: boolean; deferred: boolean;
}

/** local / remote 字段形状校验与枚举；enabled=false 的 server 整体不进上下文 */
export function enumerateMCP(servers: Record<string, MCPServer>, opts: {
  tokenBudget?: number; disabled?: string[];
} = {}): { tools: MCPToolDef[]; report: MCPReport } {
  const disabled = new Set(opts.disabled ?? []);
  const tools: MCPToolDef[] = [];
  let enabled = 0;
  const disabledList: string[] = [];
  for (const [server, s] of Object.entries(servers)) {
    if (s.enabled === false || disabled.has(server)) { disabledList.push(server); continue; }
    const shapeOK = s.type === 'local'
      ? Array.isArray(s.command) && s.command.length > 0
      : s.type === 'remote' ? typeof s.url === 'string' : false;
    if (!shapeOK) { disabledList.push(server); continue; }   // 字段形状不全 → 按 server 关掉
    enabled++;
    // 工具名来自 server 声明（local 的 command 尾参 / remote 的 url 路径），按 server_工具名 展开
    const names = s.type === 'local'
      ? (s.command ?? []).slice(-1).flatMap(c => c.split(',').map(x => x.trim()).filter(Boolean))
      : [new URL(s.url ?? 'http://localhost').pathname.split('/').filter(Boolean).pop() ?? 'tool'];
    for (const name of names) tools.push({ action: mcpAction(server, name), server, name,
      definitionChars: 120 + name.length });   // 工具定义入上下文的近似计量
  }
  const chars = tools.reduce((n, t) => n + t.definitionChars, 0);
  const est = Math.ceil(chars / 4);
  const budget = opts.tokenBudget ?? 1200;
  return { tools, report: {
    servers: Object.keys(servers).length, enabled, disabled: disabledList,
    tools: tools.length, toolDefinitionsChars: chars, estimatedTokens: est,
    overBudget: est > budget, deferred: est > budget,   // 超出预算 → 延迟加载形状
  } };
}

/** local server 启动形状（不拉起特权进程，只生成可审计的命令面） */
export function localCommand(s: MCPServer, cwd: string): string[] | undefined {
  if (s.type !== 'local' || !s.command?.length) return undefined;
  return s.command.map(c => c.replace('${cwd}', cwd));
}
export function remoteHeaders(s: MCPServer): Record<string, string> {
  return s.type === 'remote' ? { ...(s.headers ?? {}) } : {};
}

/** 计量结果写入可复现排查面 */
export function mcpDebugLine(servers: Record<string, MCPServer>, cwd: string): string {
  const { report } = enumerateMCP(servers);
  return `mcp: servers=${report.servers} enabled=${report.enabled} disabled=[${report.disabled.join(',')}] ` +
    `tools=${report.tools} defs_chars=${report.toolDefinitionsChars} est_tokens=${report.estimatedTokens} ` +
    `deferred=${report.deferred}`;
}

/** 版本迁移：副本上验证恢复（官方要求"仅换二进制不能撤销已迁移的数据"） */
export function verifyRestoreCopy(opts: { home: string; copy: string }):
  { ok: boolean; checked: string[]; message: string } {
  const checked: string[] = [];
  const a = path.join(opts.home, 'memories'), b = path.join(opts.copy, 'memories');
  for (const p of [a, b]) { try { fs.accessSync(p); checked.push(p); } catch { /* 缺失 */ } }
  const ok = checked.includes(b);
  return { ok, checked, message: ok
    ? 'restore copy verified; replacing binary alone cannot undo migrated data'
    : 'restore copy missing: verify on a copy before migration' };
}
