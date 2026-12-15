// 传输层：openai 官方 SDK 可选（仪式感最少、不裁剪未知字段）；缺失时走等价的注入 fetch 实现。
// 两种实现都遵守同一组规则：显式超时、AbortSignal、自定义 header、不落 key、响应原文不裁剪。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify } from './errors.js';
import type { ProviderProfile, LlmError } from './types.js';

export type WireResponse = { raw: any; headers: Headers | Record<string, string>; status: number };
export type WireStream = { body: AsyncIterable<Uint8Array | string>; headers: Headers | Record<string, string> };
export interface WireTransport {
  readonly name: string;
  request(p: ProviderProfile, body: Record<string, any>, key: string,
          signal?: AbortSignal, timeoutMs?: number): Promise<WireResponse>;
  stream(p: ProviderProfile, body: Record<string, any>, key: string,
         signal?: AbortSignal, timeoutMs?: number): Promise<WireStream>;
}

function headerOf(h: any, n: string): string | null {
  return typeof h?.get === 'function' ? h.get(n) : (h?.[n] ?? h?.[n.toLowerCase()] ?? null);
}
function authHeaders(p: ProviderProfile, key: string, env: NodeJS.ProcessEnv = process.env) {
  const h: Record<string, string> = { 'content-type': 'application/json', ...(p.httpHeaders ?? {}) };
  for (const [name, varName] of Object.entries(p.envHttpHeaders ?? {})) {
    const v = env[varName]; if (v) h[name] = v;   // 未设置则该头不发送
  }
  if (p.auth.noCredential) return h;   // 显式声明的匿名端点，不发鉴权头
  if (p.auth.header === 'api-key') h['api-key'] = key;
  else h.authorization = `Bearer ${key}`;
  return h;
}
/** chatUrl 自带 query（Azure api-version）与 queryParams 必须合并成一个 query 串，不能出现第二个 ? */
export function urlOf(p: ProviderProfile) {
  const extra = p.queryParams ? new URLSearchParams(p.queryParams).toString() : '';
  if (!extra) return p.chatUrl;
  const i = p.chatUrl.indexOf('?');
  if (i < 0) return `${p.chatUrl}?${extra}`;
  const existing = p.chatUrl.slice(i + 1);
  return `${p.chatUrl.slice(0, i)}?${existing ? `${existing}&` : ''}${extra}`;
}

/** SDK 的 baseURL 不含 /chat/completions；query 必须留在末尾，由 SDK 拼路径前保留 */
export function sdkBaseUrl(p: ProviderProfile): string {
  const i = p.chatUrl.indexOf('?');
  const pathPart = i < 0 ? p.chatUrl : p.chatUrl.slice(0, i);
  const query = i < 0 ? '' : p.chatUrl.slice(i);
  return pathPart.replace(/\/chat\/completions$/, '') + query;
}

/** 带超时与取消的 fetch；错误统一转成 LlmError（携带 headers 供 Retry-After 解析） */
export async function doFetch(p: ProviderProfile, body: Record<string, any>, key: string,
  signal?: AbortSignal, timeoutMs?: number, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const ctl = new AbortController();
  let internalTimeout = false;
  const timer = setTimeout(() => { internalTimeout = true; ctl.abort(); },
    timeoutMs ?? p.timeouts.requestMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetchImpl(urlOf(p), { method: 'POST', headers: authHeaders(p, key),
      body: JSON.stringify(body), signal: ctl.signal });
  } catch (e) {
    // 内部 timer 触发的 abort 是 timeout（HTTP 层可重试）；只有调用方 signal 才是 aborted
    if (internalTimeout && !signal?.aborted)
      throw classify({ status: 408, body: 'request header timeout', aborted: false });
    throw classify({ cause: e, aborted: signal?.aborted });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
}
async function assertOk(r: Response): Promise<void> {
  if (r.ok) return;
  const text = await r.text().catch(() => '');
  throw classify({ status: r.status, body: text, headers: r.headers });
}

export class FetchTransport implements WireTransport {
  readonly name = 'undici-fetch';
  constructor(private fetchImpl: typeof fetch = fetch) {}
  async request(p: ProviderProfile, body: Record<string, any>, key: string, signal?: AbortSignal, timeoutMs?: number) {
    // 注入的 fetch 便于离线 mock 契约测试（此前构造器收了 fetchImpl 却没用，注入无效）
    const r = await doFetch(p, body, key, signal, timeoutMs, this.fetchImpl);
    await assertOk(r);
    return { raw: await r.json(), headers: r.headers, status: r.status };
  }
  async stream(p: ProviderProfile, body: Record<string, any>, key: string, signal?: AbortSignal, timeoutMs?: number) {
    const r = await doFetch(p, body, key, signal, timeoutMs, this.fetchImpl);
    await assertOk(r);
    if (!r.body) throw classify({ status: r.status,
      body: 'streaming response has no body', headers: r.headers });
    return { body: r.body as unknown as AsyncIterable<Uint8Array>, headers: r.headers };
  }
}

/** 可选 SDK 传输：安装了 openai 包时自动启用，用 baseURL + defaultHeaders，不裁剪响应未知字段 */
export class OpenAISdkTransport implements WireTransport {
  readonly name = 'openai-sdk';
  constructor(private client: any) {}
  static async create(p: ProviderProfile, key: string, timeoutMs?: number): Promise<OpenAISdkTransport | undefined> {
    // 可选依赖：先做零成本文件探测，未安装时不做动态 import（避免每次启动都解析失败）。
    // 必须相对「包目录」而非 cwd：CLI 在目标仓库里执行，process.cwd() 不是本包所在目录。
    const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const candidates = [
      path.join(pkgRoot, 'node_modules/openai/package.json'),
      path.resolve('node_modules/openai/package.json'),   // 兼容把包直接当 cwd 跑
    ];
    if (!candidates.some(c => fs.existsSync(c))) return undefined;
    try {
      const modName = 'openai';   // 变量形式，SDK 是可选依赖，未安装时回退
      const mod: any = await import(modName);
      const OpenAI = mod.default ?? mod.OpenAI;
      const client = new OpenAI({
        baseURL: sdkBaseUrl(p),
        apiKey: key, maxRetries: 0, timeout: timeoutMs ?? p.timeouts.requestMs,
        defaultHeaders: authHeaders(p, key),
      });
      return new OpenAISdkTransport(client);
    } catch { return undefined; }    // 未安装 / 装载失败 → 回退 FetchTransport
  }
  private async call(p: ProviderProfile, body: any, key: string, signal?: AbortSignal) {
    try {
      return await this.client.chat.completions.create(body, {
        ...(signal ? { signal } : {}),
        headers: authHeaders(p, key),
        // Codex query_params（Azure api-version 等）：SDK 路径必须显式传，不能只靠 FetchTransport 的 urlOf
        ...(p.queryParams && Object.keys(p.queryParams).length ? { query: p.queryParams } : {}),
      });
    } catch (e: any) {
      throw classify({ status: e?.status, body: e?.error ?? e?.message,
        headers: e?.headers, aborted: signal?.aborted });
    }
  }
  async request(p: ProviderProfile, body: Record<string, any>, key: string, signal?: AbortSignal) {
    const raw: any = await this.call(p, body, key, signal);
    return { raw, headers: {} as Record<string, string>, status: 200 };
  }
  async stream(p: ProviderProfile, body: Record<string, any>, key: string, signal?: AbortSignal) {
    const raw: any = await this.call(p, { ...body, stream: true }, key, signal);
    // 官方 SDK 的 stream 返回 Stream<Chunk>（已解析对象），而 parseSSEStream 只吃字节/字符串。
    // 在协议边界重新包装成 SSE data 帧，保持「单一事件流归一」不变。
    const enc = new TextEncoder();
    const bodyStream: AsyncIterable<Uint8Array> = (async function* () {
      try {
        for await (const chunk of raw as AsyncIterable<any>) {
          if (typeof chunk === 'string' || chunk instanceof Uint8Array) { yield chunk as any; continue; }
          yield enc.encode(`data: ${JSON.stringify(chunk)}\n\n`);
        }
        yield enc.encode('data: [DONE]\n\n');
      } finally {
        if (typeof raw?.controller?.abort === 'function') raw.controller.abort();
      }
    })();
    return { body: bodyStream, headers: {} as Record<string, string> };
  }
}

export async function createTransport(p: ProviderProfile, key: string,
  inject?: WireTransport): Promise<WireTransport> {
  if (inject) return inject;
  return (await OpenAISdkTransport.create(p, key)) ?? new FetchTransport();
}
