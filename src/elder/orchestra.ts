// 简易二模型编排：本地小模型（约 1.7B）先跑，没接住才升云端大模型。
// 2 API 架构：两端各有自己的 base_url 与 env_key，凭据隔离，不共享、不自动探测。
//
// 刻意只做 cascade 一种策略，不引新依赖、不加新表、不做并发 fan-out / 投票 / 成本打分：
// 用户口径是「简易做一些，不要下额外的毒」。所以编排面只有一条规则，且完全复用
// src/llm/ 已有的 profile 差异、能力目录、双层重试与 llm_call 落库。
//
// 三条不变式沿用上一轮的模型接线口径：
//  - 模型只做意图分类，话术仍由 content provider 逐字供给（validateClassification 白名单不变）
//  - 硬拦截（shield / 身份 / 边界）在模型之前，命中则模型调用数为 0
//  - 任何一侧失败都回到固定拒答，不静默、不编造、不把模型文本直接播出
import type { LLMDriverV2 } from '../llm/types.js';
import { createLLMV2 } from '../llm/driver.js';
import { loadLlmConfig } from '../llm/config.js';
import type { WireTransport } from '../llm/transport.js';
import type { IntentClassifier } from './model_dispatch.js';
import { LlmIntentClassifier } from './model_dispatch.js';
import type { Classification } from './intents.js';
import type { RoleContext } from './role_runtime.js';

export type OrchestraTier = 'local' | 'cloud' | 'none';
export type RouteRecord = { input: string; tier: OrchestraTier;
  reason: string; escalated: boolean };

export type OrchestraConfig = { local: string; cloud: string };

/** 从 [orchestra] 段 / 环境变量取两个 profile id；缺一即报错，绝不静默挑一个。
 *  凭据由各自 profile 的 env_key 解析，见 createLLMV2 的 validateCredentials。 */
export function resolveOrchestraIds(opts: {
  codexHome: string; cwd: string; gitRoot?: string; env?: NodeJS.ProcessEnv;
}): OrchestraConfig {
  const env = opts.env ?? process.env;
  const cfg = loadLlmConfig({ codexHome: opts.codexHome, cwd: opts.cwd,
    gitRoot: opts.gitRoot, env });
  const local = cfg.orchestra?.local ?? env.CODEX_LLM_LOCAL_PROFILE;
  const cloud = cfg.orchestra?.cloud ?? env.CODEX_LLM_CLOUD_PROFILE;
  if (!local || !cloud) throw new Error('orchestra 需要 [orchestra] 段的 local / cloud 两个 profile id'
    + '（或 CODEX_LLM_LOCAL_PROFILE / CODEX_LLM_CLOUD_PROFILE）');
  if (local === cloud) throw new Error(`orchestra local 与 cloud 必须是不同 profile：${local}`);
  for (const id of [local, cloud])
    if (!cfg.registry.profiles.has(id))
      throw new Error(`orchestra profile "${id}" 不存在：可用 [${[...cfg.registry.profiles.keys()].join(', ') || 'none'}]`);
  return { local, cloud };
}

/**
 * 两级分类器：本地小模型给得出合法非 unknown 类别就直接用；
 * 否则（unknown / 非法 / 报错）升云端大模型一次；仍不行则 undefined，由角色层固定拒答。
 */
export class TwoTierClassifier implements IntentClassifier {
  readonly id = 'two-tier-orchestra';
  readonly routes: RouteRecord[] = [];
  localCalls = 0;
  cloudCalls = 0;
  escalations = 0;
  constructor(readonly local: IntentClassifier, readonly cloud: IntentClassifier,
    readonly config: OrchestraConfig) {}
  ready() { return this.local.ready() && this.cloud.ready(); }

  async classify(input: string, ctx: RoleContext): Promise<Classification | undefined> {
    // ① 本地小模型：便宜、可离线、低延迟
    this.localCalls++;
    let first: Classification | undefined;
    try { first = await this.local.classify(input, ctx); } catch { first = undefined; }
    if (first && (first.boundary || (!first.unknown && first.intent !== 'unknown'))) {
      this.routes.push({ input, tier: 'local',
        reason: first.boundary ? '本地模型给出边界类别' : '本地模型给出合法意图类别', escalated: false });
      return first;
    }
    const reason = first ? (first.boundary ? '本地边界' : '本地 unknown')
      : '本地模型非法输出或失败';
    // ② 只升一次，不链式升级、不并发 fan-out
    this.escalations++; this.cloudCalls++;
    let second: Classification | undefined;
    try { second = await this.cloud.classify(input, ctx); } catch { second = undefined; }
    if (second) {
      this.routes.push({ input, tier: 'cloud', reason, escalated: true });
      return second;
    }
    this.routes.push({ input, tier: 'none',
      reason: `${reason}；云端模型也非法或失败`, escalated: true });
    return undefined;
  }

  stats() {
    return { strategy: 'cascade', localProfile: this.config.local,
      cloudProfile: this.config.cloud, localCalls: this.localCalls,
      cloudCalls: this.cloudCalls, escalations: this.escalations,
      escalationRule: '本地 unknown / 非法 / 失败 → 升云端一次',
      routes: this.routes };
  }
}

/** 工厂：为两个 profile 各构造 V2 驱动，复用同一套接入层 */
export async function createTwoTier(opts: {
  codexHome: string; cwd: string; gitRoot?: string; env?: NodeJS.ProcessEnv;
  injectTransport?: WireTransport; sessionId?: string;
  db?: { prepare(sql: string): { run(...a: any[]): unknown } };
}): Promise<TwoTierClassifier> {
  const ids = resolveOrchestraIds(opts);
  const base = { codexHome: opts.codexHome, cwd: opts.cwd, gitRoot: opts.gitRoot,
    env: opts.env, injectTransport: opts.injectTransport, sessionId: opts.sessionId, db: opts.db };
  const a = await createLLMV2({ ...base, explicitProfile: ids.local });
  const b = await createLLMV2({ ...base, explicitProfile: ids.cloud });
  return new TwoTierClassifier(new LlmIntentClassifier(a.driver as LLMDriverV2),
    new LlmIntentClassifier(b.driver as LLMDriverV2), ids);
}
