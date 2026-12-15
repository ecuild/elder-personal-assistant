// 证据等级运行时门控：把「把单一数字写成基线承诺，就是系统性抬高证据等级」做成可拒绝的判定。
// 不再是只读归档——任何把强逻辑推断/工程假设/待 A/B 项说成已证实、或把合成场景登记为证据的调用，都会被拒。
import type { EvidenceLevel } from './types.js';
import { REPORT_ALIGNMENT, FOUR_SENTENCES, CONTRAST_DISCIPLINE } from './insight.js';

/** 不得充当"已证实/权威"的等级 */
const NON_AUTHORITATIVE: EvidenceLevel[] = ['strong-inference', 'engineering-assumption',
  'pending-ab', 'industry-observation', 'media-case', 'open-item', 'academic'];
const ASSERT_AS_VERIFIED = ['已证实', '已验证', '权威结论', '行业惯例', '有据可依', '基线承诺'];

export type GuardResult = { ok: boolean; level: EvidenceLevel; assertedAs: string;
  reason: string; trace: string };

export function guardClaim(level: EvidenceLevel, assertedAs: string): GuardResult {
  const overclaim = NON_AUTHORITATIVE.includes(level)
    && ASSERT_AS_VERIFIED.some(a => assertedAs.includes(a));
  return {
    ok: !overclaim,
    level, assertedAs,
    reason: overclaim
      ? `拒绝：${level} 不得表述为「${assertedAs}」；${CONTRAST_DISCIPLINE}`
      : `允许：${level} 与表述「${assertedAs}」未抬高证据等级`,
    trace: `guardClaim(${level}, ${assertedAs})`,
  };
}

/** 合成场景不得当证据引用（报告开篇声明） */
export function guardSceneEvidence(sceneTag: string): GuardResult {
  const ok = !sceneTag.includes('陈阿姨') || sceneTag.includes('合成');
  return { ok, level: 'engineering-assumption', assertedAs: sceneTag,
    reason: ok ? '已标注合成场景，允许作走查用' : REPORT_ALIGNMENT.sceneDeclaration,
    trace: `guardSceneEvidence(${sceneTag})` };
}

/** 四句人话准入：归不进四句的登记项 flagged，不静默删除 */
export type AdmissionResult = { admitted: boolean; sentence?: string; reason: string };
export function admitRule(sentence: string): AdmissionResult {
  const hit = FOUR_SENTENCES.find(f => sentence.includes(f.sentence)
    || f.sentence.includes(sentence));
  return hit
    ? { admitted: true, sentence: hit.sentence, reason: `归入「${hit.sentence}」；等级 ${hit.level}` }
    : { admitted: false, reason: `未归入四句人话：${REPORT_ALIGNMENT.excludedRule}` };
}

/** 一次性跑完：既给评审看，也作为 audit 契约检查的数据源 */
export function evidenceGuardReport() {
  const claims = [
    guardClaim('strong-inference', '已证实的差异化'),
    guardClaim('engineering-assumption', '行业惯例'),
    guardClaim('pending-ab', '基线承诺'),
    guardClaim('authoritative', '伦理指引条文可核'),
    guardClaim('strong-inference', '强逻辑推断，须自家试点验证'),
  ];
  const scenes = [guardSceneEvidence('陈阿姨'), guardSceneEvidence('陈阿姨（合成场景设定）')];
  const admissions = ['有人替我记着', '提升对话轮次', '有人不烦我'].map(admitRule);
  return {
    kind: 'evidence-guard',
    claims, rejected: claims.filter(c => !c.ok).length,
    scenes, sceneRejected: scenes.filter(s => !s.ok).length,
    admissions, flagged: admissions.filter(a => !a.admitted).length,
    verdict: claims.filter(c => !c.ok).length === 3
      && scenes.filter(s => !s.ok).length === 1
      && admissions.filter(a => !a.admitted).length === 1,
    note: '门控本身不产生新证据，只拒绝抬高证据等级与合成场景误引',
  };
}
