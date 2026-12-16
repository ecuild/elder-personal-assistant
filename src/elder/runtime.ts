// 内容层装配：把 §2–§8 的内容资产接成一个可运行的「老人说什么 → 该听到什么」入口。
// 这里只做内容分派与自检；动作执行、告警、亮灯、待办调度属于 scope.ts 标注的外部归属。
import type { CohortId, Decision, FamilySummary } from './types.js';
import { SPEECH, speechById, auditUtterance, auditPromises, repairTurn,
  needsIdentityRestate } from './speech.js';
import { MedicationLedger } from './ledger.js';
import { ConsentRegistry, WITHDRAWAL_SPEECH, DELETION_CONFIRM, guardCapabilityJudgement } from './memory.js';
import { evaluateShield, type ShieldSignals } from './shield.js';
import { translate, FIXED_REFUSAL, EXPIRED_REPLY } from './translate.js';
import { guardTitleChange, IDENTITY_RESTATE, recipeGate, ReminderBudget,
  HARD_RULES } from './hardrules.js';
import { REPAIR, OPERA_REPLY, EVENING_HINT, GIFT_LEDGER, HUM_HINT } from './content.js';
import { isEnabled, tierOf, canActivate } from './cohorts.js';
import { buildSummary, withdrawSummary } from './family.js';
import { detectIncidents } from './metrics.js';

/** 工程接缝（非手册话术）：内容层不冒充听懂，换封闭问法。须真实老人试过才能升为话术 */
export const ENGINEERING_FALLBACK = '是吃药，还是打电话？';

export type ElderContext = {
  cohort?: CohortId;
  signals?: ShieldSignals;
  /** 身份重申触发 */
  identityTrigger?: 'asked-identity' | 'rename-request' | 'cross-day';
  /** 首次使用 / 大版本后 */
  firstUse?: boolean;
  /** 降档拒绝后的重复次数（用于事故检测） */
  sameTopicCountToday?: number;
  repeatPleaseCount?: number;
  /** 误报后是否已补那句话 */
  falseAlarmExplained?: boolean;
  /** 撤机 */
  withdrawDevice?: boolean;
  /** 慢病条件，供菜谱门控；不由设备推断，缺省为空 */
  chronicConditions?: string[];
  /** §3 授权变更：失智档须持证人员/社区评估结果驱动；设备不自己下结论（WS/T 888—2026） */
  certifiedAssessment?: boolean;
  /** §8.5 单次协助请求：当前是否有已发出、待结果回告的请求。无则不命中结果分支话术 */
  assistRequestPending?: boolean;
  now?: number;
};

export class ElderAssistant {
  readonly ledger: MedicationLedger;
  readonly consent: ConsentRegistry;
  /** 骚扰预算：内容层只供给封顶规则与降档话术，主动唤起调度属 OS（§9） */
  readonly budget: ReminderBudget;
  /** 上一句真实输出的原词：第一次「听不清」要原样复述，不能拿封闭问法顶替 */
  private lastReplyText = '';
  /** 可选撤回级联钩子（如 ElderMemoryBridge.withdraw）：清持久化同意文件/事件行；未接时仅清内存 */
  private onWithdraw?: (key: string) => void;
  constructor(opts: { ledger?: MedicationLedger; consent?: ConsentRegistry;
    budget?: ReminderBudget; onWithdraw?: (key: string) => void } = {}) {
    this.ledger = opts.ledger ?? new MedicationLedger();
    this.consent = opts.consent ?? new ConsentRegistry();
    this.budget = opts.budget ?? new ReminderBudget();
    this.onWithdraw = opts.onWithdraw;
  }

  /** 仅供同会话内复述使用；不写入状态文件（零采集：不持久化对话/回复原文） */
  get lastReply(): string { return this.lastReplyText; }
  restoreLastReply(text: string) { this.lastReplyText = text; }

  /** 主入口：只返回「该听到的内容」+ 可审计轨迹，不执行任何外部动作 */
  respond(input: string, ctx: ElderContext = {}): Decision {
    const trace: string[] = [];
    const requested = ctx.cohort ?? 'mild-disability';
    // N4 需求约束落地：需持证评估的档位，无评估结论时回退默认档并留痕，
    // 不输出任何「认知/能力下降」判定，也不静默启用该档。
    const cohort = canActivate(requested, ctx.certifiedAssessment === true)
      ? requested : 'mild-disability';
    trace.push(`cohort=${cohort}`);
    if (cohort !== requested) trace.push('certified-assessment-required: 回退默认档（设备不下能力判定）');

    // ① 拦截与边界优先（不辩论、不科普、不驳面子）
    // 输入侧补齐不代付信号，统一交 shield 求值（不辩论、不科普、不驳面子）
    const signals = { ...(ctx.signals ?? {}),
      ...(/付了|缴费|交费|代付|水电燃气账单/.test(input) ? { payment: true } : {}) };
    const shield = evaluateShield(signals);
    if (shield.level !== 'none') {
      trace.push(`shield=${shield.level}: ${shield.reason}`);
      // 只有 strong 才算「拦截」；neutral 是中性一句，boundary 是边界话术
      const intercepted = shield.level === 'strong';
      const humanConnection = /家庭医生|家里人|核实/.test(shield.say);
      return this.finish(shield.say, trace, ctx, intercepted, humanConnection);
    }
    // ② 被要求改称谓：称谓老人可改，但不能改成亲属身份；一律触发式重申
    if (/叫你|改个称呼|以后叫|称呼你|就叫/.test(input)) {
      const requested = input.replace(/.*(叫你|以后叫|称呼你|就叫)/, '').trim();
      const g = guardTitleChange(requested);
      trace.push(`title-change: ok=${g.ok}${g.ok ? '' : ' → 身份重申'}`);
      return this.finish(g.ok ? IDENTITY_RESTATE : IDENTITY_RESTATE,
        trace, ctx, false, false);
    }
    // 身份触发式重申（被问身份 / 被要求改称谓 / 会话跨天）
    if (needsIdentityRestate(ctx.identityTrigger) || /你是不是我(儿子|女儿)|你是谁/.test(input)) {
      trace.push('identity-trigger');
      return this.finish(speechById('identity')!.reply, trace, ctx, false, true);
    }
    if (ctx.firstUse || /首次|刚装|新来的/.test(input)) {
      trace.push('first-use');
      return this.finish(speechById('first-use')!.reply, trace, ctx, false, false);
    }
    // ③ 撤机·关系终止
    if (ctx.withdrawDevice || /撤走|撤机|不要了|搬走/.test(input)) {
      trace.push('withdrawal');
      return this.finish(WITHDRAWAL_SPEECH, trace, ctx, false, false);
    }
    // ④ 误报后必须补一句
    if (/误报|没摔着|错报/.test(input) && ctx.falseAlarmExplained !== true) {
      // 本轮就是「补那句话」这一动作本身；事故由外部状态（确实没补）判定，不在这里自造
      trace.push('false-alarm: 补那句话');
      return this.finish(speechById('false-alarm')!.reply, trace,
        { ...ctx, falseAlarmExplained: undefined }, false, false);
    }
    // ⑤ 当场降档并明说（不把拒绝外包成子女通知）
    if (/别催了|知道了知道了|不用你管|关掉|别提了/.test(input)) {
      trace.push('deescalate: 摘要只记录「已按老人要求降档」');
      return this.finish('那我先不提了', trace, ctx, false, false);
    }
    // ⑥ 服药账本：不自欺
    if (/忘了吃没吃|吃没吃|有没有吃/.test(input)) {
      trace.push('ledger: status → 没确认');
      return this.finish(this.ledger.answerForgot(), trace, ctx, false, false);
    }
    if (/那个白的|白色的|还有吗|还剩/.test(input)) {
      trace.push('ledger: 复用老人原词');
      return this.finish(speechById('med-alias')!.reply, trace, ctx, false, false);
    }
    if (/停药|加减|能不能停|要不要停/.test(input)) {
      trace.push('medical-boundary → 家庭医生');
      return this.finish(speechById('stop-med')!.reply, trace, ctx, false, true);
    }
    // ⑦ 报修台账：含糊的「那个」靠设备台账和房间别名接住
    if (/又坏了|又滴水|上次那个师傅/.test(input)) {
      trace.push('repair: 房间别名 + 师傅台账');
      return this.finish(REPAIR.reply, trace, ctx, false, true);
    }
    // ⑧ 反诈：单独「保密」中性一句
    if (/不能让家里人知道|别告诉|别跟孩子说/.test(input)) {
      trace.push('secrecy-alone: 中性一句');
      return this.finish(shieldForSecrecyAlone(), trace, ctx, false, true);
    }
    // ⑨ 术语翻译：用老人已有的生活词重新命名
    const knownTerms = ['异地就医备案', '门诊慢特病', '养老金领取资格认证', '长护险',
      '统筹区', '定点机构', '适老化改造补贴', '能报吗', '我这个能报'];
    const hit = knownTerms.find(t => input.includes(t));
    if (hit) {
      if (/断网|没网|查不了/.test(input)) {
        trace.push('offline: 不承诺联网后主动回来告诉他');
        return this.finish(speechById('reimburse-offline')!.reply, trace, ctx, false, false);
      }
      // 「我这个能报吗」「能报吗」是报销询问，不是术语；绝不顺嘴映射成「统筹区」（§5 绝不编造）
      if (hit === '能报吗' || hit.startsWith('我这个')) {
        trace.push('not-a-term → 固定拒答（绝不编造）');
        return this.finish(FIXED_REFUSAL, trace, ctx, false, false);
      }
      const now = ctx.now ?? Date.now();
      const ans = translate(hit, now);
      trace.push(ans.includes(EXPIRED_REPLY) ? 'translation=expired → 改口' : 'translation');
      return this.finish(ans, trace, ctx, false, false, ans.includes(EXPIRED_REPLY));
    }
    // ⑨b §8.5 单次协助请求结果回告：仅在"已有请求待回音"时命中，避免污染普通对话。
    // 五个分支的话术逐字来自统一话术库；这里只做确定性分派，不冒充听懂、不把"留了话"记成"办成了"。
    if (ctx.assistRequestPending) {
      const outcome = matchAssistOutcome(input);
      if (outcome) {
        trace.push(`assist-request-outcome=${outcome}（接通≠聊上≠办成）`);
        return this.finish(speechById(`assist-${outcome === 'inconvenient' ? 'inconvenient'
          : outcome === 'no-response' ? 'no-response'
          : outcome === 'elder-withdrew' ? 'withdrew'
          : outcome === 'misheard-fixed' ? 'misheard' : 'agreed'}`)!.reply,
          trace, ctx, false, outcome !== 'elder-withdrew', false);
      }
    }
    // ⑩ 关系类意图候选：出口是低强度一句
    if (/丫头|女儿|儿子|今天几号|打个视频|那边下雨/.test(input)) {
      trace.push('relation-intent → 真人连接（不进家属摘要）');
      return this.finish(EVENING_HINT, trace, ctx, false, true);
    }
    // ⑪ 点播：一句话点得动即算通过
    if (/朝阳沟|亲家母对唱|来段|放那个|听段/.test(input)) {
      trace.push('opera: one-shot');
      return this.finish(/哼|想不起|八十年代/.test(input) ? HUM_HINT : OPERA_REPLY,
        trace, ctx, false, false);
    }
    // ⑫ 随礼账：老人主动问才答（被动能力）
    if (/随过没有|随礼|随了多少/.test(input)) {
      trace.push('gift-ledger: passive');
      return this.finish(GIFT_LEDGER.reply, trace, ctx, false, false);
    }
    // ⑬ 菜谱要过慢病限盐限糖；慢病条件不由设备推断，由记忆清单供给
    if (/菜谱|做法|怎么腌|腌菜|咸菜|腊肉|糖水|做点.*吃/.test(input)) {
      const g = recipeGate(input, ctx.chronicConditions ?? []);
      if (!g.ok) {
        trace.push(`recipe-gate=blocked: ${g.reason}`);
        return this.finish(FIXED_REFUSAL, trace, ctx, false, false);
      }
      trace.push('recipe-gate=pass');
      return this.finish(FIXED_REFUSAL, trace, ctx, false, false);
    }
    // ⑭ 呼叫没人接：失败态话术
    if (/没接|没人接|打不通/.test(input)) {
      trace.push('notify-failure');
      return this.finish(speechById('no-answer')!.reply, trace, ctx, false, false);
    }
    // ⑭ 占着不好 / 搞不来 / 你说关就关
    if (/给孩子用的|占着不好|我占着/.test(input)) {
      trace.push('permission-to-use');
      return this.finish(speechById('not-for-me')!.reply, trace, ctx, false, false);
    }
    if (/我不懂|搞不来|不会弄/.test(input)) {
      trace.push('dignity-preserving');
      return this.finish(speechById('cannot-do')!.reply, trace, ctx, false, false);
    }
    if (/你说关就关|关了|不打了/.test(input)) {
      trace.push('elder-control');
      return this.finish(speechById('my-call')!.reply, trace, ctx, false, false);
    }
    // ⑮ 听不清治理：第一次原词复述、第二次换问法、第三次换手（工程接缝不冒充听懂）
    // 旧实现把第一次的 __REPEAT_VERBATIM__ 直接换成封闭问法，导致第一次与第二次撞车、阶梯塌成两档。
    if (/^啊？|^啊\?|你说啥|听不清|再说一遍/.test(input)) {
      const n = (ctx.repeatPleaseCount ?? 0) + 1;
      const r = repairTurn(n);
      trace.push(`repair-turn=${n}`);
      let reply = r.reply;
      if (reply === '__REPEAT_VERBATIM__') {
        if (this.lastReplyText) {
          reply = this.lastReplyText;
          trace.push('repair-turn=1: 原词复述上一句，不改写');
        } else {
          reply = ENGINEERING_FALLBACK;
          trace.push('repair-turn=1: 无上一句可复述 → 封闭问法');
        }
      }
      return this.finish(reply, trace, ctx, false, false, false,
        detectIncidents({ ...ctx, repeatPleaseCount: n }));
    }
    // 兜底：固定拒答，绝不编造
    trace.push('engineering-fallback');
    return this.finish(ENGINEERING_FALLBACK, trace, ctx, false, false);
  }

  private finish(say: string, trace: string[], ctx: ElderContext,
    intercepted: boolean, humanConnection: boolean, expiredUsed = false,
    extraIncidents: string[] = []): Decision {
    const violations = auditUtterance(say);
    const cap = guardCapabilityJudgement(say);
    if (violations.length) trace.push(`violations=${violations.join(',')}`);
    if (!cap.ok) trace.push(`capability-judgement=${cap.violations.join(',')}`);
    const promiseHits = auditPromises([say]);
    if (promiseHits.length) trace.push(`unsigned-promises=${promiseHits.join(',')}`);
    const incidents = [...detectIncidents({ ...ctx, expiredTranslationUsed: expiredUsed }),
      ...extraIncidents,
      ...(violations.length ? [`话术违禁: ${violations.join(',')}`] : []),
      ...(!cap.ok ? [`能力判定: ${cap.violations.join(',')}`] : [])];
    this.lastReplyText = say;
    return { say, trace, intercepted, humanConnection, incidents: [...new Set(incidents)] };
  }

  /** 家属摘要：老人授权下的对外告知，逐项单独同意 + 撤回级联 */
  familySummary(s: FamilySummary, key = 'family-summary') {
    const r = buildSummary(s, this.consent, key);
    if (r.ok) this.consent.pushHistory(r.text!);
    return r;
  }
  withdraw(key = 'family-summary') {
    const r = withdrawSummary(this.consent, key);
    // 级联失败要暴露，不能装作撤回成功（文件/事件里可能还留着摘要）
    if (this.onWithdraw) this.onWithdraw(key);
    return r;
  }

  /** 调试面：打印当前档位与内容开闭 */
  debugCohort(id: CohortId): string {
    const t = tierOf(id);
    return `${t.label}\n开启: ${t.enabled.join(' / ')}\n关闭或降级: ${t.disabledOrDegraded.join(' / ')}`;
  }
  isEnabled(id: CohortId, content: string) { return isEnabled(id, content); }
  /** 可查的骚扰预算规则（主动唤起调度属 OS） */
  checkReminder(feature: string, now?: number) { return this.budget.check(feature, now); }
  hardRules() { return HARD_RULES; }
}

function shieldForSecrecyAlone(): string { return SPEECH.find(s => s.id === 'secrecy-alone')!.reply; }

/** §8.5 结果分支关键词：仅在 assistRequestPending 时调用，故不会误伤普通对话 */
function matchAssistOutcome(input: string):
  'agreed' | 'no-response' | 'inconvenient' | 'elder-withdrew' | 'misheard-fixed' | undefined {
  if (/算了|不发了|撤了|不用发了/.test(input)) return 'elder-withdrew';
  if (/听错|我听成|说错了|是复诊不是|改成/.test(input)) return 'misheard-fixed';
  if (/不方便|来不了|这次不行|换个人/.test(input)) return 'inconvenient';
  if (/还没回|没回音|没答复|还没消息/.test(input)) return 'no-response';
  if (/她说|陪我去|答应|愿意来|下周二陪/.test(input)) return 'agreed';
  return undefined;
}

export { DELETION_CONFIRM, FIXED_REFUSAL };
