// 内容事故与骚扰预算运行时：把报告 §3/§6 的「什么情况停」「什么时候停」做成可触发的判定。
// 误报的「狼来了」效应是设计第一原则，不是体验瑕疵；信任类出现任一内容事故即回退当周改动。
import type { EvidenceLevel } from './types.js';

export const INCIDENT_TYPES = [
  '误报后没补那句', '同一件事一天说第三遍', '连续三次「请再说一遍」',
  '摘要里出现已撤回内容', '过期译文继续作答',
] as const;
export type IncidentType = typeof INCIDENT_TYPES[number];

export const STOP_ON_INCIDENT =
  '信任类出现任一内容事故即回退当周改动；误报累积到家属不再当真，停推新增告警类内容先修阈值';

export type IncidentRecord = { type: IncidentType; detail: string; time: number;
  rollbackWeek: boolean; stopNewAlerts: boolean };

/** 骚扰预算：一天几次封顶可查；「别催了」当场降档且不再提 */
export const HARASSMENT_BUDGET = {
  dailyCap: 3,
  note: '一天几次封顶可查；同区域动作只播一声确认音、提示音替代播报、可静音可贪睡',
  level: 'engineering-assumption' as EvidenceLevel,
};

export class IncidentTracker {
  readonly log: IncidentRecord[] = [];
  private saidToday = new Map<string, number>();
  private repeatAsks = 0;
  private muted = false;

  /** 误报后必须补那句；没补即内容事故 */
  falseAlarm(followupSaid: boolean, detail = '夜间雷达误报一次'): IncidentRecord | null {
    if (followupSaid) return null;
    return this.record('误报后没补那句', detail);
  }

  /** 同一件事一天说第三遍 → 事故；配合骚扰预算封顶 */
  mention(key: string): { count: number; overBudget: boolean; incident: IncidentRecord | null;
    muted: boolean } {
    if (this.muted) return { count: 0, overBudget: false, incident: null, muted: true };
    const n = (this.saidToday.get(key) ?? 0) + 1;
    this.saidToday.set(key, n);
    const overBudget = n > HARASSMENT_BUDGET.dailyCap;
    const incident = n >= 3 ? this.record('同一件事一天说第三遍', `同一事项 ${key} 第 ${n} 次`) : null;
    return { count: n, overBudget, incident, muted: this.muted };
  }

  /** 「请再说一遍」累计三次是内容事故；换手本身是等价路径 */
  askRepeat(): { repeats: number; incident: IncidentRecord | null } {
    this.repeatAsks += 1;
    return { repeats: this.repeatAsks,
      incident: this.repeatAsks >= 3 ? this.record('连续三次「请再说一遍」', '累计三次请再说一遍') : null };
  }

  /** 「别催了 / 关掉 / 不用你管」当场降档且不再提 */
  hush(): { muted: true; note: string } {
    this.muted = true;
    return { muted: true, note: '当场降档，明说「那我先不提了」；摘要只记「已按老人要求降档」' };
  }

  /** 摘要含已撤回内容 / 过期译文继续作答：由外部服务侧在入摘要前调用 */
  checkSummary(opts: { withdrawnPresent?: boolean; expiredTranslationUsed?: boolean }):
    IncidentRecord[] {
    const out: IncidentRecord[] = [];
    if (opts.withdrawnPresent) out.push(this.record('摘要里出现已撤回内容', '撤回级联未清干净'));
    if (opts.expiredTranslationUsed) out.push(this.record('过期译文继续作答', 'valid_to 已过未改口'));
    return out;
  }

  private record(type: IncidentType, detail: string): IncidentRecord {
    const r: IncidentRecord = { type, detail, time: Date.now(),
      rollbackWeek: true, stopNewAlerts: type === '误报后没补那句' };
    this.log.push(r);
    return r;
  }

  status() {
    return { incidents: this.log.length, rollbackWeek: this.log.length > 0,
      stopNewAlerts: this.log.some(r => r.stopNewAlerts),
      budget: HARASSMENT_BUDGET, muted: this.muted,
      stopRule: STOP_ON_INCIDENT, types: this.log.map(r => r.type) };
  }
}

/** 演示/验收用：把报告里五类事故逐条触发一次，确认都回退当周改动 */
export function incidentProbe() {
  const t = new IncidentTracker();
  t.falseAlarm(false);
  t.mention('服药'); t.mention('服药'); t.mention('服药');
  t.askRepeat(); t.askRepeat(); t.askRepeat();
  t.checkSummary({ withdrawnPresent: true, expiredTranslationUsed: true });
  const hush = t.hush();
  return { tracker: t.status(), hush,
    coverage: INCIDENT_TYPES.map(type => ({ type, hit: t.log.some(r => r.type === type) })),
    allCovered: INCIDENT_TYPES.every(type => t.log.some(r => r.type === type)) };
}
