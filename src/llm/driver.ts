// V2 驱动 + loop.ts 旧端口适配器 + 工厂。业务层 lib 不动，只换适配器。
import { loadLlmConfig, type LlmConfig } from './config.js';
import { resolveCredential } from './profiles.js';
import { selectProfile, validateCredentials, type Registry } from './registry.js';
import { buildWireBody, fromWireResponse, extractMetadata } from './transform.js';
import { deltaToEvents, recoverToolCallsFromText, specsForNames,
  ToolCallAccumulator, toWireUsage } from './codec.js';
import { classify } from './errors.js';
import { httpLayerRetryable, samplingLoopRetryable, withRetry, SessionTransportState } from './retry.js';
import { parseSSEStream } from './sse.js';
import { createTransport, type WireTransport } from './transport.js';
import type { ChatRequest, ChatResult, DriverCapabilities, LLMDriverV2, LlmError,
  ProviderProfile, StreamEvent, ToolCall, Usage, StopReason } from './types.js';

export type LlmCallRecord = { profile: string; model: string; latencyMs: number;
  inputTokens?: number; outputTokens?: number; stopReason?: string; degraded: boolean;
  warnings: string[]; transport: string; sessionFallback?: string };

export class LLMDriverImpl implements LLMDriverV2 {
  readonly id = 'openai-compatible-v2';
  readonly calls: LlmCallRecord[] = [];
  readonly transportState = new SessionTransportState();
  private key: string;
  private requestCount = 0;
  constructor(readonly profileId: string, private p: ProviderProfile,
              private transport: WireTransport, private sessions: string[] = [],
              private db?: { prepare(sql: string): { run(...a: any[]): unknown } },
              private env: NodeJS.ProcessEnv = process.env) {
    // 凭据必须与工厂注入的 env 一致，不能用全局 process.env（嵌入/测试场景会静默拿不到 key）
    this.key = resolveCredential(p, this.env).key;
  }
  profile(): ProviderProfile { return this.p; }
  capabilities(): DriverCapabilities { return this.p.caps; }
  placeholder(): string { return resolveCredential(this.p, this.env).placeholder; }

  /** chat 与 stream 共用的可观测落库：不落任何凭据明文 */
  private record(model: string | undefined, t0: number, usage: Usage | undefined,
                 stopReason: string, degraded: boolean, warnings: string[]): LlmCallRecord {
    const record: LlmCallRecord = { profile: this.p.id, model: model ?? this.p.model,
      latencyMs: Date.now() - t0, inputTokens: usage?.inputTokens,
      outputTokens: usage?.outputTokens, stopReason, degraded,
      warnings, transport: this.transport.name,
      sessionFallback: this.sessions.map(s => this.transportState.reason(s)).filter(Boolean)[0] };
    this.calls.push(record);
    if (this.db) try { this.db.prepare(`INSERT INTO llm_call
      (profile,model,latency_ms,input_tokens,output_tokens,stop_reason,degraded,warnings,transport,session_fallback,time_created)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(record.profile, record.model, record.latencyMs,
        record.inputTokens ?? null, record.outputTokens ?? null, record.stopReason ?? null,
        degraded ? 1 : 0, JSON.stringify(warnings), record.transport,
        record.sessionFallback ?? null, Date.now()); } catch { /* 可观测不阻断主流程 */ }
    return record;
  }

  /** 全局请求预算：HTTP 层与采样循环嵌套时不能相乘突破 maxCap */
  private async guardedRequest(body: Record<string, any>, signal?: AbortSignal,
                               timeoutMs?: number) {
    if (++this.requestCount > this.p.retries.maxCap)
      throw { kind: 'rate-limit', retryable: false,
        message: `retry cap ${this.p.retries.maxCap} reached: stop this turn` } as LlmError;
    return this.transport.request(this.p, body, this.key, signal, timeoutMs);
  }

  private async call(body: Record<string, any>, req: ChatRequest): Promise<any> {
    const cap = this.p.retries;
    const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
    const classifyError = (e: unknown): LlmError => {
      if (e && typeof e === 'object' && 'kind' in e) return e as LlmError;
      if ((e as any)?.llmKind) return { kind: (e as any).llmKind, retryable: false,
        message: (e as Error).message };
      return classify({ cause: e });
    };
    // ① HTTP 层：5xx / 传输错误
    const raw = await withRetry(() => this.guardedRequest(body, req.signal, req.timeoutMs), {
      maxAttempts: Math.min(cap.httpLayer, cap.maxCap), accept: httpLayerRetryable,
      wait, classifyError,
    }).catch((e: unknown) => {
      // 会话级一次性降级：传输层重试仍失败即 sticky，整个会话不再抖动重试
      const err = e as LlmError;
      if (['upstream', 'timeout', 'connection'].includes(err.kind))
        for (const s of this.sessions) this.transportState.degrade(s, err.kind);
      throw err;
    });
    return raw.raw;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const t0 = Date.now(); this.requestCount = 0;
    const warnings: string[] = [];
    let body: Record<string, any>;
    try { body = buildWireBody(req, this.p, warnings); }
    catch (e) { throw (e as any)?.llmKind
      ? { kind: (e as any).llmKind, retryable: false, message: (e as Error).message } as LlmError
      : classify({ cause: e }); }
    let raw: any;
    try { raw = await this.call(body, req); }
    catch (e) {
      const err = e as LlmError;
      // ② 采样循环：429 只有带 Retry-After 才等；否则立刻结束 turn
      if (!samplingLoopRetryable(err)) throw err;
      // 采样循环内部仍走 this.call：5xx/传输错误先在 HTTP 层重试，429 冒泡到这里等 Retry-After
      raw = await withRetry(async () => ({ raw: await this.call(body, req) }), {
        maxAttempts: Math.min(this.p.retries.samplingLoop, this.p.retries.maxCap),
        accept: samplingLoopRetryable,
        wait: (ms: number) => new Promise<void>(r => setTimeout(r, ms)),
        classifyError: (x: unknown) => (x as LlmError)?.kind ? x as LlmError : classify({ cause: x }),
      }).then(r => r.raw);
    }
    const res = fromWireResponse(raw, this.p);
    // 弱模型退化为纯文本：只做一轮兜底，不二次 LLM 改写
    let degraded = false;
    if (res.toolCalls.length === 0 && res.stopReason === 'stop' && req.tools?.length) {
      const recovered = recoverToolCallsFromText(res.content, req.tools);
      if (recovered?.length) { res.toolCalls = recovered; degraded = true;
        warnings.push('weak model: tool call recovered from text'); }
    }
    // reasoningEcho=required 时原样透传（不重排不截断）
    if (this.p.caps.reasoningEcho === 'forbidden') res.reasoning = undefined;
    else if (this.p.caps.reasoningEcho === 'required' && !res.reasoning)
      warnings.push(`profile ${this.p.id}: reasoningEcho=required but response carried no reasoning field`);
    const record = this.record(raw?.model, t0, res.usage, res.stopReason, degraded, warnings);
    return { ...res, raw: { ...res.raw, degraded, latencyMs: record.latencyMs } };
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const t0 = Date.now(); this.requestCount = 0;
    const warnings: string[] = [];
    let body: Record<string, any>;
    try { body = buildWireBody({ ...req, stream: true }, this.p, warnings); }
    catch (e) { yield { type: 'error', error: (e as any)?.llmKind
      ? { kind: (e as any).llmKind, retryable: false, message: (e as Error).message,
          raw: warnings } as LlmError
      : classify({ cause: e }) }; return; }
    let s: { body: AsyncIterable<Uint8Array | string>; headers: any };
    try { s = await this.transport.stream(this.p, body, this.key, req.signal, req.timeoutMs); }
    catch (e) {
      const error: LlmError = (e as LlmError)?.kind ? e as LlmError : classify({ cause: e });
      // 与 chat 路径一致：传输失败要可观测、会话级 sticky 降级，不能只在 generator 外抛裸错
      if (['upstream', 'timeout', 'connection'].includes(error.kind))
        for (const sid of this.sessions) this.transportState.degrade(sid, error.kind);
      warnings.push(`stream transport failed: ${error.kind}`);
      this.record(undefined, t0, undefined, 'other', true, warnings);
      yield { type: 'error', error };
      return;
    }
    const acc = new ToolCallAccumulator();
    let content = '', usage: Usage | undefined;
    let stopReason: StopReason | undefined;
    let model: string | undefined;
    let emittedFinish = false, emittedUsage = false;
    try {
      for await (const ev of parseSSEStream(s.body)) {
        if (ev.type === 'malformed') {
          yield { type: 'error', error: { kind: 'malformed-response', retryable: false,
            message: 'malformed SSE frame: inspect raw frame and retry once', raw: ev.value } };
          continue;
        }
        if (ev.type === 'terminal') { stopReason ??= 'other';
          if (!emittedFinish) { emittedFinish = true; yield { type: 'finish', stopReason: 'other' }; }
          continue; }
        if (ev.type === 'done') {
          if (!emittedFinish) { emittedFinish = true;
            yield { type: 'finish', stopReason: stopReason ?? 'stop' }; }
          continue;
        }
        for (const e of deltaToEvents(ev.value)) {
          if (e.type === 'text-delta') content += e.text;
          else if (e.type === 'tool-call-delta') acc.add(e.index,
            { id: e.id, name: e.name, argumentsChunk: e.argumentsChunk });
          else if (e.type === 'usage') { usage = e.usage; emittedUsage = true; }
          else if (e.type === 'finish') { stopReason = e.stopReason; emittedFinish = true; }
          yield e;
        }
        const meta = extractMetadata(ev.value, this.p);
        model ??= (ev.value as any)?.model;
        if (meta.usage && !usage) usage = meta.usage;   // 端点把 usage 放在非标准字段时也能记账
        if (meta.requestId) yield { type: 'meta', requestId: meta.requestId };
      }
      const { toolCalls, malformed } = acc.finish();
      let degraded = false;
      let finalCalls = toolCalls;
      // 与 chat 路径一致的弱模型兜底：只做一轮、不二次 LLM 改写
      if (!finalCalls.length && req.tools?.length && content) {
        const recovered = recoverToolCallsFromText(content, req.tools);
        if (recovered?.length) { finalCalls = recovered; degraded = true;
          warnings.push('weak model: tool call recovered from text (stream)'); }
      }
      for (const t of finalCalls) yield { type: 'tool-call', toolCall: t };
      for (const m of malformed) yield { type: 'error',
        error: { kind: 'malformed-response', retryable: false,
          message: 'tool arguments JSON incomplete: retry once', raw: m.raw } };
      // usage 已由 deltaToEvents 逐帧 yield；仅当整条流都没带 usage 帧、而 extractMetadata 抽到时才补一次
      if (usage && !emittedUsage) yield { type: 'usage', usage };
      this.record(model, t0, usage, stopReason ?? (finalCalls.length ? 'tool' : 'stop'),
        degraded, warnings);
    } finally {
      // 必须消费或取消 response body，避免 undici "body not consumed"
      const anyBody = s.body as any;
      if (typeof anyBody?.cancel === 'function') await anyBody.cancel().catch(() => {});
      else if (typeof anyBody?.destroy === 'function') anyBody.destroy();
    }
  }
}

/** loop.ts 的 LLMDriver 端口适配器：签名不变，业务层零改动 */
export class LegacyLLMAdapter {
  private echo?: string;
  private switched?: LegacyLLMAdapter;
  constructor(private driver: LLMDriverImpl, private toolNames: string[],
              private fallback?: () => Promise<LegacyLLMAdapter | undefined>) {}
  async chat(messages: Array<{ role: string; content: string }>, tools: string[]):
    Promise<{ content: string; toolCalls: ToolCall[] }> {
    if (this.switched) return this.switched.chat(messages, tools);
    try { return await this.chatOnce(messages, tools); }
    catch (e) {
      // 429 重试耗尽后换 fallback profile（不静默回落；切换本身记入 llm_call 的 warnings）
      if ((e as LlmError)?.kind === 'rate-limit' && this.fallback) {
        const alt = await this.fallback();
        if (alt) { this.switched = alt;
          this.driver.calls.push({ profile: this.driver.profileId, model: this.driver.profile().model,
            latencyMs: 0, degraded: false, warnings: [`429 exhausted: switched to ${alt.impl.profile().id}`],
            transport: this.driver.profile().configSource, stopReason: 'other' });
          return alt.chat(messages, tools); }
      }
      throw e;
    }
  }
  private async chatOnce(messages: Array<{ role: string; content: string }>, tools: string[]):
    Promise<{ content: string; toolCalls: ToolCall[] }> {
    const msgs: ChatRequest['messages'] = messages.map((m, i) => {
      if (m.role === 'assistant' && this.echo && i === messages.length - 2)
        return { role: 'assistant', content: m.content, reasoning: this.echo };
      if (m.role === 'system' || m.role === 'user')
        return { role: m.role, content: m.content };
      if (m.role === 'tool') return { role: 'tool', name: 'tool', result: m.content };
      return { role: 'assistant', content: m.content };
    });
    const specs = specsForNames(tools.length ? tools : this.toolNames);
    const r = await this.driver.chat({ messages: msgs, tools: specs,
      toolChoice: this.driver.capabilities().toolChoice === 'none' ? undefined : 'auto' });
    // reasoningEcho=required：缓存并在下一轮 assistant 消息原样回传
    this.echo = this.driver.capabilities().reasoningEcho === 'forbidden' ? undefined : r.reasoning;
    return { content: r.content, toolCalls: r.toolCalls };
  }
  get impl(): LLMDriverImpl { return this.switched?.impl ?? this.driver; }
}

export type CreateDriverResult = { driver: LLMDriverImpl; legacy: LegacyLLMAdapter;
  config: LlmConfig; profile: ProviderProfile; credentialPlaceholder: string;
  credentialErrors: string[] };

export async function createLLMV2(opts: {
  codexHome: string; cwd: string; gitRoot?: string; env?: NodeJS.ProcessEnv;
  explicitProfile?: string; model?: string; toolNames?: string[];
  injectTransport?: WireTransport; skipCredentialCheck?: boolean; sessionId?: string;
  db?: { prepare(sql: string): { run(...a: any[]): unknown } };
}): Promise<CreateDriverResult> {
  const env = opts.env ?? process.env;
  const config = loadLlmConfig({ codexHome: opts.codexHome, cwd: opts.cwd,
    gitRoot: opts.gitRoot, env });
  const profile = selectProfile(config.registry, {
    explicit: opts.explicitProfile ?? config.explicitProfile, model: opts.model });
  const credentialErrors = opts.skipCredentialCheck ? [] : validateCredentials(config.registry, env);
  // 只校验当前选中 profile 的 key（未使用的 profile 缺 key 不阻断启动，但 debug 列出）
  const activeErrors = credentialErrors.filter(e => e.startsWith(`${profile.id}:`));
  if (activeErrors.length) throw new Error(`llm credential check failed:\n  ${activeErrors.join('\n  ')}`);
  const transport = await createTransport(profile, resolveCredential(profile, env).key,
    opts.injectTransport);
  const sessions = opts.sessionId ? [opts.sessionId] : [];
  const driver = new LLMDriverImpl(profile.id, profile, transport, sessions, opts.db, env);
  // 429 换 profile：由 registry.fallbackOf 提供候选，新 driver 不再携带 fallback（避免链式无限切换）
  const fallback = async (): Promise<LegacyLLMAdapter | undefined> => {
    let alt: ProviderProfile;
    try { alt = selectProfile(config.registry, { fallbackOf: profile.id }); }
    catch { return undefined; }
    if (alt.id === profile.id) return undefined;
    try {
      const t = await createTransport(alt, resolveCredential(alt, env).key, opts.injectTransport);
      const d = new LLMDriverImpl(alt.id, alt, t, sessions, opts.db, env);
      return new LegacyLLMAdapter(d, opts.toolNames ?? []);
    } catch { return undefined; }
  };
  return { driver, legacy: new LegacyLLMAdapter(driver, opts.toolNames ?? [], fallback),
    config, profile, credentialPlaceholder: driver.placeholder(),
    credentialErrors };
}
