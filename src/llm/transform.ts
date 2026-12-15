// 差异 = 数据 + 可注册变换（对齐 OpenCode ProviderTransform / compatibility、Codex chat_completions.rs）
import { toWireMessages, toWireTools, toWireToolChoice, toWireUsage,
  finishReasonOf, fromWireMessage, reasoningTextOf } from './codec.js';
import type { ChatRequest, ChatResult, ProviderProfile, Usage } from './types.js';

/** 出向：端口字段 → wire 字段，全部由 profile 决定，driver 主体无 if(provider===...) */
export function buildWireBody(req: ChatRequest, p: ProviderProfile, warnings: string[] = []): Record<string, any> {
  const r = p.request;
  const body: Record<string, any> = {
    model: req.model ?? p.modelIdAlias ?? p.model,
    messages: toWireMessages(req.messages),
    stream: Boolean(req.stream),
  };
  const tools = toWireTools(req.tools);
  if (tools?.length) {
    if (!p.caps.tools) { warnings.push(`profile ${p.id}: tools not supported, degraded to text`); }
    else { body.tools = tools;
      if (req.toolChoice !== undefined) {
        if (p.caps.toolChoice === 'none') warnings.push(`profile ${p.id}: tool_choice not supported, dropped`);
        else body.tool_choice = toWireToolChoice(req.toolChoice);
      }
      if (!p.caps.parallelToolCalls && r.sendParallelToolCalls) {
        body.parallel_tool_calls = false;
        warnings.push(`profile ${p.id}: parallel_tool_calls=false is a soft constraint on some backends`);
      } else if (r.sendParallelToolCalls) body.parallel_tool_calls = true;
    }
  }
  if (req.maxOutputTokens !== undefined) {
    if (r.maxTokensField === 'omit') warnings.push(`profile ${p.id}: maxOutputTokens dropped`);
    else body[r.maxTokensField] = req.maxOutputTokens;
  }
  if (req.temperature !== undefined) {
    if (req.temperature === 0 && r.temperatureZero === 'omit')
      warnings.push(`profile ${p.id}: temperature=0 omitted (not applicable on this backend)`);
    else if (p.caps.maxTemperature !== undefined && req.temperature > p.caps.maxTemperature) {
      body.temperature = p.caps.maxTemperature;
      warnings.push(`profile ${p.id}: temperature clamped ${req.temperature} → ${p.caps.maxTemperature}`);
    } else body.temperature = req.temperature;
  }
  if (req.stop !== undefined) body.stop = req.stop;
  if (req.seed !== undefined) body.seed = req.seed;
  if (req.jsonSchema) {
    if (!p.caps.jsonSchema) warnings.push(`profile ${p.id}: structured output not supported, dropped`);
    else body.response_format = { type: 'json_schema',
      json_schema: { name: req.jsonSchema.name, schema: req.jsonSchema.schema } };
  }
  if (req.stream && r.sendStreamOptions) body.stream_options = { include_usage: true };
  else if (req.stream) warnings.push(`profile ${p.id}: stream_options dropped, usage may be unavailable`);

  // reasoning 三元组：能力描述符 + 请求体注入器 + 响应抽取器
  if (req.reasoningEffort) {
    const field = r.inject?.reasoningEffort;
    if (field === 'reasoning_effort') body.reasoning_effort = req.reasoningEffort;
    else if (field) body[field] = req.reasoningEffort;
    else warnings.push(`profile ${p.id}: reasoningEffort has no wire mapping, dropped`);
  }
  if (r.extraBody) Object.assign(body, r.extraBody);
  if (r.inject) for (const [port, wire] of Object.entries(r.inject))
    if (port !== 'reasoningEffort' && (req as any)[port] !== undefined) body[wire] = (req as any)[port];

  if (!p.transformRequest) return body;
  // 钩子是用户可注册代码：失败或返回非对象不静默吞掉，转成带 profile 上下文的诊断错误
  try {
    const r = p.transformRequest(body, warnings);
    if (!r || typeof r !== 'object' || Array.isArray(r))
      throw new Error('transformRequest must return a request-body object');
    return r;
  }
  catch (e) {
    const msg = `profile ${p.id}: transformRequest failed: ${(e as Error).message}`;
    warnings.push(msg);
    throw Object.assign(new Error(msg), { llmKind: 'invalid-request', llmWarnings: warnings });
  }
}

/** 从厂商响应抽私有字段（reasoning / request id / usage / routing token） */
export function extractMetadata(raw: any, p: ProviderProfile):
  { reasoning?: string; requestId?: string; usage?: Usage; routingToken?: string } {
  const custom = p.extractMetadata?.(raw) ?? {};
  const msg = raw?.choices?.[0]?.message ?? raw?.choices?.[0]?.delta;
  return {
    reasoning: custom.reasoning ?? reasoningTextOf(msg?.reasoning_content ?? msg?.reasoning_details
      ?? msg?.reasoning),
    requestId: custom.requestId ?? raw?.id ?? raw?.request_id,
    usage: custom.usage ?? toWireUsage(raw?.usage),
    routingToken: custom.routingToken,
  };
}

/** 入向：wire → ChatResult；弱模型纯文本兜底由 driver 决定何时调用 */
export function fromWireResponse(raw: any, p: ProviderProfile): ChatResult {
  const choice = raw?.choices?.[0] ?? {};
  const m = fromWireMessage(choice.message ?? {});
  const meta = extractMetadata(raw, p);
  return {
    content: m.content,
    toolCalls: m.toolCalls,
    reasoning: m.reasoning ?? meta.reasoning,
    stopReason: finishReasonOf(choice.finish_reason ?? (m.toolCalls.length ? 'tool_calls' : 'stop')),
    usage: meta.usage,
    raw: { model: raw?.model ?? p.model, requestId: meta.requestId },
  };
}
