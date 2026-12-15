// 领域端口：与任何厂商线格式无关。业务层只可见本文件的类型。
// 对齐：Codex ModelProviderInfo/WireApi、OpenCode ProviderTransform、models.dev + Codex catalog 字段交集。
export type ToolCall = { name: string; input: Record<string, unknown> };
export type StopReason = 'stop' | 'tool' | 'length' | 'content-filter' | 'other';

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[]; reasoning?: string }
  | { role: 'tool'; name: string; result: string };

export type ToolSpec = { name: string; description?: string; parameters: Record<string, unknown> };
export type ToolChoice = 'auto' | 'none' | 'required' | { name: string };

export type ChatRequest = {
  model?: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  toolChoice?: ToolChoice;
  maxOutputTokens?: number;
  temperature?: number;          // 省略 = 用模型默认（Kimi / 智谱必须能省略）
  stop?: string | string[];
  seed?: number;
  reasoningEffort?: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  stream?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  requestId?: string;
};

export type Usage = { inputTokens?: number; outputTokens?: number;
  reasoningTokens?: number; totalTokens?: number };
export type ChatResult = {
  content: string;
  toolCalls: ToolCall[];
  reasoning?: string;            // 可能需要原样回传（智谱交错思考 / 豆包密文）
  stopReason: StopReason;
  usage?: Usage;
  raw?: { model?: string; requestId?: string; latencyMs?: number; degraded?: boolean };
};

export type StreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'reasoning-delta'; text: string }
  | { type: 'tool-call-delta'; index: number; id?: string; name?: string; argumentsChunk?: string }
  | { type: 'tool-call'; toolCall: ToolCall }
  | { type: 'usage'; usage: Usage }
  | { type: 'meta'; requestId?: string; retryAfterMs?: number; routingToken?: string;
      reasoningIncluded?: boolean }
  | { type: 'finish'; stopReason: StopReason }
  | { type: 'error'; error: LlmError };

export type LlmErrorKind = 'auth' | 'permission' | 'not-found' | 'invalid-request'
  | 'rate-limit' | 'quota' | 'timeout' | 'connection' | 'upstream'
  | 'content-filter' | 'context-overflow' | 'aborted' | 'malformed-response' | 'unsupported';
export type LlmError = {
  kind: LlmErrorKind;
  retryable: boolean;
  status?: number;
  code?: string;
  retryAfterMs?: number;         // 优先取 Retry-After / X-RateLimit-Reset
  limitSource?: string;
  message: string;               // actionable，不含 traceback / 原始 stack
  raw?: unknown;
};

/** OpenCode 对未入目录模型给的是保守假设，不是探测能力；来源必须可追溯。 */
export type CapabilitySource = 'catalog' | 'fallback-assumption';
export type DriverCapabilities = {
  tools: boolean;
  toolChoice: 'full' | 'partial' | 'none';
  jsonSchema: boolean;
  streaming: boolean;
  streamUsage: boolean;
  reasoning: 'none' | 'plaintext' | 'encrypted-opaque';
  reasoningEcho: 'required' | 'optional' | 'forbidden';
  parallelToolCalls: boolean;
  maxTemperature?: number;
  contextWindow?: number;
  outputLimit?: number;
  source: CapabilitySource;
};

/** 两家字段交集的能力目录条目 */
export type CatalogEntry = {
  slug: string;
  displayName?: string;
  contextWindow?: number;
  outputLimit?: number;
  inputLimit?: number;
  truncationPolicy?: { mode: 'bytes' | 'tokens'; limit: number };
  defaultReasoningLevel?: string;
  supportedReasoningLevels?: string[];
  supportsParallelToolCalls?: boolean;
  supportsReasoningSummaries?: boolean;
  inputModalities?: string[];
  reasoning?: boolean;
  toolCall?: boolean;
  structuredOutput?: boolean;
  temperature?: boolean;
  interleavedField?: 'reasoning_content' | 'reasoning_details';
  baseInstructions?: string;
  autoCompactTokenLimit?: number | null;
};

/** Codex [model_providers.ID] ∩ OpenCode providers.ID 的融合形状 */
export type ProviderProfile = {
  id: string;
  displayName?: string;
  wire: 'chat' | 'responses';    // 必须显式声明，禁止运行时自动探测
  wireDeclared: boolean;         // false = 用了默认推断，debug 要标注
  baseUrl?: string;
  chatUrl: string;               // 完整 endpoint，消灭 "/v1 拼几次"
  auth: { header: 'Authorization' | 'api-key';
          /** 显式声明：本地匿名端点不发 Authorization（不自动探测，必须配置写明） */
          noCredential?: boolean;
          apiKeyEnv?: string;
          helper?: { command: string; args: string[];
                     timeoutMs: number; refreshIntervalMs: number } };
  httpHeaders?: Record<string, string>;
  envHttpHeaders?: Record<string, string>;   // 变量未设置则该头不发送
  queryParams?: Record<string, string>;
  model: string;
  modelIdAlias?: string;         // OpenCode modelID：catalog ID ≠ wire 模型名
  caps: DriverCapabilities;
  catalog?: CatalogEntry;
  request: {
    maxTokensField: 'max_tokens' | 'max_completion_tokens' | 'omit';
    sendStreamOptions: boolean;
    sendParallelToolCalls: boolean;
    temperatureZero: 'send' | 'omit';
    extraBody?: Record<string, unknown>;
    inject?: Record<string, string>;   // 端口字段 → wire 字段
  };
  compatibility?: string[];      // OpenCode「API quirks shared by every model」
  transformRequest?: (body: Record<string, any>, warnings: string[]) => Record<string, any>;
  extractMetadata?: (raw: any) => { reasoning?: string; requestId?: string;
                                    usage?: Usage; routingToken?: string };
  timeouts: { requestMs: number; headerMs?: number; chunkMs?: number; streamIdleMs: number };
  retries: { httpLayer: number; samplingLoop: number; maxCap: number };
  fallbackProfiles?: string[];
  configSource: string;          // 生效配置层路径，debug 可追溯
};

/** V2 端口：stream 是主入口，chat 是语法糖；业务层经 legacy 适配器接入 */
export interface LLMDriverV2 {
  readonly id: string;
  readonly profileId: string;
  chat(req: ChatRequest): Promise<ChatResult>;
  stream(req: ChatRequest): AsyncIterable<StreamEvent>;
  capabilities(): DriverCapabilities;
  profile(): ProviderProfile;
}

export const STOP_REASON_MAP: Record<string, StopReason> = {
  stop: 'stop', end_turn: 'stop', tool_calls: 'tool', function_call: 'tool',
  length: 'length', max_tokens: 'length', content_filter: 'content-filter',
};
