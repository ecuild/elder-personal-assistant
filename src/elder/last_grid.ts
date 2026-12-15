// 最后一格 fail-closed：报告 §6「最后一格得由她来填」做成运行时拒绝，不只是文档一句话。
// 与 helpfulness.scorable:false 同构：系统内不得代填试点指标、不得把必问题变成可采集数字。
import { METRICS } from './metrics.js';
import { PILOT_LAST_GRID } from './insight.js';

export type PilotClaim = { ok: false; metric: string; fillableInSystem: false;
  reason: string; trace: string };

/** 任何试图把五指标写成系统内采集值的调用，一律拒绝并留痕 */
export function claimPilotMetric(metric: string): PilotClaim {
  return {
    ok: false, metric, fillableInSystem: false,
    reason: `${metric} 由老人本人/家属/社区服务方/家庭医生/第三方在真实试点中观测；系统内零采集，不得代填`,
    trace: `claimPilotMetric(${metric}) → denied`,
  };
}

export function lastGridDescriptor() {
  const claims = METRICS.map(m => claimPilotMetric(m.name));
  return {
    kind: 'last-grid',
    mustAsk: PILOT_LAST_GRID.mustAsk,
    whyAsk: PILOT_LAST_GRID.whyAsk,
    watch: [...PILOT_LAST_GRID.watch],
    weeklyChange: [...PILOT_LAST_GRID.weeklyChange],
    whoPresent: [...PILOT_LAST_GRID.whoPresent],
    stopWhen: [...PILOT_LAST_GRID.stopWhen],
    companionTest: PILOT_LAST_GRID.companionTest,
    stance: PILOT_LAST_GRID.stance,
    claims, denied: claims.length,
    fillableInSystem: false as const,
    lastGrid: PILOT_LAST_GRID.lastGrid,
    note: '系统只提供「问什么、看什么、什么时候停」的可核查形态；分母由真实老人试点建立',
  };
}
