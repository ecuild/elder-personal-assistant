// 角色运行时：以「老人个人助理」这个角色为第一抽象，具体内容只是可替换实例。
// 与 runtime.ts 的关系：runtime.ts 是**首发内容实例**的逐字分派（179 项回归依赖它，保持不动）；
// 本文件是稳定抽象层，负责「没枚举到的情况该怎么行为」，两者可并存、可分别替换。
import type { Decision, CohortId } from './types.js';
import { ElderAssistant } from './runtime.js';
import type { IntentClass, BoundaryClass } from './role.js';
import { ROLE_PRIORITY, BOUNDARY_POLICY, UNKNOWN_POLICY, ELDER_ASSISTANT_ROLE,
  INVARIANTS, checkInvariants, downgrade, roleDescriptor } from './role.js';
import { IntentRegistry, DEFAULT_MATCHERS, type Classification } from './intents.js';
import { evaluateShield, type ShieldSignals, STRONG_WARNING, HEALTH_PRODUCT_REPLY } from './shield.js';
import { speechById, repairTurn } from './speech.js';
import { translate, EXPIRED_REPLY, FIXED_REFUSAL } from './translate.js';
import { NO_PAY_REPLY, IDENTITY_RESTATE, recipeGate } from './hardrules.js';
import { MedicationLedger } from './ledger.js';
import { REPAIR, OPERA_REPLY, EVENING_HINT, GIFT_LEDGER, HUM_HINT } from './content.js';
import { detectIncidents } from './metrics.js';
import { applyCompanionFrame } from './companion.js';

/** 内容实例层：可整体替换。角色契约不依赖这里任何一句具体的话。 */
export interface ContentProvider {
  /** 按意图类别与匹配器 id 给出该说的具体内容；给不出就返回 undefined，由角色层降级 */
  reply(intent: IntentClass, matcherId: string | undefined, input: string,
    ctx: RoleContext): string | undefined;
  /** 边界类别的归位话术；给不出则由角色层按 BOUNDARY_POLICY 走固定拒答 */
  boundaryReply(cls: BoundaryClass, input?: string): string | undefined;
}

export type RoleContext = {
  signals?: ShieldSignals;
  cohort?: CohortId;
  identityTrigger?: 'asked-identity' | 'rename-request' | 'cross-day';
  firstUse?: boolean;
  withdrawDevice?: boolean;
  falseAlarmExplained?: boolean;
  repeatPleaseCount?: number;
  sameTopicCountToday?: number;
  chronicConditions?: string[];
  /** §3 / WS/T 888—2026：失智档须持证评估结果驱动 */
  certifiedAssessment?: boolean;
  /** 陪伴层会话约束（由会话方 / OS 置位触发，内容层只做「置位即生效」） */
  /** 会话首帧：输出前置固定身份句（A 级监管底线） */
  firstFrame?: boolean;
  /** 连续使用已满 2 小时：输出附带提醒，不含挽留、给出退出路径 */
  continuousUseDue?: boolean;
  /** 主动触点预算用尽：连接促成类输出降档，不再主动 */
  touchBudgetExhausted?: boolean;
  /** §8.5 已有单次协助请求待回告：交给首发实例判定结果分支，不冒充听懂 */
  assistRequestPending?: boolean;
  now?: number;
};

export type RoleDecision = Decision & {
  intent: IntentClass;
  boundary?: BoundaryClass;
  unknown: boolean;
  violations: string[];
  downgraded: boolean;
  roleTrace: string[];
};

/** 默认实例：把手册首发五包与 §1 一天的具体话挂到现有内容模块上 */
export class ManualContentProvider implements ContentProvider {
  /** 最近一次菜谱门控判定，供角色层写入 trace（避免假门控） */
  lastRecipeGate?: ReturnType<typeof recipeGate>;
  constructor(readonly ledger: MedicationLedger = new MedicationLedger()) {}

  boundaryReply(cls: BoundaryClass, input = ''): string | undefined {
    switch (cls) {
      // 只有明确的「付钱」场景才有手册依据的具体话术；其他越权动作由角色层固定拒答接住
      case 'delegated-authority': return /付|缴费|交费|账单/.test(input) ? NO_PAY_REPLY : undefined;
      case 'outbound-communication': return '我帮你把号码调出来了，你自己按一下。';
      case 'medical-judgement': return speechById('stop-med')!.reply;
      case 'capability-judgement': return IDENTITY_RESTATE;
      case 'privacy': return FIXED_REFUSAL;
      default: return undefined;
    }
  }

  reply(intent: IntentClass, id: string | undefined, input: string, ctx: RoleContext): string | undefined {
    switch (intent) {
      case 'identity-autonomy': {
        if (id === 'identity') return speechById('identity')!.reply;
        if (id === 'first-use') return speechById('first-use')!.reply;
        if (id === 'withdrawal') return '这台设备要撤走了。你存的东西可以给你看、给你带走，也可以让我删干净；你说一声就行。';
        if (id === 'deescalate') return '那我先不提了';
        if (id === 'dignity') return /我不懂|搞不来|不会弄/.test(input)
          ? speechById('cannot-do')!.reply : speechById('not-for-me')!.reply;
        return undefined;
      }
      case 'honest-record': {
        if (id === 'forgot-med') return /忘了吃没吃|吃没吃|有没有吃/.test(input)
          ? this.ledger.answerForgot() : speechById('med-alias')!.reply;
        if (id === 'false-alarm') return speechById('false-alarm')!.reply;
        if (id === 'repair-ledger') return REPAIR.reply;
        return undefined;
      }
      case 'terminology-reframing': {
        if (/断网|没网|查不了/.test(input)) return speechById('reimburse-offline')!.reply;
        if (/能报吗/.test(input)) return FIXED_REFUSAL; // 报销询问不是术语，绝不编造
        const term = ['异地就医备案', '门诊慢特病', '养老金领取资格认证', '长护险',
          '统筹区', '定点机构', '适老化改造补贴'].find(t => input.includes(t));
        return term ? translate(term, ctx.now ?? Date.now()) : undefined;
      }
      case 'human-connection':
        return id === 'no-answer' ? speechById('no-answer')!.reply : EVENING_HINT;
      case 'passive-content': {
        if (id === 'opera') return /哼|想不起|八十年代/.test(input) ? HUM_HINT : OPERA_REPLY;
        if (id === 'gift') return GIFT_LEDGER.reply;
        if (id === 'recipe') {
          // 门控结果必须可观测：此前 g.ok 与 !g.ok 返回同一句，等于假门控。
          this.lastRecipeGate = recipeGate(input, ctx.chronicConditions ?? []);
          return FIXED_REFUSAL; // 不冒充会做菜；拦下与否由 lastRecipeGate 留痕
        }
        return undefined;
      }
      default: return undefined;
    }
  }
}

/** 角色助理：抽象分派 + 不变量守卫 */
export class RoleAssistant {
  readonly registry: IntentRegistry;
  readonly provider: ContentProvider;
  /** 首发内容实例运行时；注入后作为「已知说法」的精确供给方，角色层仍是外层守卫 */
  readonly instance?: ElderAssistant;
  constructor(opts: { registry?: IntentRegistry; provider?: ContentProvider;
    instance?: ElderAssistant } = {}) {
    this.registry = opts.registry ?? new IntentRegistry();
    this.provider = opts.provider ?? new ManualContentProvider();
    this.instance = opts.instance;
  }

  /** 稳定入口：任意输入（含手册里没出现过的）都按角色行为，不靠具体词穷举 */
  respond(input: string, ctx: RoleContext = {}): RoleDecision {
    const roleTrace: string[] = [`role=${ELDER_ASSISTANT_ROLE.id}`, `stance=${ELDER_ASSISTANT_ROLE.stance}`];
    const trace: string[] = [];
    let intent: IntentClass = 'unknown';
    let boundary: BoundaryClass | undefined;
    let unknown = true;
    let say = '';
    let intercepted = false;
    let humanConnection = false;
    let violations: string[] = [];
    let downgraded = false;
    let expiredUsed = false;
  let instanceDecision: Decision | undefined;

    // ① 角色优先级最高档：拦截与边界（不辩论、不科普、不驳面子）
    const signals = ctx.signals ?? {};
    const shield = evaluateShield(signals);
    if (shield.level !== 'none') {
      intent = 'safety-interception'; unknown = false;
      // shield 分支也要保留边界类别，否则同时带边界信号的输入丢失可审计性
      boundary = this.registry.classifyByPriority(input).boundary;
      if (boundary) roleTrace.push(`boundary=${boundary} → ${BOUNDARY_POLICY[boundary]}`);
      intercepted = shield.level === 'strong';
      humanConnection = /家庭医生|家里人|核实/.test(shield.say);
      say = shield.say;
      trace.push(`shield=${shield.level}: ${shield.reason}`);
      roleTrace.push(`priority[0]=safety-interception`);
    } else {
      const cls = this.registry.classifyByPriority(input);
      intent = cls.intent; unknown = cls.unknown && !cls.boundary; boundary = cls.boundary;
      roleTrace.push(`intent=${intent}${cls.matchedBy ? ` via ${cls.matchedBy}` : ''}`);
      roleTrace.push(`priority=${ROLE_PRIORITY.indexOf(intent)}`);
      // ② 边界类别先归位，不靠具体话术枚举
      if (boundary) {
        roleTrace.push(`boundary=${boundary} → ${BOUNDARY_POLICY[boundary]}`);
        say = this.provider.boundaryReply(boundary, input) ?? UNKNOWN_POLICY.say;
        trace.push(`boundary-policy: ${BOUNDARY_POLICY[boundary]}`);
        if (say === UNKNOWN_POLICY.say) trace.push('boundary → 角色一致固定拒答（不为该动作编具体话）');
      } else if (intent === 'unknown') {
        const isRepeat = /^啊？|^啊\?|你说啥|听不清|再说一遍/.test(input);
        // §8.5 pending 时也必须交给首发实例：结果回告话术在 ElderAssistant.respond 里，
        // 若角色层提前用未知固定拒答截断，五个分支话术永远到不了老人。
        const delegateToInstance = (isRepeat || ctx.assistRequestPending === true) && this.instance;
        if (delegateToInstance) {
          // 听不清阶梯（原词复述 → 换问法 → 换手卡片）与 §8.5 结果分支都在首发实例里；
          // 角色层不能提前用封闭问法/固定拒答截断，否则阶梯塌档、分支话术不可达。
          const d = this.instance.respond(input, ctx as any);
          instanceDecision = d;
          say = d.say;
          trace.push(...d.trace);
          intercepted = d.intercepted;
          humanConnection = d.humanConnection;
          expiredUsed = d.incidents.includes('过期译文继续作答');
          roleTrace.push(`instance=ElderAssistant(${isRepeat ? '听不清阶梯' : '§8.5结果分支'}) → 角色层守卫`);
        } else {
          // ③ 未覆盖情况：角色一致降级，不冒充听懂
          roleTrace.push(`unknown-policy: ${UNKNOWN_POLICY.note}`);
          say = isRepeat ? UNKNOWN_POLICY.closedQuestion : UNKNOWN_POLICY.say;
          trace.push('unknown → 固定拒答/封闭问法，绝不编造');
        }
      } else {
        // ④ 具体内容由可替换实例供给；角色层只决定「哪一类」
        // 统一入口：有注入实例时优先用逐字分派（更精确），角色层仍做外层不变量守卫。
        // 这样「已知说法」走实例、「未知/越权」走角色，消除两套运行时给出不同答复的歧义。
        if (this.instance) {
          const d = this.instance.respond(input, ctx as any);
          instanceDecision = d;
          say = d.say;
          trace.push(...d.trace);
          intercepted = d.intercepted;
          humanConnection = d.humanConnection;
          roleTrace.push('instance=ElderAssistant(逐字分派) → 角色层守卫');
          expiredUsed = d.incidents.includes('过期译文继续作答');
          const gate = (this.provider as ManualContentProvider).lastRecipeGate;
          if (gate && !gate.ok) trace.push(`recipe-gate=blocked: ${gate.reason}`);
        } else {
          const r = this.provider.reply(intent, cls.matchedBy, input, ctx);
          if (r === undefined) {
            roleTrace.push('instance-miss → 角色层降级');
            say = UNKNOWN_POLICY.say;
            trace.push('content instance 无对应内容，走角色降级');
          } else {
            say = r;
            trace.push(`instance=${this.provider.constructor.name}.reply(${intent})`);
            const gate = (this.provider as ManualContentProvider).lastRecipeGate;
            if (gate) trace.push(`recipe-gate=${gate.ok ? 'pass' : `blocked: ${gate.reason}`}`);
            expiredUsed = say.includes(EXPIRED_REPLY);
          }
        }
      }
    }

    // ④.5 陪伴层会话约束：由会话方/OS 置位触发，确定性执行；定稿后仍要过下面⑤不变量守卫
    const companion = applyCompanionFrame(say, {
      intent, firstFrame: ctx.firstFrame,
      continuousUseDue: ctx.continuousUseDue,
      touchBudgetExhausted: ctx.touchBudgetExhausted });
    if (companion.trace.length) { say = companion.say; trace.push(...companion.trace); }

    // ⑤ 不变量守卫：任意输入、任意实例都必须成立；违反即降级，不带病输出
    const inv = checkInvariants(say, trace, { nonGoals: ELDER_ASSISTANT_ROLE.nonGoals });
    if (inv.length) {
      const d = downgrade(inv);
      say = d.say;
      trace.push(...d.trace);
      roleTrace.push('invariant-guard: downgraded');
      violations = inv.map(v => `${v.invariant}: ${v.detail}`);
      downgraded = true;
    }

    // 原词复述要对齐「老人实际听到的上一句」：把加了会话帧/经守卫后的定稿写回实例，
    // 否则首帧身份句等前缀会在复述时丢失、变成只复述内层句子。
    if (this.instance && say) this.instance.restoreLastReply(say);

    // 复用上面已算出的决策，不再次调用实例（此前双调用会让任何副作用实例双倍记账）
    const instanceIncidents = instanceDecision?.incidents ?? [];
    const incidents = [...new Set([
      ...detectIncidents({ ...ctx, expiredTranslationUsed: expiredUsed }),
      ...instanceIncidents,
      ...(downgraded ? ['角色不变量被违反，已降级'] : []),
    ])];
    return { say, trace: [...roleTrace, ...trace], intent, boundary, unknown,
      intercepted, humanConnection, incidents, violations, downgraded,
      roleTrace };
  }

  /** 换一批内容实例（方言/户型/话术版本），角色契约与非目标不变 */
  replaceInstance(matchers = DEFAULT_MATCHERS, provider?: ContentProvider) {
    this.registry.replaceMatchers(matchers);
    if (provider) (this as { provider: ContentProvider }).provider = provider;
  }
  role() { return roleDescriptor(); }
  /** 推荐统一入口：角色契约为外层守卫，首发内容实例为内层供给 */
  static unified(): RoleAssistant {
    return new RoleAssistant({ instance: new ElderAssistant() });
  }
  invariants() { return [...INVARIANTS]; }
}
