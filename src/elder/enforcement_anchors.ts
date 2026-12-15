// 真相表锚点：把 COMPANION_ENFORCEMENT / INVARIANT_ENFORCEMENT 的每条声明绑到真实函数或类上。
// 目的：被引用的函数重命名 / 删除时，本文件会编译失败、漂移守卫测试会变红，
// 而不是让手写真相表继续自证「机制在跑」。
import { auditUtterance, findPhraseHits, repairTurn } from './speech.js';
import { checkInvariants, INVARIANTS, INVARIANT_ENFORCEMENT } from './role.js';
import {
  applyCompanionFrame, identityFrame, ProactiveTouchBudget, ContinuousUseTimer,
  physicalEntryAfterVoiceFail, guardCollection, sunsetNotice, companionScoreboard,
  auditEnding, COMPANION_ENFORCEMENT,
} from './companion.js';
import { ElderSession } from './session.js';

const mechanism = (prefix: string): string => {
  const hit = COMPANION_ENFORCEMENT.find(e => e.mechanism.startsWith(prefix));
  if (!hit) throw new Error(`COMPANION_ENFORCEMENT 缺少条目：${prefix}`);
  return hit.mechanism;
};

export type EnforcementAnchor =
  | ((...args: any[]) => unknown)
  | (new (...args: any[]) => unknown);

export const COMPANION_ENFORCEMENT_ANCHORS: Record<string, readonly EnforcementAnchor[]> = {
  [mechanism('越界禁语')]: [auditUtterance, findPhraseHits, checkInvariants, applyCompanionFrame],
  [mechanism('身份首帧')]: [identityFrame, ElderSession],
  [mechanism('连续使用 2 小时提醒')]: [ContinuousUseTimer, ElderSession],
  [mechanism('主动触点总预算')]: [ProactiveTouchBudget, ElderSession],
  [mechanism('会话自然收束')]: [repairTurn, ElderSession],
  [mechanism('物理入口')]: [physicalEntryAfterVoiceFail, repairTurn],
  [mechanism('零采集口径')]: [guardCollection],
  [mechanism('停服告知')]: [sunsetNotice, auditEnding],
  [mechanism('八项指标看板')]: [companionScoreboard],
};

export const INVARIANT_DRIFT_ANCHORS = {
  invariants: INVARIANTS,
  enforcement: INVARIANT_ENFORCEMENT,
  checkInvariants,
  auditUtterance,
} as const;
