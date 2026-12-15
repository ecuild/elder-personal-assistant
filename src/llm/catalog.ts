// 能力目录：models.dev 形状 ∩ Codex model catalog 形状；未知模型走保守假设并标注来源。
import type { CatalogEntry, DriverCapabilities, CapabilitySource } from './types.js';

/** 内置目录：只放有官方口径的少数条目，其余由 config 的 models.* 或 catalog 文件补充 */
export const BUILTIN_CATALOG: CatalogEntry[] = [
  { slug: 'deepseek-chat', displayName: 'DeepSeek Chat', contextWindow: 128000, outputLimit: 8000,
    toolCall: true, reasoning: false, structuredOutput: true, temperature: true,
    supportsParallelToolCalls: true, inputModalities: ['text'],
    truncationPolicy: { mode: 'tokens', limit: 10000 } },
  { slug: 'deepseek-reasoner', displayName: 'DeepSeek Reasoner', contextWindow: 128000,
    outputLimit: 32000, toolCall: true, reasoning: true, temperature: true,
    interleavedField: 'reasoning_content', supportsParallelToolCalls: true,
    inputModalities: ['text'], truncationPolicy: { mode: 'tokens', limit: 10000 } },
  { slug: 'qwen-plus', displayName: 'Qwen Plus', contextWindow: 131072, outputLimit: 8192,
    toolCall: true, reasoning: true, temperature: true, supportsParallelToolCalls: false,
    inputModalities: ['text'], interleavedField: 'reasoning_content' },
  { slug: 'glm-4.6', displayName: 'GLM-4.6', contextWindow: 200000, outputLimit: 8192,
    toolCall: true, reasoning: true, temperature: true,
    interleavedField: 'reasoning_content', inputModalities: ['text'] },
  { slug: 'kimi-k2', displayName: 'Kimi K2', contextWindow: 128000, outputLimit: 8192,
    toolCall: true, reasoning: true, temperature: true, inputModalities: ['text'] },
  { slug: 'gpt-4o-mini', displayName: 'GPT-4o mini', contextWindow: 128000, outputLimit: 16384,
    toolCall: true, structuredOutput: true, temperature: true,
    supportsParallelToolCalls: true, inputModalities: ['text', 'image'],
    truncationPolicy: { mode: 'tokens', limit: 10000 } },
];

/** OpenCode 官方对未入目录模型的保守假设：明说 fallback assumptions, not detected capabilities */
export const FALLBACK_ASSUMPTIONS: CatalogEntry = {
  slug: '*', contextWindow: 200000, outputLimit: 32000,
  toolCall: true, structuredOutput: false, temperature: true,
  inputModalities: ['text', 'image'],
};

export class ModelCatalog {
  private map = new Map<string, CatalogEntry>();
  constructor(entries: CatalogEntry[] = BUILTIN_CATALOG) { for (const e of entries) this.map.set(e.slug, e); }
  add(e: CatalogEntry) { this.map.set(e.slug, e); }
  get(slug: string): { entry: CatalogEntry; source: CapabilitySource } {
    const hit = this.map.get(slug) ?? this.matchByAlias(slug);
    return hit ? { entry: hit, source: 'catalog' }
      : { entry: { ...FALLBACK_ASSUMPTIONS, slug }, source: 'fallback-assumption' };
  }
  /** modelID 别名 / author/slug / tag:version 形态的宽松匹配 */
  private matchByAlias(slug: string): CatalogEntry | undefined {
    const short = slug.split('/').pop()?.split(':')[0] ?? slug;
    return this.map.get(short);
  }
  size() { return this.map.size; }
}

export function capsFromCatalog(e: CatalogEntry, source: CapabilitySource): DriverCapabilities {
  return {
    tools: e.toolCall !== false,
    toolChoice: e.toolCall === false ? 'none' : 'partial',   // 未实测不宣称 full
    jsonSchema: Boolean(e.structuredOutput),
    streaming: true,
    streamUsage: true,
    reasoning: e.interleavedField ? 'plaintext' : (e.reasoning ? 'plaintext' : 'none'),
    reasoningEcho: e.interleavedField ? 'required' : 'optional',
    parallelToolCalls: e.supportsParallelToolCalls !== false,
    maxTemperature: e.temperature === false ? undefined : undefined,
    contextWindow: e.contextWindow,
    outputLimit: e.outputLimit,
    source,
  };
}
