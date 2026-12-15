// 双读 Codex [model_providers.ID] 与 OpenCode providers.ID；provider→model→variant 三级合并。
import { capsFromCatalog, ModelCatalog } from './catalog.js';
import type { ProviderProfile, CatalogEntry } from './types.js';

const CHAT_SUFFIX = '/chat/completions';
const DEFAULTS = {
  timeouts: { requestMs: 120000, streamIdleMs: 300000 },
  retries: { httpLayer: 4, samplingLoop: 5, maxCap: 100 },
};

/** 完整 endpoint，绝不自动补 /v1（智谱 /api/paas/v4、豆包 /api/v3、Azure /openai/v1） */
export function chatUrlOf(baseUrl?: string, explicit?: string): string {
  if (explicit) return explicit;
  const b = (baseUrl ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  // base_url 可能自带查询串（Azure api-version 等）：路径与 query 分开处理，
  // 不能把 /chat/completions 拼进 query 值里
  const qIdx = b.indexOf('?');
  const base = qIdx >= 0 ? b.slice(0, qIdx) : b;
  const query = qIdx >= 0 ? b.slice(qIdx) : '';
  return (base.endsWith(CHAT_SUFFIX) ? base : `${base}${CHAT_SUFFIX}`) + query;
}

/** 嵌套对象合并、数组与标量以后者替换、header 名大小写不敏感 */
export function deepMerge(...objs: Array<Record<string, any>>): Record<string, any> {
  const acc: Record<string, any> = {};
  for (const o of objs) {
    if (!o || typeof o !== 'object') continue;
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) continue;
      acc[k] = (v && typeof v === 'object' && !Array.isArray(v)
        && acc[k] && typeof acc[k] === 'object' && !Array.isArray(acc[k]))
        ? deepMerge(acc[k], v) : v;
    }
  }
  return acc;
}
export function mergeHeaders(...layers: Array<Record<string, string> | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of layers) for (const [k, v] of Object.entries(l ?? {})) {
    const existing = Object.keys(out).find(x => x.toLowerCase() === k.toLowerCase());
    if (existing) delete out[existing];
    out[k] = v;
  }
  return out;
}

/** 接受 npm 包名作为 wire 声明：@ai-sdk/openai-compatible ⇒ chat，@ai-sdk/openai ⇒ responses */
export function wireFromNpm(npm?: string): 'chat' | 'responses' | undefined {
  if (!npm) return undefined;
  if (npm.includes('openai-compatible')) return 'chat';
  if (npm === '@ai-sdk/openai' || npm.includes('/responses')) return 'responses';
  return undefined;
}

/** Codex 官方 [model_providers.ID] 原始表 */
export type RawCodexProvider = {
  name?: string; base_url?: string; env_key?: string; wire_api?: string;
  http_headers?: Record<string, string>; env_http_headers?: Record<string, string>;
  query_params?: Record<string, string>; request_max_retries?: number;
  stream_max_retries?: number; stream_idle_timeout_ms?: number;
  experimental_bearer_token?: string;
  auth_header?: 'Authorization' | 'api-key';  // Azure / 部分网关用 api-key 头
  fallback_profiles?: string[];      // 429 等可重试错误时换 profile（不静默回落）
  no_credential?: boolean;          // 显式声明：本地匿名端点不需要 key
  auth?: { command: string; args?: string[]; timeout_ms?: number; refresh_interval_ms?: number };
};
/** OpenCode providers.ID（V2 复数）/ provider.ID（V1 单数）原始表 */
export type RawOpenCodeProvider = {
  name?: string; npm?: string; env?: string[];
  settings?: Record<string, any>; headers?: Record<string, string>;
  body?: Record<string, any>; compatibility?: string[];
  whitelist?: string[]; blacklist?: string[];
  models?: Record<string, { name?: string; modelID?: string; disabled?: boolean;
    capabilities?: Record<string, any>; limit?: { context?: number; output?: number; input?: number };
    settings?: Record<string, any>; headers?: Record<string, string>; body?: Record<string, any>;
    variants?: Array<{ id: string; settings?: Record<string, any>;
      headers?: Record<string, string>; body?: Record<string, any> }> }>;
};

export type ProfileInputs = {
  codexProviders?: Record<string, RawCodexProvider>;
  openCodeProviders?: Record<string, RawOpenCodeProvider>;
  topLevel?: { model_provider?: string; model?: string; model_catalog_json?: string };
  catalog: ModelCatalog;
  sources?: string[];
};

/** 同名 ID 双读：OpenCode 的 providers 形状补 Codex 缺失项，Codex 的 wire/凭据优先 */
export function buildProfiles(input: ProfileInputs): Map<string, ProviderProfile> {
  const ids = new Set([...Object.keys(input.codexProviders ?? {}), ...Object.keys(input.openCodeProviders ?? {})]);
  const out = new Map<string, ProviderProfile>();
  for (const id of ids) {
    const cx = input.codexProviders?.[id] ?? {};
    const oc = input.openCodeProviders?.[id] ?? {};
    const src = input.sources?.find(s => s.includes('managed')) ?? 'config';
    out.set(id, buildOne(id, cx, oc, input, src));
  }
  return out;
}

function buildOne(id: string, cx: RawCodexProvider, oc: RawOpenCodeProvider,
                  input: ProfileInputs, configSource: string): ProviderProfile {
  const settings = oc.settings ?? {};
  const baseUrl = cx.base_url ?? settings.baseURL ?? settings.endpoint;
  const wireDeclared = Boolean(cx.wire_api || oc.npm);
  const wire = (cx.wire_api as 'chat' | 'responses') ?? wireFromNpm(oc.npm) ?? 'chat';

  // 模型：顶层 model / providers.models 首个可用 / modelID 别名 / 默认
  const modelKeys = Object.entries(oc.models ?? {}).filter(([, v]) => !v.disabled);
  const firstModel = modelKeys[0];
  const catalogId = input.topLevel?.model_provider === id ? input.topLevel?.model : undefined;
  const model = catalogId ?? firstModel?.[0] ?? id;
  // modelID 别名必须取自「被选中的那个 model」，不能恒取 providers.models 的第一项
  const chosenKey = modelKeys.find(([k]) => k === model)?.[0]
    ?? (Object.prototype.hasOwnProperty.call(oc.models ?? {}, model) ? model : undefined);
  const m: any = chosenKey ? (oc.models?.[chosenKey] as any) : undefined;
  const modelIdAlias = m?.modelID;
  const slug = modelIdAlias ?? model;
  const { entry, source } = input.catalog.get(slug);

  // 三级：provider → model → variant（variant 最后生效）
  const variant = m?.variants?.[0];
  const mergedSettings = deepMerge(settings, m?.settings ?? {}, variant?.settings ?? {});
  const headers = mergeHeaders(oc.headers, m?.headers, variant?.headers);
  const body = deepMerge(oc.body ?? {}, m?.body ?? {}, variant?.body ?? {});

  // caps：目录为主，配置 capabilities/limit 覆盖；来源标注不丢
  const capOverride = m?.capabilities ?? {};
  const catalogEntry: CatalogEntry = {
    ...entry,
    contextWindow: m?.limit?.context ?? entry.contextWindow,
    outputLimit: m?.limit?.output ?? entry.outputLimit,
    inputLimit: m?.limit?.input ?? entry.inputLimit,
    toolCall: capOverride.tools ?? entry.toolCall,
    reasoning: (capOverride.reasoning?.supported ?? entry.reasoning),
    structuredOutput: capOverride.structuredOutput ?? entry.structuredOutput,
    supportsParallelToolCalls: capOverride.parallel_tool_calls ?? entry.supportsParallelToolCalls,
  };
  const caps = capsFromCatalog(catalogEntry, source);

  // 差异开关：compat quirks + 已核实的硬事实
  const quirks = oc.compatibility ?? [];
  const request: ProviderProfile['request'] = {
    maxTokensField: quirks.includes('max_completion_tokens') ? 'max_completion_tokens' : 'max_tokens',
    sendStreamOptions: !quirks.includes('drop_stream_options'),
    sendParallelToolCalls: !quirks.includes('no_parallel_tool_calls'),
    temperatureZero: quirks.includes('omit_temperature_zero') ? 'omit' : 'send',
    extraBody: Object.keys(body).length ? body : undefined,
    inject: mergedSettings.reasoningEffort ? { reasoningEffort: 'reasoning_effort' } : undefined,
  };

  // Azure / 部分网关要求 `api-key` 头而非 Authorization: Bearer；
  // 由配置声明（auth_header / settings.authHeader / headers 里出现 api-key 占位），不自动探测
  const apiKeyHeader = cx.auth_header === 'api-key'
    || (settings as any).authHeader === 'api-key'
    || Object.keys(headers).some(k => k.toLowerCase() === 'api-key');
  const auth: ProviderProfile['auth'] = { header: apiKeyHeader ? 'api-key' : 'Authorization',
    noCredential: cx.no_credential === true,
    apiKeyEnv: cx.env_key ?? oc.env?.[0],
    helper: cx.auth ? { command: cx.auth.command, args: cx.auth.args ?? [],
      timeoutMs: cx.auth.timeout_ms ?? 30000, refreshIntervalMs: cx.auth.refresh_interval_ms ?? 300000 }
      : undefined };
  if (cx.experimental_bearer_token) auth.apiKeyEnv = undefined;   // 不鼓励，但程序化可用

  return {
    id, displayName: cx.name ?? oc.name ?? id, wire, wireDeclared,
    baseUrl, chatUrl: chatUrlOf(baseUrl), auth,
    httpHeaders: { ...(cx.http_headers ?? {}), ...headers },
    envHttpHeaders: cx.env_http_headers, queryParams: cx.query_params,
    model, modelIdAlias, caps, catalog: catalogEntry,
    request, compatibility: quirks.length ? quirks : undefined,
    timeouts: { ...DEFAULTS.timeouts,
      requestMs: Number(mergedSettings.timeout ?? DEFAULTS.timeouts.requestMs),
      headerMs: mergedSettings.headerTimeout === false ? undefined : Number(mergedSettings.headerTimeout ?? 300000),
      chunkMs: mergedSettings.chunkTimeout === false ? undefined : Number(mergedSettings.chunkTimeout ?? 900000),
      streamIdleMs: Number(cx.stream_idle_timeout_ms ?? DEFAULTS.timeouts.streamIdleMs) },
    retries: { httpLayer: cx.request_max_retries ?? DEFAULTS.retries.httpLayer,
      samplingLoop: cx.stream_max_retries ?? DEFAULTS.retries.samplingLoop,
      maxCap: DEFAULTS.retries.maxCap },
    fallbackProfiles: Array.isArray(cx.fallback_profiles) ? cx.fallback_profiles.map(String) : undefined,
    configSource,
  };
}

/** 凭据纪律：只解析环境变量名 / helper，绝不把明文写回配置或日志 */
export function resolveCredential(p: ProviderProfile, env: NodeJS.ProcessEnv = process.env):
  { key: string; placeholder: string } {
  if (p.auth.noCredential) return { key: '', placeholder: 'anonymous local endpoint (declared)' };
  if (p.auth.helper) return { key: `helper:${p.auth.helper.command}`,
    placeholder: `credential helper ${p.auth.helper.command} (not executed here)` };
  const name = p.auth.apiKeyEnv;
  if (!name) throw new Error('no env_key / auth helper configured');
  const v = env[name];
  if (!v) throw new Error(`missing credential $${name}`);
  return { key: v, placeholder: `$${name} (set, len=${v.length})` };
}
