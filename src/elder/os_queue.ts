// 整机播报仲裁：把最终报告 §5「播报不是 agent 输出」做成真实机制，而不是文档注记。
// 模块只吐「动作码 + 待播报文案」，OS 队列按 S0>S1>S2>S3>S4 抢占；
// 写好的话可能一句都不播 —— 这一句现在是行为，不是口径。
// S0 急呼完全旁路生成模型：传感器 → OS 实时链路，agent 只收「事件已闭环」摘要。
import type { EvidenceLevel } from './types.js';

export type Priority = 'S0' | 'S1' | 'S2' | 'S3' | 'S4';
export const PRIORITY_ORDER: Priority[] = ['S0', 'S1', 'S2', 'S3', 'S4'];
const rank = (p: Priority) => PRIORITY_ORDER.indexOf(p);

export type BroadcastAction = {
  code: string;
  text: string;
  priority: Priority;
  source: 'os-realtime' | 'module-contract' | 'content-layer';
  time: number;
};

export type QueueDecision = {
  action: BroadcastAction;
  broadcast: boolean;
  reason: string;
  preempted: BroadcastAction[];
};

/** OS 播报队列：高优先级到达即抢占低优先级，被抢占的文案留痕可审计 */
export class OSBroadcastQueue {
  private active: BroadcastAction | null = null;
  readonly log: QueueDecision[] = [];

  submit(a: BroadcastAction): QueueDecision {
    let preempted: BroadcastAction[] = [];
    let broadcast = true;
    let reason = 'accepted';
    if (this.active) {
      if (rank(a.priority) < rank(this.active.priority)) {
        // 更高优先级到达：抢占当前占用
        preempted = [this.active];
        reason = `preempted-existing-by-${a.priority}`;
        this.active = a;
      } else if (rank(a.priority) > rank(this.active.priority)) {
        // 低优先级在 S0/S1 占用期间到达：写好的话一句都不播
        broadcast = false;
        preempted = [a];
        reason = `suppressed-by-${this.active.priority}`;
      } else {
        // 同级：按到达顺序播，不静默丢弃
        reason = 'same-priority-serial';
      }
    } else {
      this.active = a;
    }
    const d: QueueDecision = { action: a, broadcast, reason, preempted };
    this.log.push(d);
    return d;
  }

  /** 当前占用（供整机/OS 侧查询，不归模块） */
  activeAction(): BroadcastAction | null { return this.active; }
  /** 可审计：被抢占/被抑制的文案，用于「写好的话可能一句都不播」的复核 */
  suppressed(): QueueDecision[] {
    return this.log.filter(d => !d.broadcast || d.reason.startsWith('preempted-existing'));
  }
  clear() { this.active = null; }
}

/** 模块输出契约：不是「回复」，是「动作码 + 待播报文案」 */
export function moduleOutput(text: string, code = 'S3_CONTENT'): BroadcastAction {
  return { code, text, priority: 'S3', source: 'module-contract', time: Date.now() };
}

/** S0 事件：完全旁路生成模型。返回给 agent 的只有闭环摘要。 */
export function osS0Event(queue: OSBroadcastQueue, opts: {
  text: string; code?: string; withMedical?: boolean;
}): { decision: QueueDecision; closureSummary: string; driverCalls: 0;
  agentReceives: string; note: string } {
  const decision = queue.submit({
    code: opts.code ?? 'S0_EMERGENCY', text: opts.text,
    priority: 'S0', source: 'os-realtime', time: Date.now(),
  });
  return {
    decision,
    closureSummary: '事件已闭环',
    driverCalls: 0 as const,
    agentReceives: '事件已闭环摘要（不含图像、不含连续轨迹）',
    note: opts.withMedical
      ? '病史信息默认关闭，须持证/资质方在场才可提供；设备不输出能力判定'
      : 'S0 由传感器 → OS 实时链路，agent 不在该链路上',
  };
}

/** 可承担度按模块重算（报告 §5 B4）：差额是分工，不是能力不足 */
export const CAPABILITY_SPLIT = [
  { scene: '跌倒', wholeDevice: '90%', module: '0%', reading: '内容贡献接近 0，只有事后一句说明与误报一句安抚' },
  { scene: '服药提醒', wholeDevice: '95%', module: '70%' },
  { scene: '协同摘要', wholeDevice: '90%', module: '40%' },
] as const;

/** 这些归属不是模型不够强，是制度要求真人在环 */
export const SERVICE_NOT_RESEARCH = [
  '误报信任修复', '漏服处置', '授权转移', '资金追回', '方言县级对齐',
] as const;

export const QUEUE_CONTRACT_LEVEL: EvidenceLevel = 'authoritative';
