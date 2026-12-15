// 错误两分类（对齐 OpenCode context_overflow / api_error），12+ provider 溢出模式。
import type { LlmError, LlmErrorKind } from './types.js';

const OVERFLOW_PATTERNS: RegExp[] = [
  /context.?length|context.?window|maximum context|too many tokens/i,
  /prompt is too long|input is too long|request too large/i,
  /exceeds? .*token|token limit|tokens? exceed/i,
  /reduce the length|reduce.*messages|shorten.*prompt/i,
  /context_length_exceeded|context_window_exceeded|max_tokens.*context/i,
  /输入.*(过长|超出)|上下文.*(超出|过长)|token.*(超限|超出)/,
  /string_above_max_length|tokens_per_message/i,
  /too long.*input|input.*too long/i,
  /prompt_tokens.*limit|max_model_len/i,
  /Requested token count|exceeds? model/i,
  /Payload Too Large|request entity too large/i,   // 裸 "413" 不判：合法响应里的数字会假阳性
  /please.*(truncate|compact)/i,
];
export function isContextOverflow(body: unknown): boolean {
  const s = typeof body === 'string' ? body : (() => { try { return JSON.stringify(body); } catch { return ''; } })();
  return OVERFLOW_PATTERNS.some(r => r.test(s));
}

const KIND_BY_STATUS: Record<number, LlmErrorKind> = {
  400: 'invalid-request', 401: 'auth', 402: 'quota', 403: 'permission',
  404: 'not-found', 409: 'upstream', 422: 'invalid-request', 429: 'rate-limit',
  408: 'timeout', 504: 'timeout',
};
const RETRYABLE: LlmErrorKind[] = ['rate-limit', 'timeout', 'connection', 'upstream', 'context-overflow'];

/** Retry-After 支持秒数或 HTTP-date；X-RateLimit-Reset 支持 Unix 毫秒或时长字符串 */
const MAX_RETRY_WAIT_MS = 24 * 60 * 60 * 1000;   // 钳制：避免 setTimeout 溢出或挂死整轮
const clampWait = (ms: number) => Math.min(Math.max(0, ms), MAX_RETRY_WAIT_MS);

export function retryAfterMs(headers: { get(name: string): string | null } | Record<string, string>,
                             now = Date.now()): number | undefined {
  const g = (n: string) => {
    if (typeof (headers as any)?.get === 'function') return (headers as any).get(n);
    const k = Object.keys(headers as any).find(x => x.toLowerCase() === n.toLowerCase());
    return k ? (headers as any)[k] : undefined;
  };
  const ra = g('Retry-After') ?? g('retry-after');
  if (ra) {
    const sec = Number(ra);
    if (Number.isFinite(sec)) return clampWait(sec * 1000);
    const t = Date.parse(String(ra)); if (!Number.isNaN(t)) return clampWait(t - now);
  }
  const reset = g('X-RateLimit-Reset') ?? g('x-ratelimit-reset');
  if (reset) {
    const duration = String(reset).match(/^([\d.]+)(ms|s|m|h)$/);
    if (duration) return clampWait(Number(duration[1])
      * ({ ms: 1, s: 1000, m: 60000, h: 3600000 } as any)[duration[2]]);
    const ms = Number(reset);
    if (Number.isFinite(ms)) return clampWait(ms > 1e12
      ? ms - now                   // OpenRouter: Unix 毫秒时间戳
      : ms * 1000);                // 秒
  }
  return undefined;
}

export function classify(opts: { status?: number; body?: unknown; headers?: any;
  code?: string; cause?: unknown; aborted?: boolean }): LlmError {
  const { status, body, headers, cause, aborted } = opts;
  if (aborted || (cause as any)?.name === 'AbortError')
    return { kind: 'aborted', retryable: false, message: 'request cancelled' };
  if (isContextOverflow(body))
    return { kind: 'context-overflow', retryable: true, status,
      message: 'context window exceeded: compact the conversation before retrying (do not resend verbatim)' };
  let kind: LlmErrorKind = status === undefined ? 'connection'
    : KIND_BY_STATUS[status] ?? (status >= 500 ? 'upstream' : 'invalid-request');
  let code = opts.code;
  let bodyCode: string | undefined;
  try {
    const b: any = typeof body === 'string' ? JSON.parse(body) : body;
    code ??= b?.error?.code ?? b?.error?.type ?? b?.code;
    bodyCode = String(code ?? '').toLowerCase();
  } catch { /* 错误信封形状各异 */ }
  // 部分网关用 HTTP 200 + body 信封报错（Codex 口径 OVER_CAPACITY 即如此）：靠 body code 而非 status 分型
  if (bodyCode) {
    if (/context|too_long|max_len|prompt_too_long/.test(bodyCode)) kind = 'context-overflow';
    else if (/over_capacity|rate_limit|throttl/.test(bodyCode)) kind = 'rate-limit';
    else if (/content_filter|safety|blocked/.test(bodyCode)) kind = 'content-filter';
    else if (/quota|billing|budget|insufficient/.test(bodyCode)) kind = 'quota';
  }
  let retryable = RETRYABLE.includes(kind) && kind !== 'context-overflow';
  let wait = kind === 'rate-limit' && headers ? retryAfterMs(headers) : undefined;
  if (kind === 'rate-limit' && wait === undefined && /over_capacity/.test(bodyCode ?? '')) {
    wait = 30000;   // 官方：OVER_CAPACITY 目前固定 30 秒
  }
  const actionable: Record<LlmErrorKind, string> = {
    auth: 'credential rejected: check the env_key variable reaches this process',
    permission: 'key recognized but action not allowed: check provider policy or plan',
    'not-found': 'model or endpoint not found: verify the catalog slug / deployment name / base_url',
    'invalid-request': 'request rejected: check tools schema, temperature range and max_tokens field for this profile',
    'rate-limit': wait ? `rate limited: wait ${Math.round(wait)}ms (server Retry-After) or switch fallback profile`
      : 'rate limited with no Retry-After: stop this turn, do not tight-loop',
    quota: 'quota/budget exhausted: check plan or billing',
    timeout: 'upstream timed out: retry at HTTP layer or switch transport',
    connection: 'connection failed: check network, proxy and base_url',
    upstream: 'upstream 5xx: retry at HTTP layer',
    'content-filter': 'response blocked by content filter',
    'context-overflow': 'context window exceeded: compact before retrying',
    aborted: 'request cancelled',
    'malformed-response': 'malformed SSE/tool arguments: inspect raw frame and retry once',
    unsupported: 'operation unsupported for this wire protocol',
  };
  return { kind, retryable, status, code, retryAfterMs: wait,
    message: actionable[kind], raw: body };
}
