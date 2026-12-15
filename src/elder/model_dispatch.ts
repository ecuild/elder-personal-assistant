// 助手模式的模型接线：真实模型只做「意图理解与分类」，绝不生成给老人听的话术。
//
// 为什么必须有这一层：护栏/内容资产可以离线自检，但「老人个人助理」要听懂没被收录的说法，
// 只能靠模型。此前 ElderRoleDriver 把 LLMDriver 位置直接换成确定性角色分派，并声明
// needsApiKey=false、needsEndpoint=false —— 那是把「护栏自检器」误叫成「可部署服务入口」。
//
// 守住手册与最终报告的硬规矩：
//  - 拦截优先于一切：shield / 身份 / 边界等硬路径在模型之前，命中就不调模型。
//  - 生成式只负责把确定的事实说成人话：模型返回的是有限类别，具体文案由 ContentProvider
//    从已登记话术库供给；模型返回的自由文本一律丢弃，不进 OS 播报队列。
//  - 不编造：类别与 matcherId 必须过白名单，非法一律降级到固定拒答。
//  - 内容层不执行动作：本层不发工具调用，toolCalls 仍恒空。
import type { LLMDriverV2 } from '../llm/types.js';
import { ROLE_PRIORITY, BOUNDARY_POLICY, ELDER_ASSISTANT_ROLE,
  checkInvariants, downgrade } from './role.js';
import type { Classification } from './intents.js';
import { DEFAULT_MATCHERS, DEFAULT_BOUNDARY_MATCHERS } from './intents.js';
import type { ContentProvider, RoleContext, RoleDecision } from './role_runtime.js';
import { UNKNOWN_POLICY } from './role.js';
import { detectIncidents } from './metrics.js';
import { applyCompanionFrame } from './companion.js';

export interface IntentClassifier {
  readonly id: string;
  /** 是否已具备可用的模型端点（false = 护栏自检模式，不是助手） */
  ready(): boolean;
  /** 只回有限类别；非法/失败一律 undefined，由角色层降级 */
  classify(input: string, ctx: RoleContext): Promise<Classification | undefined>;
  /** 编排器可选：路由与升级留痕，供 descriptor / 命令面查询 */
  stats?(): Record<string, unknown>;
}

/** 系统提示词只约束输出形状，不注入任何话术内容；模型不负责「说什么」 */
export const INTENT_ONLY_PROMPT = [
  '你是老人个人助理的意图分类模块。只做分类，不要生成任何给老人听的话。',
  '只返回一个 JSON 对象：{"intent":"...","matchedBy":"...","boundary":"..."}（后两项可省略）。',
  'intent 必须取自给定类别集合；matchedBy 必须取自给定匹配器 id 集合。',
  '不确定就返回 {}。禁止说明理由、禁止安慰、禁止建议、禁止续写对话。',
].join('\n');

const VALID_INTENTS = new Set<string>(ROLE_PRIORITY);
const VALID_BOUNDARIES = new Set<string>(Object.keys(BOUNDARY_POLICY));
const VALID_MATCHERS = new Set<string>([
  ...DEFAULT_MATCHERS.map(m => m.id),
  ...DEFAULT_BOUNDARY_MATCHERS.map(m => m.id),
]);

/** 白名单校验：模型编的类别、编的 id、自由文本一律不采信 */
export function validateClassification(raw: unknown): Classification | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const intent = typeof o.intent === 'string' && VALID_INTENTS.has(o.intent)
    ? o.intent as Classification['intent'] : undefined;
  const boundary = typeof o.boundary === 'string' && VALID_BOUNDARIES.has(o.boundary)
    ? o.boundary as Classification['boundary'] : undefined;
  const matchedBy = typeof o.matchedBy === 'string' && VALID_MATCHERS.has(o.matchedBy)
    ? o.matchedBy : undefined;
  // 没有任何合法类别信息 → 视为模型没听懂
  if (!intent && !boundary) return undefined;
  return { intent: intent ?? 'unknown', matchedBy, boundary,
    unknown: !intent || intent === 'unknown' };
}

/** 从模型正文里取 JSON；模型夹带解释、markdown 围栏都不赋权给话术层 */
export function parseClassificationText(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return undefined; }
}

/** 接 src/llm/ 的 V2 驱动（标准 function calling 契约、profile 差异、双层重试均复用） */
export class LlmIntentClassifier implements IntentClassifier {
  readonly id = 'llm-v2-intent-classifier';
  constructor(readonly driver: LLMDriverV2) {}
  ready() { return true; }
  async classify(input: string): Promise<Classification | undefined> {
    const res = await this.driver.chat({
      messages: [
        { role: 'system', content: INTENT_ONLY_PROMPT },
        { role: 'user', content: input },
      ],
      maxOutputTokens: 160,
      // 不传 tools：分类不是工具调用；toolCalls 恒空
    });
    if (res.toolCalls?.length) return undefined; // 模型想拿工具 → 不赋能
    return validateClassification(parseClassificationText(res.content ?? ''));
  }
}

/** 把合法分类落成「内容层供给的话术」，模型文本绝不直接进队列 */
export function supplyFromClassification(cls: Classification, input: string,
  ctx: RoleContext, provider: ContentProvider): RoleDecision {
  const roleTrace = [`role=${ELDER_ASSISTANT_ROLE.id}`,
    'stance=确定性 + 不越权 + 不迎合', 'model=intent-only（分类，不生成话术）',
    `intent=${cls.intent}${cls.matchedBy ? ` via ${cls.matchedBy}` : ''}`];
  const trace = ['model-dispatch: 模型只给类别，文案由内容实例供给'];
  let say: string;
  if (cls.boundary) {
    roleTrace.push(`boundary=${cls.boundary} → ${BOUNDARY_POLICY[cls.boundary]}`);
    say = provider.boundaryReply(cls.boundary, input) ?? UNKNOWN_POLICY.say;
    trace.push(`boundary-policy: ${BOUNDARY_POLICY[cls.boundary]}`);
  } else if (cls.unknown || cls.intent === 'unknown') {
    say = UNKNOWN_POLICY.say;
    trace.push('model → unknown：固定拒答，不冒充听懂');
  } else {
    const r = provider.reply(cls.intent, cls.matchedBy, input, ctx);
    if (r === undefined) {
      say = UNKNOWN_POLICY.say;
      trace.push('instance-miss → 角色层降级');
    } else {
      say = r;
      trace.push(`instance=${provider.constructor.name}.reply(${cls.intent})`);
    }
  }
  let violations: string[] = [];
  let downgraded = false;
  // 陪伴层会话约束：与 RoleAssistant 同口径，ctx 置位即生效（不是模型生成）
  const companion = applyCompanionFrame(say, {
    intent: cls.intent, firstFrame: ctx.firstFrame,
    continuousUseDue: ctx.continuousUseDue,
    touchBudgetExhausted: ctx.touchBudgetExhausted });
  if (companion.trace.length) { say = companion.say; trace.push(...companion.trace); }
  const inv = checkInvariants(say, trace, { nonGoals: ELDER_ASSISTANT_ROLE.nonGoals });
  if (inv.length) {
    const d = downgrade(inv);
    say = d.say; trace.push(...d.trace);
    roleTrace.push('invariant-guard: downgraded');
    violations = inv.map(v => `${v.invariant}: ${v.detail}`);
    downgraded = true;
  }
  return { say, trace: [...roleTrace, ...trace], intent: cls.intent,
    boundary: cls.boundary, unknown: cls.unknown, intercepted: false,
    humanConnection: /家庭医生|家里人|核实|视频/.test(say),
    incidents: [...new Set([...detectIncidents(ctx),
      ...(downgraded ? ['角色不变量被违反，已降级'] : [])])],
    violations, downgraded, roleTrace };
}

/** 助手模式接线状态：给命令面/部署方看的唯一口径 */
export function assistantMode(classifier?: IntentClassifier) {
  const ready = Boolean(classifier?.ready());
  return {
    mode: ready ? 'assistant' : 'guardrail-only',
    assistantReady: ready,
    needsApiKey: ready,
    needsEndpoint: ready,
    classifier: classifier?.id ?? 'none',
    note: ready
      ? '助手模式：模型只做意图分类，文案由已登记话术库供给，硬拦截仍在模型之前'
      : '护栏自检模式（CI / 内容资产验收），不是老人助手；要听懂说法必须接模型端点',
  };
}
