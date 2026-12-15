// OpenCode V2 compaction 语义（官方）：auto / keep.tokens / buffer / background
// 关键：buffer 是"预留空闲"不是触发点；压缩不删库只改发送集合；窗口未知不自动触发。
export interface CompactionConfig {
  auto: boolean;                 // 默认 true
  background: boolean;           // 默认 true，held summary 只存内存、重启即失
  keep: { tokens: number };      // 默认 15000，与摘要一并保留的最近对话近似 token 数
  buffer: string | number;       // 默认 "15%"，至少 16k；"1%"~"99%" 可小数，也接受绝对 token 数
  type?: 'summary' | 'native';
  /** V1 reserved 语义（min(buffer, maxOutputTokens)）与 V2 窗口空闲份额可切换；默认 V2 */
  buffer_mode?: 'v1' | 'v2';
}
export const DEFAULT_COMPACTION: CompactionConfig = {
  auto: true, background: true, keep: { tokens: 15000 }, buffer: '15%', type: 'summary',
};
export const BUFFER_MIN_TOKENS = 16_000;

export interface ModelCaps { context: number; input?: number; maxOutputTokens: number; }

/** 预留量：百分比语义是"空闲份额"；占比 20% → 用到 80% 才压缩 */
export function reservedTokens(cfg: CompactionConfig, model: ModelCaps): number {
  // 官方：窗口取模型输入上限 limit.input，但不超过上下文上限 limit.context
  const win = Math.min(model.input ?? model.context, model.context);
  let r: number;
  if (typeof cfg.buffer === 'number') r = cfg.buffer;
  else {
    const pct = parseFloat(String(cfg.buffer).replace('%', ''));
    r = Number.isFinite(pct) ? Math.floor(win * pct / 100) : Math.min(20_000, model.maxOutputTokens);
  }
  if (r >= win) r = Math.floor(win * 0.15);                 // ≥ 窗口的值被忽略并回落默认 15%
  // V1 reserved 语义：预留量夹在 maxOutputTokens 内（清单 §11 #10 的字面口径）
  if (cfg.buffer_mode === 'v1') return Math.min(r, model.maxOutputTokens);
  // V2 的 buffer 是"窗口的空闲份额"，不夹 maxOutputTokens
  return Math.max(BUFFER_MIN_TOKENS, r);
}

/**
 * native 压缩端点形状（可插拔 provider 接口）：
 * 返回不透明加密条目，绑定 provider+model；换模型不可移植；too long 时缩小重试而不切 summary。
 */
export interface NativeCheckpoint {
  opaque: string; provider: string; model: string;
  createdAt: number; keepTokens: number;
}
export interface NativeCompactorPort {
  compact(req: { conversation: string; keepTokens: number; provider: string; model: string }):
    Promise<{ ok: true; checkpoint: NativeCheckpoint } | { ok: false; reason: 'too_long' | 'error' }>;
}
/** 内存实现：生成不可读的加密条目（base64 封装），仅用于形状验证与离线自测 */
export class LocalNativeCompactor implements NativeCompactorPort {
  constructor(private maxRequestChars = 8000) {}
  async compact(req: { conversation: string; keepTokens: number; provider: string; model: string }) {
    if (req.conversation.length > this.maxRequestChars) return { ok: false as const, reason: 'too_long' as const };
    const payload = JSON.stringify({ k: req.keepTokens, p: req.provider, m: req.model, t: Date.now() });
    return { ok: true as const, checkpoint: {
      opaque: `enc:${Buffer.from(payload).toString('base64url')}`,
      provider: req.provider, model: req.model, createdAt: Date.now(), keepTokens: req.keepTokens,
    } };
  }
}
/** 缩小重试（官方：provider 以 too long 拒绝时用更小的请求重试一次，且不切 summary） */
export async function nativeCompactWithRetry(port: NativeCompactorPort, req: {
  conversation: string; keepTokens: number; provider: string; model: string;
  shrink: (s: string) => string;
}): Promise<{ ok: true; checkpoint: NativeCheckpoint; shrunk: boolean } | { ok: false; reason: string }> {
  const first = await port.compact(req);
  if (first.ok) return { ok: true, checkpoint: first.checkpoint, shrunk: false };
  if (first.reason !== 'too_long') return { ok: false, reason: 'error' };
  const second = await port.compact({ ...req, conversation: req.shrink(req.conversation) });
  if (second.ok) return { ok: true, checkpoint: second.checkpoint, shrunk: true };
  return { ok: false, reason: 'second too long: return error, never switch to summary' };
}
/** 跨模型不可移植：checkpoint 只能在同一 provider + 同一 model 下恢复 */
export function nativeCheckpointUsable(cp: NativeCheckpoint, provider: string, model: string): boolean {
  return cp.provider === provider && cp.model === model;
}

/** provider 以 too long 拒收 → 压缩后重试一次，第二次直接报错（端到端形状） */
export interface ProviderPort {
  send(req: { messages: Array<{ role: string; content: string }>; compacted: boolean }):
    Promise<{ ok: true } | { ok: false; reason: 'too_long' | 'error' }>;
}
export async function runWithProviderRetry(port: ProviderPort,
  messages: Array<{ role: string; content: string }>,
  compact: (msgs: Array<{ role: string; content: string }>) => Array<{ role: string; content: string }>
): Promise<{ ok: boolean; retries: number; error?: string }> {
  const r = await port.send({ messages, compacted: false });
  if (r.ok) return { ok: true, retries: 0 };
  if (r.reason !== 'too_long') return { ok: false, retries: 0, error: 'provider error' };
  const second = await port.send({ messages: compact(messages), compacted: true });
  if (second.ok) return { ok: true, retries: 1 };
  return { ok: false, retries: 2, error: 'second rejection: stop, do not loop compaction' };
}


/**
 * usable = 窗口 − 预留；count >= usable 触发。
 * 窗口未知(context=0) → 永不自动触发（只在 provider 拒收后压缩一次）。
 * count = total ?? input+output+cache.read+cache.write（会话表六个计数）
 */
export function isOverflow(cfg: CompactionConfig, model: ModelCaps,
                           tokens: { total?: number; input: number; output: number;
                                     cacheRead: number; cacheWrite: number }): boolean {
  if (!cfg.auto || model.context === 0) return false;
  const count = tokens.total ?? (tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite);
  const usable = Math.min(model.input ?? model.context, model.context) - reservedTokens(cfg, model);
  return count >= usable;
}

/** 摘要输出契约：结构化 Markdown，最小两段，覆盖七类信息 */
export const SUMMARY_SECTIONS = ['Objective', 'Important Details', 'Work State',
  'Blocked', 'Next Move', 'Relevant Files'] as const;
export function summaryPrompt(history: string, sections = SUMMARY_SECTIONS): string {
  // 自建提示词（官方原文未公开；Codex 只公开 compact_prompt 覆盖键）
  return `Produce a structured handoff so another agent can continue.\n` +
    sections.map(s => `## ${s}\n`).join('\n') +
    `\nCover goals & constraints, decisions, completed/in-progress work, blockers, ` +
    `next step, and relevant files.\n\nConversation:\n${history}`;
}

/** 摘要请求本身放不下时的四级降级；最新一轮永不省略 */
export type ShrinkLevel = 0 | 1 | 2 | 3 | 4;
export function shrinkConversation(parts: Array<{ role: string; text: string; toolOutput?: string }>,
                                   level: ShrinkLevel): string {
  const dropLast = (s: string, keep = 1000) =>
    s.length <= keep * 2 ? s : s.slice(0, keep) + '\n…[truncated]…\n' + s.slice(-keep);
  const rows = [...parts];
  if (level >= 4) rows.splice(0, Math.max(0, rows.length - 1));       // 整轮省略，留最新
  return rows.map(r => {
    if (level >= 3) return `${r.role}: ${dropLast(r.text)}`;           // 只留用户话
    if (level === 2) return `${r.role}: ${dropLast(r.text)}`;           // 去掉工具输出、入参也截
    if (level === 1) return `${r.role}: ${r.text}${r.toolOutput ? '\n[tool output omitted]' : ''}`;
    return `${r.role}: ${r.text}${r.toolOutput ? `\n${dropLast(r.toolOutput)}` : ''}`;
  }).join('\n');
}

/** 防二次压缩：lastFinished 必须新于最后一条 compaction 消息（社区已复现缺陷的修法） */
export function shouldPrecheck(lastFinishedSeq: number, lastCompactionSeq: number): boolean {
  return lastFinishedSeq > lastCompactionSeq;
}

/** native 路径：拿不透明加密条目，不接受 background，不可跨模型移植 */
export function nativeAllowsBackground(cfg: CompactionConfig): boolean {
  return cfg.type === 'native' ? false : cfg.background;
}

/** provider 以 too long 拒绝 → 压缩后重试一次；第二次直接报错（不循环） */
export class RetryOnce {
  private used = false;
  retry(): boolean { if (this.used) return false; this.used = true; return true; }
}

/** background held summary：只存内存，重启即失；增长超约 40% 或对话起点变了则回落重算 */
export class HeldSummary {
  private text?: string;
  private baseTokens = 0;
  private origin?: string;
  private pending?: Promise<string | undefined>;
  constructor(private threshold = 0.40) {}
  get(): string | undefined { return this.text; }
  /** background 在后台写摘要：到期时若还没写完，等待这一次请求而不是重复触发 */
  start(p: Promise<string | undefined>) { this.pending = p; }
  async awaitPending(): Promise<string | undefined> {
    if (!this.pending) return this.text;
    const v = await this.pending; this.pending = undefined;
    return v ?? this.text;
  }
  get hasPending() { return !!this.pending; }
  set(text: string, tokens: number, origin: string) { this.text = text; this.baseTokens = tokens; this.origin = origin; this.pending = undefined; }
  invalidate() { this.text = undefined; }
  valid(tokensNow: number, originNow: string): boolean {
    if (!this.text || this.origin !== originNow) return false;
    return this.baseTokens === 0 || (tokensNow - this.baseTokens) / this.baseTokens <= this.threshold;
  }
}

// V2 生命周期事件名（官方迁移文档）：插件订阅 session.compacted 会失效
export const EVENTS = { started: 'session.compaction.started', ended: 'session.compaction.ended' } as const;
