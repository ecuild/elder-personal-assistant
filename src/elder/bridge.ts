// 技术装配：把「老人个人助理」角色层接进 Codex/OpenCode 形态的底座 agent loop。
// 做法：把 RoleAssistant.unified() 包成 LLMDriver，不动 loop.ts / tools.ts 的业务逻辑。
// 最终报告 §5 实质改造：返回给 loop 的 content 是**模块内契约**，同时产出
// 「动作码 + 待播报文案」交 OS 播报队列按 S0>S1>S2>S3>S4 仲裁；
// 写好的话可能一句都不播。S0 事件由 osS0Event 旁路，不经过本 driver。
import type { LLMDriver, DriverReply } from '../loop.js';
import { RoleAssistant, type RoleContext } from './role_runtime.js';
import { ELDER_ASSISTANT_ROLE } from './role.js';
import { OSBroadcastQueue, moduleOutput, osS0Event,
  type BroadcastAction, type QueueDecision } from './os_queue.js';
import { assistantMode, supplyFromClassification, type IntentClassifier } from './model_dispatch.js';
import type { ElderSession } from './session.js';

export type ElderServeOptions = {
  assistant?: RoleAssistant;
  context?: RoleContext;
  /** 装配口径：内容层不发起工具调用，保持 §9 归属边界 */
  emitToolCalls?: boolean;
  queue?: OSBroadcastQueue;
  /** 助手模式必须注入模型分类器；不注入则只是护栏自检，不是老人助手 */
  classifier?: IntentClassifier;
  /** 可选会话驱动：注入后每轮经 ElderSession（首帧/复述阶梯/2h 计时/预算/EXIT 即时收束） */
  session?: ElderSession;
};

/** 角色驱动：底座 loop 的 LLM 位置换成老人个人助理角色契约 */
export class ElderRoleDriver implements LLMDriver {
  readonly assistant: RoleAssistant;
  readonly queue: OSBroadcastQueue;
  /** 模块产出的动作码序列（不是「已播报」记录） */
  readonly actions: BroadcastAction[] = [];
  private context: RoleContext;
  private emitToolCalls: boolean;
  readonly turns: Array<{ user: string; reply: string; intent: string;
    boundary?: string; violations: number; broadcast?: boolean; modelUsed?: boolean }> = [];
  private classifier?: IntentClassifier;
  private session?: ElderSession;
  /** 模型调用次数与降级次数：可审计「这一轮到底有没有真的用到模型」 */
  modelCalls = 0;
  modelFallbacks = 0;
  constructor(opts: ElderServeOptions = {}) {
    this.session = opts.session;
    this.assistant = opts.session?.assistant ?? opts.assistant ?? RoleAssistant.unified();
    this.context = opts.context ?? {};
    this.emitToolCalls = opts.emitToolCalls ?? false;
    this.queue = opts.queue ?? new OSBroadcastQueue();
    this.classifier = opts.classifier;
  }
  async chat(messages: Array<{ role: string; content: string }>,
    _tools: string[]): Promise<DriverReply> {
    const last = [...messages].reverse().find(m => m.role === 'user');
    const input = last?.content ?? '';
    // ① 硬拦截永远在模型之前：shield / 身份 / 边界 / 已收录说法由确定性角色层接住。
    // 注入 ElderSession 时由会话层统一置位首帧/计时/预算/复述阶梯；未注入则保持手工 ctx 语义。
    let d = this.session
      ? this.session.turn(input, this.context)
      : this.assistant.respond(input, this.context);
    let modelUsed = false;
    // ② 只有「确定性没接住」的未知说法才交给模型做意图理解（这不等于让模型自由生成）。
    const needsModel = Boolean(this.classifier?.ready()) && d.unknown
      && !d.boundary && !d.intercepted;
    if (needsModel && this.classifier) {
      this.modelCalls++;
      try {
        const cls = await this.classifier.classify(input, this.context);
        if (cls) d = supplyFromClassification(cls, input, this.context, this.assistant.provider);
        else this.modelFallbacks++;
      } catch { this.modelFallbacks++; /* 模型失败 → 保留固定拒答，不静默不编造 */ }
      modelUsed = true;
    }
    const action = moduleOutput(d.say);
    const decision = this.queue.submit(action);
    this.actions.push(action);
    this.turns.push({ user: input, reply: d.say, intent: d.intent,
      boundary: d.boundary, violations: d.violations.length,
      broadcast: decision.broadcast, modelUsed });
    // toolCalls 恒为空：内容层只返回「该听到的内容 + 可审计轨迹」，不执行动作。
    // 需要执行能力时由外部按 §9 归属接线，不由角色层偷偷获得。
    // 首帧身份句只在会话首轮出现：置位用后即复位，避免每轮重复念。
    // 走 ElderSession 时由会话层自己管理 active 状态，这里不再手工复位。
    if (!this.session && this.context.firstFrame)
      this.context = { ...this.context, firstFrame: false };
    return { content: d.say, toolCalls: this.emitToolCalls ? [] : [] };
  }
  /** 护栏自检入口（CI / 内容资产验收），不是助手：不接模型、不接端点 */
  serve(input: string): string {
    if (this.session) return this.session.turn(input, this.context).say;
    return this.assistant.respond(input, this.context).say;
  }
  /** 助手模式入口：必须已注入分类器，返回「模型分类 → 话术库供给」的结果 */
  async assist(input: string) {
    return (await this.chat([{ role: 'user', content: input }], [])).content;
  }
  /** S0 旁路入口：不调用 chat，agent 只收闭环摘要 */
  s0Event(opts: Parameters<typeof osS0Event>[1]) { return osS0Event(this.queue, opts); }
  /** 队列仲裁留痕：被抢占/被抑制的文案可查 */
  suppressed(): QueueDecision[] { return this.queue.suppressed(); }
  setContext(ctx: RoleContext) { this.context = { ...this.context, ...ctx }; }
  descriptor() {
    return { driver: 'ElderRoleDriver', role: ELDER_ASSISTANT_ROLE.id,
      stance: ELDER_ASSISTANT_ROLE.stance,
      loopInterface: 'LLMDriver.chat(messages, tools)',
      toolCalls: 'always empty（§9 内容层不执行动作）',
      turns: this.turns.length,
      ...assistantMode(this.classifier),
      modelCalls: this.modelCalls, modelFallbacks: this.modelFallbacks,
      orchestra: this.classifier?.stats?.() ?? null,
      // 最终报告 §5：模块 ≠ 整机。返回的 content 是模块内契约，
      // 整机播报由 OS 队列 S0>S1>S2>S3>S4 抢占，写好的话可能一句都不播。
      moduleContractNote: 'content 是模块内契约；整机播报由 OS 队列按 S0>S4 抢占（insight.ts B2）',
      moduleOutput: '动作码 + 待播报文案（S3_CONTENT）；是否播出由 OS 队列决定',
      actions: this.actions.length,
      queueDecisions: this.queue.log.length,
      suppressed: this.suppressed().length,
      s0Bypass: 'osS0Event() 不经过 chat，agent 只收「事件已闭环」摘要',
      session: this.session ? this.session.stats() : null,
      companionSession: this.session
        ? '已注入 ElderSession：首帧/复述阶梯/2h 计时/主动触点预算/EXIT 收束由会话层自动置位'
        : 'ctx.firstFrame（会话首帧身份句，用后复位）/ ctx.continuousUseDue（2h 提醒）/ ctx.touchBudgetExhausted（触点预算用尽降档）——置位即生效；注入 ElderSession 可自动置位' };
  }
}

/** 工厂：给底座 CLI / 部署方一行装配 */
export function elderDriver(opts: ElderServeOptions = {}) { return new ElderRoleDriver(opts); }
