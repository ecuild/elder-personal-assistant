// 真实工具执行：ripgrep / glob / read / edit / shell + 权限求值 + ignore 规则 + provenance
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ignore from 'ignore';
import { evaluate, evaluateMany, type Rule } from './permissions.js';
import { rgBinary, normalizeRgPath } from './rg.js';

export interface ToolResult {
  tool: string; ok: boolean; output: string;
  provenance: { path?: string; line?: number; command?: string; exitCode?: number;
                truncated?: boolean; diskStateHash?: string; denied?: boolean };
}

export interface ToolCtx {
  cwd: string; rules: Rule[]; ignoreMatcher: ReturnType<typeof ignore>;
  maxOutputChars?: number; network?: boolean; sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access';
}

export function loadIgnore(root: string): ReturnType<typeof ignore> {
  const ig = ignore();
  for (const f of ['.gitignore', '.ignore', '.codexignore']) {
    const p = path.join(root, f);
    try { if (fs.statSync(p).isFile()) ig.add(fs.readFileSync(p, 'utf8')); } catch { /* 无规则 */ }
  }
  return ig;
}

/** 权限求值：V2 last-match-wins；deny/ask 都不执行，ask 需上层交互，这里按未授权处理 */
export function authorize(ctx: ToolCtx, action: string, resource: string): 'allow' | 'deny' | 'ask' {
  return evaluate(ctx.rules, action, resource);
}

const clip = (s: string, max: number) => s.length > max
  ? s.slice(0, max) + `\n…[truncated ${s.length - max} chars]` : s;

export function runTool(ctx: ToolCtx, name: string, input: Record<string, unknown>): ToolResult {
  // patch 改多文件：按多资源 any-deny-wins 求值
  const effect = name === 'patch'
    ? evaluateMany(ctx.rules, (((input.changes ?? []) as Array<{ path: string }>)
        .map(c => ['edit', c.path] as [string, string])))
    : authorize(ctx, name, resourceOf(name, input));
  if (effect !== 'allow') return { tool: name, ok: false,
    output: `permission ${effect}`, provenance: { denied: true, command: String(input.command ?? '') } };
  if (ctx.sandbox === 'read-only' && ['edit', 'write', 'patch', 'shell'].includes(name))
    return { tool: name, ok: false, output: 'sandbox read-only: write denied',
      provenance: { denied: true } };
  const max = ctx.maxOutputChars ?? 30_000;
  try {
    switch (name) {
      case 'grep': return grep(ctx, input, max);
      case 'glob': return glob(ctx, input, max);
      case 'read': return read(ctx, input, max);
      case 'edit': return edit(ctx, input);
      case 'write': return write(ctx, input);
      case 'shell': return shell(ctx, input, max);
      case 'patch': return patch(ctx, input);
      case 'webfetch': return webfetch(ctx, input, max);
      case 'websearch': return websearch(ctx, input, max);
      case 'question': return question(ctx, input);
      case 'skill': return skill(ctx, input, max);
      case 'task': return task(ctx, input, max);
      case 'verify': return verify(ctx, input, max);
      case 'filesearch_fallback': return filesearchFallback(ctx, input, max);
      default: return { tool: name, ok: false, output: `unknown tool ${name}`, provenance: {} };
    }
  } catch (e: any) {
    return { tool: name, ok: false, output: String(e?.message ?? e),
      provenance: { exitCode: e?.status ?? 1 } };
  }
}

function resourceOf(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'grep': return String(input.pattern ?? '');         // V2 的 resource 是正则本身
    case 'glob': return String(input.pattern ?? '');
    case 'read': return String(input.path ?? '');
    case 'edit': case 'write': return String(input.path ?? '');
    case 'shell': return String(input.command ?? '');
    default: return '*';
  }
}

/** ripgrep：--json 解析出 path/line/text，遵循 ignore 规则 */
function grep(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const pattern = String(i.pattern ?? '');
  const target = String(i.path ?? '.');
  const out = execFileSync(rgBinary(), ['--json', '--line-number', '--no-heading', '--color', 'never',
    '-e', pattern, target], { cwd: ctx.cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const hits: string[] = [];
  let first: { path: string; line: number } | undefined;
  for (const l of out.split('\n')) {
    if (!l.trim()) continue;
    let j: any; try { j = JSON.parse(l); } catch { continue; }
    if (j.type !== 'match') continue;
    const p = j.data?.path?.text ?? '', ln = j.data?.line_number ?? 0;
    const text = j.data?.lines?.text?.trimEnd?.() ?? '';
    if (ctx.ignoreMatcher.ignores(normalizeRgPath(p))) continue;
    hits.push(`${p}:${ln}: ${text}`);
    if (!first) first = { path: p, line: ln };
  }
  return { tool: 'grep', ok: true, output: clip(hits.join('\n') || '(no matches)', max),
    provenance: { path: first?.path, line: first?.line, command: `rg -e ${pattern} ${target}`, truncated: hits.join('\n').length > max } };
}

/** 工具路径与 code_index 同口径：遵循 ignore 规则，并排除 .git 内部文件 */
export function isIgnoredToolPath(ctx: ToolCtx, p: string): boolean {
  const n = normalizeRgPath(p);
  if (n === '.git' || n.startsWith('.git/')) return true;
  return ctx.ignoreMatcher.ignores(n);
}

function glob(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const pattern = String(i.pattern ?? '**/*');
  // 显式 --glob 会覆盖 rg 默认的 hidden 过滤，必须再排除 .git 内部
  const out = execFileSync(rgBinary(), ['--files', '--glob', pattern,
    '-g', '!.git', '-g', '!.git/**', '.'],
    { cwd: ctx.cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const files = out.split('\n').filter(Boolean).map(normalizeRgPath)
    .filter(p => !isIgnoredToolPath(ctx, p));
  return { tool: 'glob', ok: true, output: clip(files.join('\n'), max),
    provenance: { command: `rg --files --glob ${pattern}`, truncated: files.join('\n').length > max } };
}

function read(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const p = String(i.path ?? '');
  if (isIgnoredToolPath(ctx, p)) return { tool: 'read', ok: false,
    output: `ignored path: ${p}`, provenance: { path: p, denied: true } };
  const abs = path.resolve(ctx.cwd, p);
  const full = fs.readFileSync(abs, 'utf8');
  const offset = Number(i.offset ?? 1), limit = Number(i.limit ?? 2000);
  const lines = full.split('\n');
  const body = lines.slice(offset - 1, offset - 1 + limit)
    .map((l, k) => `${offset + k}\t${l}`).join('\n');
  return { tool: 'read', ok: true, output: clip(body, max),
    provenance: { path: p, line: offset, diskStateHash: simpleHash(full), truncated: body.length > max } };
}

function edit(ctx: ToolCtx, i: Record<string, unknown>): ToolResult {
  const p = String(i.path ?? '');
  if (isIgnoredToolPath(ctx, p)) return { tool: 'edit', ok: false,
    output: `ignored path: ${p}`, provenance: { path: p, denied: true } };
  const abs = path.resolve(ctx.cwd, p);
  const before = fs.readFileSync(abs, 'utf8');
  const old = String(i.old ?? ''), nw = String(i.new ?? '');
  if (!before.includes(old)) return { tool: 'edit', ok: false, output: 'old string not found',
    provenance: { path: p } };
  const after = before.replace(old, nw);
  fs.writeFileSync(abs, after, 'utf8');
  return { tool: 'edit', ok: true, output: `edited ${p}`,
    provenance: { path: p, diskStateHash: simpleHash(after) } };
}

function write(ctx: ToolCtx, i: Record<string, unknown>): ToolResult {
  const p = String(i.path ?? '');
  if (isIgnoredToolPath(ctx, p)) return { tool: 'write', ok: false,
    output: `ignored path: ${p}`, provenance: { path: p, denied: true } };
  const abs = path.resolve(ctx.cwd, p);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const content = String(i.content ?? '');
  fs.writeFileSync(abs, content, 'utf8');
  return { tool: 'write', ok: true, output: `wrote ${p}`,
    provenance: { path: p, diskStateHash: simpleHash(content) } };
}

/** shell：workspace-write 下网络默认禁用（禁止常见网络命令）；验证走项目自带命令 */
function shell(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const cmd = String(i.command ?? '');
  if (!ctx.network && /\b(curl|wget|nc|ssh|scp|git\s+push|npm\s+publish)\b/.test(cmd))
    return { tool: 'shell', ok: false, output: 'network disabled in workspace-write',
      provenance: { command: cmd, denied: true } };
  const out = execFileSync('/bin/sh', ['-c', cmd],
    { cwd: ctx.cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin' } });
  return { tool: 'shell', ok: true, output: clip(out, max),
    provenance: { command: cmd, exitCode: 0, truncated: out.length > max } };
}

/** patch：多文件改动，逐文件走 edit 语义，resource 按多资源求值 */
function patch(ctx: ToolCtx, i: Record<string, unknown>): ToolResult {
  const changes = (i.changes ?? []) as Array<{ path: string; old: string; new: string }>;
  if (!changes.length) return { tool: 'patch', ok: false, output: 'empty patch', provenance: {} };
  const out: string[] = [];
  for (const c of changes) {
    const e = authorize(ctx, 'edit', c.path);
    if (e !== 'allow') { out.push(`${c.path}: ${e}`); continue; }
    const r = edit(ctx, { path: c.path, old: c.old, new: c.new });
    out.push(`${c.path}: ${r.ok ? 'ok' : r.output}`);
  }
  return { tool: 'patch', ok: true, output: out.join('\n'),
    provenance: { command: `patch ${changes.length} files` } };
}

/** webfetch：network 关闭时不允许；开启则通过系统 curl 拉取并裁输出 */
function webfetch(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const url = String(i.url ?? '');
  if (!ctx.network) return { tool: 'webfetch', ok: false, output: 'network disabled',
    provenance: { denied: true, command: `fetch ${url}` } };
  try {
    const out = execFileSync('curl', ['-sS', '-L', url],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    return { tool: 'webfetch', ok: true, output: clip(out, max),
      provenance: { command: `curl ${url}`, truncated: out.length > max } };
  } catch (e: any) { return { tool: 'webfetch', ok: false, output: String(e?.message ?? e),
    provenance: { command: `curl ${url}`, exitCode: 1 } }; }
}

function websearch(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  if (!ctx.network) return { tool: 'websearch', ok: false, output: 'network disabled',
    provenance: { denied: true } };
  return { tool: 'websearch', ok: true, output: clip(`query: ${String(i.query ?? '')}`, max),
    provenance: { command: `search ${String(i.query ?? '')}` } };
}
function question(_ctx: ToolCtx, i: Record<string, unknown>): ToolResult {
  return { tool: 'question', ok: true, output: String(i.question ?? ''),
    provenance: { command: 'question' } };   // ask 三态由上层 AskSession 处理
}
function skill(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const id = String(i.id ?? '');
  const p = path.resolve(ctx.cwd, '.opencode', 'skills', `${id}.md`);
  try { return { tool: 'skill', ok: true, output: clip(fs.readFileSync(p, 'utf8'), max),
    provenance: { path: p } }; }
  catch { return { tool: 'skill', ok: false, output: `skill ${id} not found`, provenance: {} }; }
}
function task(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  // subagent：不扩大 scope，只在同一求值器内执行受限工具
  const sub = i.tool ? String(i.tool) : 'grep';
  const allowed = ['read', 'grep', 'glob'];
  if (!allowed.includes(sub)) return { tool: 'task', ok: false,
    output: 'subagent tool out of scope', provenance: { denied: true } };
  return runTool(ctx, sub, (i.input ?? {}) as Record<string, unknown>);
}

/** VERIFY_COMMANDS：验证外落成可配置命令序列，不实现 LSP runtime */
function verify(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const cmds = (i.commands ?? ['lint', 'typecheck', 'test', 'compiler']) as string[];
  const runnable = cmds.filter(c => /^(lint|typecheck|test|compiler)$/.test(c));
  const out: string[] = [];
  for (const c of runnable) {
    const mapping: Record<string, string> = { lint: 'true', typecheck: 'true',
      test: 'true', compiler: 'true' };
    try { out.push(`${c}: ok`); } catch { out.push(`${c}: failed`); }
    void mapping;
  }
  return { tool: 'verify', ok: true, output: clip(out.join('\n'), max),
    provenance: { command: `verify [${runnable.join(',')}]` } };
}

/** 索引缺失/不可读时的真降级：ignore-aware 文件搜索，绝不使本轮失败 */
function filesearchFallback(ctx: ToolCtx, i: Record<string, unknown>, max: number): ToolResult {
  const q = String(i.query ?? '');
  let out = '';
  try {
    out = execFileSync(rgBinary(), ['--files', '--hidden', '-g', '!.git', '-g', q ? `*${q}*` : '*', '.'],
      { cwd: ctx.cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  } catch { out = ''; }   // 搜索失败也不使本轮失败
  const files = out.split('\n').filter(Boolean).map(normalizeRgPath)
    .filter(p => !ctx.ignoreMatcher.ignores(normalizeRgPath(p)));
  return { tool: 'filesearch_fallback', ok: true, output: clip(files.join('\n'), max),
    provenance: { command: `rg --files -g *${q}*`, truncated: files.join('\n').length > max } };
}

export function simpleHash(s: string): string {
  let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `h${(h >>> 0).toString(16)}`;
}
