// profile 选择：显式 → model 前缀 → default → 报错，绝不静默回落。
import type { ProviderProfile } from './types.js';
import { resolveCredential } from './profiles.js';

export type Registry = { profiles: Map<string, ProviderProfile>; defaultProfile?: string;
  fallbackOf: Map<string, string[]> };

/** 所有被引用 profile 的凭据必须能取到非空值，否则启动失败并列出全部缺失项 */
export function validateCredentials(reg: Registry, env: NodeJS.ProcessEnv = process.env): string[] {
  const missing: string[] = [];
  for (const p of reg.profiles.values()) {
    try { resolveCredential(p, env); }
    catch (e) { missing.push(`${p.id}: ${(e as Error).message}`); }
  }
  return missing;
}

export function selectProfile(reg: Registry, opts: {
  explicit?: string; model?: string; fallbackOf?: string;
}): ProviderProfile {
  const pick = (id?: string) => id ? reg.profiles.get(id) : undefined;
  // ① 显式：指定了就必须存在，绝不静默回落到 default（违背「不静默回落」不变式）
  if (opts.explicit) {
    const p = pick(opts.explicit);
    if (!p) throw new Error(`explicit profile "${opts.explicit}" not found: `
      + `available [${[...reg.profiles.keys()].join(', ') || 'none'}]`);
    return p;
  }
  let p: ProviderProfile | undefined;
  // ② model 前缀 / 别名匹配（qwen/*、glm/*、kimi/* 或 profile.model 完全一致）
  if (opts.model) {
    const prefix = opts.model.split('/')[0];
    p = pick(prefix) ?? [...reg.profiles.values()].find(q =>
      q.model === opts.model || q.modelIdAlias === opts.model || q.catalog?.slug === opts.model);
    if (p) return p;
  }
  // ③ 429 换 profile（不静默）
  const fb = opts.fallbackOf ? reg.fallbackOf.get(opts.fallbackOf) : undefined;
  for (const id of fb ?? []) { const q = pick(id); if (q) return q; }
  // ④ default
  p = pick(reg.defaultProfile);
  if (p) return p;
  throw new Error('no provider profile selected: set model_provider (Codex) / model (OpenCode) / CODEX_LLM_PROFILE');
}
