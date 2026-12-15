// 双读官方配置键 + 受管层/同名去重 + CODEX_LLM_* 兼容层 + cc 式 debug 面。
import fs from 'node:fs';
import path from 'node:path';
import { parseToml, parseJsonc } from '../config_parse.js';
import { ModelCatalog, BUILTIN_CATALOG, capsFromCatalog, FALLBACK_ASSUMPTIONS } from './catalog.js';
import { buildProfiles, chatUrlOf, type RawCodexProvider, type RawOpenCodeProvider } from './profiles.js';
import type { Registry } from './registry.js';
import type { ProviderProfile } from './types.js';

export type LlmConfig = {
  registry: Registry;
  sources: string[];
  warnings: string[];
  credentialPlaceholders: string[];
  explicitProfile?: string;
  /** 二模型编排：本地小模型 + 云端大模型，均为 registry 里的 profile id */
  orchestra?: { local?: string; cloud?: string };
};

/** 同名 profile 跨配置层合并：嵌套对象递归合并（http_headers/settings/models 不丢键），数组与标量后者替换 */
const deepMergeObj = (...layers: Array<Record<string, any>>) => {
  const acc: Record<string, any> = {};
  const merge = (a: any, b: any): any => (b && typeof b === 'object' && !Array.isArray(b)
    && a && typeof a === 'object' && !Array.isArray(a))
    ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])]
      .map(k => [k, b[k] === undefined ? a[k] : merge(a[k], b[k])]))
    : (b === undefined ? a : b);
  for (const x of layers) for (const [k, v] of Object.entries(x ?? {})) acc[k] = merge(acc[k], v);
  return acc;
};

export function loadLlmConfig(opts: { codexHome: string; cwd: string; gitRoot?: string;
  env?: NodeJS.ProcessEnv; }): LlmConfig {
  const env = opts.env ?? process.env;
  const sources: string[] = ['builtin-defaults'];
  const warnings: string[] = [];
  let codex: Record<string, RawCodexProvider> = {};
  let oc: Record<string, RawOpenCodeProvider> = {};
  let top: { model_provider?: string; model?: string; model_catalog_json?: string } = {};
  let orchestra: { local?: string; cloud?: string } = {};
  const catalog = new ModelCatalog(BUILTIN_CATALOG);

  const kindOf = (p: string, declared?: 'toml' | 'jsonc'): 'toml' | 'jsonc' =>
    declared ?? (/\.(json|jsonc)$/i.test(p) ? 'jsonc' : 'toml');
  const safeErr = (e: unknown): string => {
    // 解析器的 message 常回显源码片段；配置可能含凭据变量名等，不能整段进 warnings
    const first = String((e as Error).message ?? 'parse error').split('\n')[0];
    return first.slice(0, 160);
  };
  const readLayer = (p: string, declared?: 'toml' | 'jsonc', isManaged = false) => {
    if (!fs.existsSync(p)) return;
    const kind = kindOf(p, declared);
    try {
      const raw = kind === 'toml' ? parseToml(fs.readFileSync(p, 'utf8'))
        : parseJsonc(fs.readFileSync(p, 'utf8'));
      sources.push(isManaged ? `managed(highest):${p}` : p);
      const cx = (raw as any).model_providers as Record<string, RawCodexProvider> | undefined;
      const prov = ((raw as any).providers ?? (raw as any).provider) as Record<string, RawOpenCodeProvider> | undefined;
      // 同名 ID：受管层 > 项目 > 全局（后者覆盖前者）
      codex = deepMergeObj(codex, cx ?? {});
      oc = deepMergeObj(oc, prov ?? {});
      if ((raw as any).model_provider) top.model_provider = String((raw as any).model_provider);
      // Codex 根 model 是模型 slug；OpenCode 根 model 是 "provider/model" 选择符（可带 #variant）。
      // 两者语义不同：JSONC 的只用来补 default profile，不得覆盖 TOML 已给定的 slug。
      if ((raw as any).model) {
        const m = String((raw as any).model);
        if (kind === 'jsonc' && m.includes('/')) {
          const [prov, ...rest] = m.split('/');
          top.model_provider ??= prov;
          top.model ??= rest.join('/').split('#')[0];
        } else top.model = m;
      }
      if ((raw as any).model_catalog_json) top.model_catalog_json = String((raw as any).model_catalog_json);
      if ((raw as any).orchestra) orchestra = { ...orchestra, ...(raw as any).orchestra };
      if ((raw as any).models) for (const [slug, v] of Object.entries((raw as any).models as any))
        catalog.add({ slug, ...(v as any) });
      // Codex 要求顶层键写在第一个 TOML 表之前；解析后位置信息已丢失，
      // 只在文档与 debug 面声明该约束，不据此误报（避免对合法配置产生假警告）。
    } catch (e) { warnings.push(`config layer ${p} [${kind}]: ${safeErr(e)}`); }
  };

  readLayer('/etc/codex/config.toml');
  readLayer(path.join(opts.codexHome, 'config.toml'));
  if (opts.gitRoot) {
    const rel = path.relative(opts.gitRoot, opts.cwd);
    let cur = opts.gitRoot;
    for (const seg of ['', ...rel.split(path.sep).filter(Boolean)]) {
      if (seg) cur = path.join(cur, seg);
      readLayer(path.join(cur, '.codex', 'config.toml'));
    }
  }
  for (const f of ['opencode.json', 'opencode.jsonc']) readLayer(path.join(opts.cwd, f));
  if (env.OPENCODE_CONFIG) readLayer(env.OPENCODE_CONFIG);
  if (env.OPENCODE_CONFIG_CONTENT) {
    try {
      const raw = parseJsonc(env.OPENCODE_CONFIG_CONTENT);
      codex = deepMergeObj(codex, (raw as any).model_providers ?? {});
      oc = deepMergeObj(oc, (raw as any).providers ?? (raw as any).provider ?? {});
      // 与 readLayer 一致：OpenCode 根 model 是 provider/model 选择符，用来定 default，不是覆盖 slug
      const m = (raw as any).model ? String((raw as any).model) : undefined;
      if (m?.includes('/')) {
        const [prov, ...rest] = m.split('/');
        top.model_provider ??= prov;
        top.model ??= rest.join('/').split('#')[0];
      } else if (m) top.model = m;
      if ((raw as any).model_provider) top.model_provider = String((raw as any).model_provider);
      if ((raw as any).orchestra) orchestra = { ...orchestra, ...(raw as any).orchestra };
      sources.push('OPENCODE_CONFIG_CONTENT');
    } catch (e) { warnings.push(`inline config: ${safeErr(e)}`); }
  }
  const managed = env.CODEX_MANAGED_CONFIG;
  if (managed) readLayer(managed, undefined, true);

  // catalog 文件（Codex model_catalog_json / model_catalog_url 只取本地文件形态）
  if (top.model_catalog_json) {
    const f = path.resolve(opts.cwd, top.model_catalog_json);
    if (fs.existsSync(f)) {
      try { const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        for (const e of (j.models ?? [])) catalog.add({
          slug: e.slug, displayName: e.display_name, contextWindow: e.context_window,
          outputLimit: e.max_output_tokens, defaultReasoningLevel: e.default_reasoning_level,
          supportsParallelToolCalls: e.supports_parallel_tool_calls,
          truncationPolicy: e.truncation_policy, inputModalities: e.input_modalities,
          baseInstructions: e.base_instructions,
        });
        sources.push(f);
      } catch (e) { warnings.push(`model_catalog_json: ${safeErr(e)}`); }
    }
  }

  const profiles = buildProfiles({ codexProviders: codex,
    openCodeProviders: oc, topLevel: top, catalog, sources });
  // 把每个 profile 声明的 fallback_profiles 汇总成 registry 索引，selectProfile 的 ③ 才有数据
  const fallbackOf = new Map<string, string[]>();
  for (const p of profiles.values())
    if (p.fallbackProfiles?.length) fallbackOf.set(p.id, p.fallbackProfiles);
  const registry: Registry = { profiles,
    defaultProfile: top.model_provider, fallbackOf };

  // CODEX_LLM_* 兼容层：逐字节等价的旧三变量语义，合成一个名为 legacy 的 profile
  if (env.CODEX_LLM_BASE_URL || env.CODEX_LLM_MODEL || env.CODEX_LLM_API_KEY) {
    const id = 'legacy-env';
    registry.profiles.set(id, legacyProfile(id, env));
    registry.defaultProfile ??= id;
    sources.push('env:CODEX_LLM_*');
  }
  if (env.CODEX_LLM_PROFILE) {
    // 不把不存在的 profile 写成 default（否则 selectProfile 报的错与 warning 对不上）
    if (!registry.profiles.has(env.CODEX_LLM_PROFILE))
      warnings.push(`CODEX_LLM_PROFILE=${env.CODEX_LLM_PROFILE} has no matching profile (ignored)`);
    else registry.defaultProfile = env.CODEX_LLM_PROFILE;
  }

  // 占位串与 loadLlmConfig 使用的 env 一致，绝不携带 key 明文
  const credentialPlaceholders = [...registry.profiles.values()]
    .map(p => `${p.id}: ${credentialStatus(p, env)}`);
  return { registry, sources, warnings, orchestra,
    credentialPlaceholders, explicitProfile: env.CODEX_LLM_PROFILE };
}

/** 旧实现语义：base + /chat/completions，temperature:0，Authorization: Bearer */
export function legacyProfile(id: string, env: NodeJS.ProcessEnv = process.env): ProviderProfile {
  return {
    id, displayName: 'CODEX_LLM_* env compatibility', wire: 'chat', wireDeclared: false,
    chatUrl: chatUrlOf(env.CODEX_LLM_BASE_URL ?? 'https://api.openai.com/v1'),
    auth: { header: 'Authorization', apiKeyEnv: 'CODEX_LLM_API_KEY' },
    model: env.CODEX_LLM_MODEL ?? 'gpt-4o-mini',
    caps: capsFromCatalog({ ...FALLBACK_ASSUMPTIONS, slug: env.CODEX_LLM_MODEL ?? 'gpt-4o-mini' },
      'fallback-assumption'),
    request: { maxTokensField: 'max_tokens', sendStreamOptions: false,
      sendParallelToolCalls: false, temperatureZero: 'send' },
    timeouts: { requestMs: 120000, streamIdleMs: 300000 },
    retries: { httpLayer: 4, samplingLoop: 5, maxCap: 100 },
    configSource: 'env:CODEX_LLM_*',
  };
}
/** 只报占位与缺失状态，绝不展示 key 明文 */
export function credentialStatus(p: ProviderProfile, env: NodeJS.ProcessEnv = process.env): string {
  if (p.auth.helper) return `helper ${p.auth.helper.command} (not executed here)`;
  const name = p.auth.apiKeyEnv;
  if (!name) return '(none configured)';
  return env[name] ? `$${name} (set, not shown)` : `$${name} (MISSING)`;
}

/** cc 式可观测：生效层、能力来源、quirks、上下文成本、降级状态、凭据占位 */
export function llmDebug(c: LlmConfig, p?: ProviderProfile, extra?: {
  transportState?: string; contextCost?: string; }): string {
  const lines = [
    'effective config layers (low → high):',
    ...c.sources.map((s, i) => `  ${i + 1}. ${s}`),
    `warnings: ${c.warnings.length ? c.warnings.join('; ') : 'none'}`,
    `profiles: ${[...c.registry.profiles.keys()].join(', ') || '(none)'}`,
    `default profile: ${c.registry.defaultProfile ?? '(unset)'}`,
  ];
  if (p) lines.push(
    `active profile: ${p.id} (wire=${p.wire}, ${p.wireDeclared ? 'explicit' : 'default-inferred'}, source=${p.configSource})`,
    `capabilities: tools=${p.caps.tools} tool_choice=${p.caps.toolChoice} reasoning=${p.caps.reasoning} [${p.caps.source}]`,
    `fallback assumptions: ${p.caps.source === 'fallback-assumption' ? 'IN USE (not detected capabilities)' : 'NONE'}`,
    `compatibility quirks: [${(p.compatibility ?? []).join(', ') || 'none'}]`,
    `context cost: catalog.context=${p.caps.contextWindow ?? 'unknown'} output=${p.caps.outputLimit ?? 'unknown'} ${extra?.contextCost ?? ''}`,
    `transport: ${extra?.transportState ?? 'http (runtime sticky state: not available in static config)'}`,
    `credential: ${c.credentialPlaceholders.find(s => s.startsWith(`${p.id}: `))
      ?.slice(p.id.length + 2) ?? credentialStatus(p)}`,
  );
  return lines.join('\n');
}
