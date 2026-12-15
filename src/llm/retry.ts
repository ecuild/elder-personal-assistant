// 双层重试（Codex 口径）+ 会话级一次性传输降级（sticky）。
import type { LlmError } from './types.js';

/** HTTP 层只重试 5xx/传输错误，429 不进这一层 */
export function httpLayerRetryable(e: LlmError): boolean {
  return ['upstream', 'timeout', 'connection'].includes(e.kind);
}
/** 采样循环：429 只有带 Retry-After 才等；其余一律不进 */
export function samplingLoopRetryable(e: LlmError): boolean {
  return e.kind === 'rate-limit' && typeof e.retryAfterMs === 'number';
}
export function backoffMs(attempt: number, serverWait?: number): number {
  return Math.max(serverWait ?? 0, 2 ** attempt * 500 + Math.floor(Math.random() * 200));
}

/** 会话级一次性降级：失败即 sticky，整个会话剩余生命周期不再抖动 */
export class SessionTransportState {
  private disabled = new Map<string, string>();
  degrade(sessionId: string, reason: string): boolean {
    if (this.disabled.has(sessionId)) return false;
    this.disabled.set(sessionId, reason); return true;
  }
  isDegraded(sessionId: string) { return this.disabled.has(sessionId); }
  reason(sessionId: string) { return this.disabled.get(sessionId); }
  reset(sessionId: string) { this.disabled.delete(sessionId); }
}

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: {
  maxAttempts: number; accept: (e: LlmError) => boolean;
  wait: (ms: number) => Promise<void>; classifyError: (e: unknown) => LlmError;
  onRetry?: (attempt: number, e: LlmError, waitMs: number) => void;
}): Promise<T> {
  let last: LlmError | undefined;
  for (let attempt = 0; attempt <= opts.maxAttempts; attempt++) {
    try { return await fn(attempt); }
    catch (raw) {
      last = opts.classifyError(raw);
      if (!opts.accept(last) || attempt === opts.maxAttempts) throw last;
      const ms = last.retryAfterMs !== undefined
        ? Math.max(last.retryAfterMs, 2 ** attempt * 500) : backoffMs(attempt);
      opts.onRetry?.(attempt, last, ms);
      await opts.wait(ms);
    }
  }
  throw last;
}
