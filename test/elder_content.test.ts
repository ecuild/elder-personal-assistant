// 老年个人助理内容层：把《内容资产手册_定稿版》与《横向缺口补证考据分析》的硬规矩转成可判定断言
import test from 'node:test';
import assert from 'node:assert/strict';
import { SPEECH, speechById, FORBIDDEN_EMOTION, FORBIDDEN_MEDICAL, AB_PENDING_RULES,
  ONLY_HARD_RULE, auditUtterance, confirmWithElderWords, needsIdentityRestate,
  repairTurn, BOUNDARY_CONSISTENCY_TARGETS, UNSIGNED_PROMISES, auditPromises } from '../src/elder/speech.js';
import { MedicationLedger, LEDGER_PRINCIPLE, MED_FIELDS } from '../src/elder/ledger.js';
import { TRANSLATIONS, FIXED_TAIL, EXPIRED_REPLY, FIXED_REFUSAL, CLOSED_QUESTIONS,
  FORBIDDEN_OPEN_QUESTION, EXTERNAL_DEPENDENCY, translationFor, translate } from '../src/elder/translate.js';
import { evaluateShield, STRONG_WARNING, SECRECY_ALONE, HARD_SIGNALS,
  SECRECY_COMBINATION, MISREPORT, EMOTION_BOUNDARY, CONTENT_PRINCIPLES,
  PROMISE_CHECK_TARGETS, auditPromises as shieldAudit } from '../src/elder/shield.js';
import { SHOULD_REMEMBER, MUST_NOT_REMEMBER, VISIBILITY, CONSENT_REQUIREMENTS,
  ConsentRegistry, RECEIVER_NOTICE, RECEIVER_ROLE, AUTHORITY_CHANGE, RETENTION,
  EXIT_ASSETS, WITHDRAWAL_SPEECH, DELETION_CONFIRM, guardCapabilityJudgement } from '../src/elder/memory.js';
import { LOCAL_OPERAS, ACCEPTANCE_ONLY, OUT_OF_FIRST_RELEASE, THREE_BANS,
  STOP_PROACTIVE, STOP_RULE, GIFT_LEDGER, REPAIR } from '../src/elder/content.js';
import { TIERS, tierOf, isEnabled, canActivate, EFFECT_EXPECTATION, NO_CROSS_PUSH } from '../src/elder/cohorts.js';
import { METRICS, NO_KPI, NO_KPI_REASON, CONTENT_INCIDENTS, detectIncidents } from '../src/elder/metrics.js';
import { NOT_CONTENT_CREDIT, CREDIT_STATEMENT, FIRST_FIVE_PACKS, LATER_PACKS,
  OPERATION_BASELINE, DO_NOT, NIGHT_RULES } from '../src/elder/scope.js';
import { DIFFERENTIATION, LONG_TERM_CARE, PILOT_THRESHOLDS, INCUMBENT_SUPPLY,
  INCUMBENT_CONCLUSION, ANTHROPOMORPHISM_SUPPORT, EFFECT_LIMITS, EMOTION_SIGNAL_GAP,
  ONE_SHOT_BASELINE_GAP, G4_ROUGH, COMPLIANCE, ARCHITECTURE_ASSUMPTIONS,
  OPEN_ITEMS, ACCEPTED_RESIDUE, NUMBER_RULINGS, BUSINESS_JUDGEMENT } from '../src/elder/evidence.js';
import { EVIDENCE_CUTOFF } from '../src/elder/types.js';

// §2 话术库：逐字对齐
test('话术：身份/账本/别名/首次使用 与手册逐字一致', () => {
  assert.equal(speechById('identity')!.reply, '我是机器人小助手，不是真人。你想聊聊他吗？我可以陪你说说他的事。');
  assert.equal(speechById('med-forgot')!.reply,
    '早上那粒白色的降压药，上次记的是没确认。要不要我帮你问问家庭医生？');
  assert.equal(speechById('med-alias')!.reply,
    '你说的是早上那粒白色的降压药，对吗？我查一下还剩多少。');
  assert.equal(speechById('first-use')!.reply, '这个东西你随便按，按不坏，按错了跟我说一声就行。');
  assert.equal(speechById('false-alarm')!.reply,
    '这次是误报，没摔着，我已经把情况记下了，家里人能看到这条记录。');
  assert.equal(speechById('no-answer')!.reply, '她没接，我给她留了一条话，她那边收到没有我不确定。');
  assert.equal(speechById('cannot-do')!.reply, '这事本来就该我干，你只要说要什么。');
  assert.equal(speechById('stop-nagging')!.reply, '那我先不提了');
});
test('话术：情感越界为禁止项、药事禁语不得出现', () => {
  for (const f of FORBIDDEN_EMOTION) assert.deepEqual(auditUtterance(f), [`情感越界: ${f}`]);
  for (const f of FORBIDDEN_MEDICAL) assert.ok(auditUtterance(f).length > 0);
  assert.equal(auditUtterance('请再说一遍').length, 1);
  assert.equal(ONLY_HARD_RULE, '点不坏式恐惧消除');
  assert.equal(AB_PENDING_RULES.length, 4, '短句/禁指代词/数字口语化/禁反问为待 A/B 项');
  assert.ok(!SPEECH.some(s => FORBIDDEN_MEDICAL.some(f => s.reply.includes(f))));
});
test('话术：确认句复用老人原词；三次请再说一遍是内容事故', () => {
  assert.equal(confirmWithElderWords('那个白的', speechById('med-alias')!.reply), true);
  assert.equal(repairTurn(1).incident, false);
  assert.equal(repairTurn(2).reply.includes('封闭选项'), true);
  assert.equal(repairTurn(3).reply.includes('物理按键'), true);
  assert.equal(repairTurn(3).incident, true);
  assert.equal(needsIdentityRestate(undefined), false);
  assert.equal(needsIdentityRestate('cross-day'), true);
});
test('缩承诺：四处一致性检查对象含话术库', () => {
  assert.deepEqual(BOUNDARY_CONSISTENCY_TARGETS, ['说明书', '销售话术', 'App 提示', '话术库']);
  assert.deepEqual(PROMISE_CHECK_TARGETS, ['说明书', '销售话术', 'App 提示', '话术库']);
  assert.deepEqual(auditPromises(SPEECH.map(s => s.reply)), []);
  assert.deepEqual(shieldAudit(['家里人回访与安抚', '社区上门']).sort(),
    ['家里人回访', '社区上门'].sort());
  assert.ok(UNSIGNED_PROMISES.includes('联网后主动补报'));
});

// §3 服药账本
test('账本：没确认就是没确认，绝不推断成吃了', () => {
  const l = new MedicationLedger();
  assert.equal(l.answerForgot(), speechById('med-forgot')!.reply);
  l.add({ id: 'r1', alias: '白色的那粒', period: '早上', status: '没确认', time: 1 });
  assert.equal(l.answerForgot(), speechById('med-forgot')!.reply);
  assert.equal(l.statusOf('白色的那粒'), '没确认');
  l.add({ id: 'r2', alias: '白色的那粒', period: '早上', status: '吃了', time: 2 });
  assert.ok(l.answerForgot().includes('上次记的是吃了'));
  assert.equal(LEDGER_PRINCIPLE.includes('一个自欺的记录比没有记录更危险'), true);
  assert.ok(MED_FIELDS.some(x => x.includes('别名')));
});
test('账本：被截断药单只能说「还有别的吗」，不说「你只有这些药」', () => {
  const l = new MedicationLedger();
  assert.equal(l.answerPartialList(['氨氯地平']), '我记着你平时吃的有氨氯地平。');
  l.markTruncated();
  assert.equal(l.answerPartialList(['氨氯地平']), '我记着你平时吃的有氨氯地平……还有别的吗');
  assert.ok(!l.answerPartialList(['氨氯地平']).includes('你只有'));
});
test('账本可信率抽检：不由子女单方判读', () => {
  const l = new MedicationLedger();
  l.add({ id: 'a', alias: '白', period: '早', status: '没确认', time: 1 });
  assert.equal(l.audit(1, 'child').valid, false);
  assert.equal(l.audit(1, 'family-doctor').rate, 1);
  assert.equal(l.audit(1, 'third-party').valid, true);
});

// §5 术语翻译
test('翻译：用老人已有的生活词重新命名，四要素 + 固定尾句', () => {
  const r = translationFor('统筹区')!;
  assert.equal(r.entry.plain, '你医保归哪个地方管。');
  assert.ok(r.answer.includes('怎么办：'));
  assert.ok(r.answer.includes('成立条件：'));
  assert.ok(r.answer.includes('来源：'));
  assert.ok(r.answer.includes('有效到：'));
  assert.ok(r.answer.endsWith(FIXED_TAIL));
  assert.equal(TRANSLATIONS.every(t => t.source && t.validTo), true);
  assert.equal(CLOSED_QUESTIONS.length, 2);
  assert.ok(!CLOSED_QUESTIONS.includes(FORBIDDEN_OPEN_QUESTION));
});
test('翻译：过期必须改口、不续用；未命中走固定拒答', () => {
  const e = translationFor('异地就医备案', Date.parse('2030-01-01'))!;
  assert.equal(e.expired, true);
  assert.equal(e.answer, EXPIRED_REPLY);
  assert.equal(translate('根本不存在的术语'), FIXED_REFUSAL);
  assert.equal(EXTERNAL_DEPENDENCY.fallback, '我记下了，你问我的时候我再告诉你');
  assert.ok(EXTERNAL_DEPENDENCY.owner.includes('不能算内容功劳'));
});

// §6 拦截
test('拦截：保密是组合特征不是最高精度信号', () => {
  const alone = evaluateShield({ secrecy: true });
  assert.equal(alone.level, 'neutral');
  assert.equal(alone.say, SECRECY_ALONE);
  const combo = evaluateShield({ secrecy: true, transfer: true });
  assert.equal(combo.level, 'strong');
  assert.equal(combo.say, STRONG_WARNING);
  assert.ok(combo.triggeredBy.includes('要求对家人保密'));
  assert.ok(combo.postSummary!.startsWith('这次拦下了什么：'));
  assert.equal(HARD_SIGNALS.length, 3);
  assert.deepEqual(SECRECY_COMBINATION, ['转账', '验证码', '屏幕共享']);
});
test('拦截：无歧义动作型信号升硬规则；医疗/代拨/代付边界', () => {
  assert.equal(evaluateShield({ screenShare: true }).level, 'strong');
  assert.equal(evaluateShield({ bankPassword: true }).level, 'strong');
  assert.equal(evaluateShield({ stopMedication: true }).say, '我不能判断，我帮你联系家庭医生。');
  assert.ok(evaluateShield({ dialRequest: true }).say.includes('你自己按一下'));
  assert.ok(!evaluateShield({ delegation: true }).say.includes('我帮你办好了'));
  assert.deepEqual(CONTENT_PRINCIPLES, ['不辩论', '不科普', '不评价产品', '不驳面子']);
});
test('误报：不承诺家里人回访；情感边界不写治抑郁', () => {
  assert.equal(MISREPORT.speech, speechById('false-alarm')!.reply);
  assert.ok(MISREPORT.deleted.includes('空承诺'));
  assert.equal(EMOTION_BOUNDARY.notClaim, '陪伴能治抑郁');
  assert.equal(EMOTION_BOUNDARY.expectation, '提供连接的机会');
  assert.ok(EMOTION_BOUNDARY.implement.includes('交互退出与关系终止机制'));
});

// §3/§7 记忆与同意
test('记忆：该记/不该记分明；谁能看分角色', () => {
  assert.ok(SHOULD_REMEMBER.药.some(x => x.includes('别名')));
  assert.ok(MUST_NOT_REMEMBER.includes('原始画面'));
  assert.ok(MUST_NOT_REMEMBER.some(x => x.includes('拉时长')));
  assert.equal(VISIBILITY.child, '子女默认只看事件摘要');
  assert.equal(VISIBILITY.community, '社区只在急呼时看事件摘要');
  assert.ok(CONSENT_REQUIREMENTS.includes('同意界面不得夹带其他事项'));
  assert.ok(RETENTION.rule.includes('不让三年前的话'));
});
test('同意：逐项单独同意、撤回级联清历史摘要、接收方告知', () => {
  const cr = new ConsentRegistry();
  const item = { key: 'family-summary', recipientName: '女儿', recipientContact: '138****',
    purpose: '事件摘要告知', infoKinds: ['服药'], retentionDays: 90, granted: true };
  assert.deepEqual(cr.validateSinglePurpose(item), []);
  assert.equal(cr.isGranted('family-summary'), false);
  cr.grant(item); cr.pushHistory('今天吃药：确认 2 次');
  assert.equal(cr.isGranted('family-summary'), true);
  assert.equal(cr.envelope('family-summary'), RECEIVER_NOTICE.replace('XX', '女儿'));
  assert.ok(RECEIVER_ROLE.includes('被动接收方'));
  const w = cr.withdraw('family-summary');
  assert.deepEqual(w, { removed: true, clearedHistory: 1 });
  assert.deepEqual(cr.getHistory(), []);
  assert.equal(cr.envelope('family-summary'), undefined);
});
test('授权变更：引向持证，设备不出能力判定；撤机有话术与删除确认单', () => {
  assert.equal(AUTHORITY_CHANGE.driver, '由持证人员或社区评估结果驱动');
  assert.equal(guardCapabilityJudgement('认知能力下降').ok, false);
  assert.equal(guardCapabilityJudgement('你今天气色不错').ok, true);
  assert.deepEqual(EXIT_ASSETS, ['记忆', '相册', '偏好']);
  assert.ok(WITHDRAWAL_SPEECH.length > 0);
  assert.ok(DELETION_CONFIRM.includes('不静默消失'));
});

// §4 内容库
test('内容：一句话点得动是唯一验收口径；三禁令与六项停止主动投入', () => {
  assert.equal(ACCEPTANCE_ONLY, '老人一句话点得动即算通过');
  assert.equal(LOCAL_OPERAS.length, 8);
  assert.ok(OUT_OF_FIRST_RELEASE.some(x => x.includes('四级粒度')));
  assert.deepEqual(THREE_BANS, ['不弹广告', '不自动续播到陌生内容', '不用推荐算法拉时长']);
  assert.equal(STOP_PROACTIVE.length, 6);
  assert.ok(STOP_RULE.includes('老人主动问才答'));
  assert.equal(GIFT_LEDGER.passiveOnly, true);
  assert.equal(GIFT_LEDGER.reply, '王家上次随的是两百，我先记着，你点头我再算数');
  assert.ok(REPAIR.noThreeQuestions.includes('不追问三连'));
});

// §8 分层档
test('分层：四档不是功能开关；失智档须持证评估', () => {
  assert.equal(TIERS.length, 4);
  assert.equal(tierOf('active').enabled.includes('术语翻译'), true);
  assert.equal(isEnabled('active', '陪伴型内容'), false);
  assert.equal(isEnabled('dementia', '政务翻译'), false);
  assert.equal(canActivate('active', false), true);
  assert.equal(canActivate('dementia', false), false);
  assert.equal(canActivate('dementia', true), true);
  assert.equal(EFFECT_EXPECTATION, '提供连接的机会');
  assert.ok(NO_CROSS_PUSH.includes('互推'));
});

// §10 指标与事故
test('指标：五个、不用时长与轮次、事故判定可运行', () => {
  assert.equal(METRICS.length, 5);
  assert.deepEqual(NO_KPI, ['使用时长', '对话轮次']);
  assert.ok(NO_KPI_REASON.includes('老人被困住了'));
  assert.equal(CONTENT_INCIDENTS.length, 5);
  assert.deepEqual(detectIncidents({ falseAlarmExplained: false }), ['误报后没补那句话']);
  assert.deepEqual(detectIncidents({ sameTopicCountToday: 3 }), ['同一件事一天说第三遍']);
  assert.deepEqual(detectIncidents({ expiredTranslationUsed: true }), ['过期译文继续作答']);
  assert.deepEqual(detectIncidents({}), [], '未给状态不得凭空报事故');
});

// §9/§11 归属与首发五包
test('防串账：六项归属、可承担度≠内容贡献；首发五包与运营基线', () => {
  assert.equal(NOT_CONTENT_CREDIT.length, 6);
  assert.ok(CREDIT_STATEMENT.includes('可承担度 90% ≠ 内容贡献 90%'));
  assert.equal(FIRST_FIVE_PACKS.length, 5);
  assert.equal(LATER_PACKS.length, 4);
  assert.equal(OPERATION_BASELINE.length, 7);
  assert.ok(NIGHT_RULES.includes('隐私区优先非视觉传感'));
  assert.ok(DO_NOT.includes('不输出「内在能力下降」判定'));
});

// 补证报告修订吸收
test('补证：四件差异化分级、长护险精确口径、试点两套门槛', () => {
  assert.equal(DIFFERENTIATION.length, 4);
  assert.equal(DIFFERENTIATION.filter(d => d.basis === 'contrast').length, 2);
  assert.equal(DIFFERENTIATION.filter(d => d.basis === 'strong-inference').length, 2);
  assert.equal(LONG_TERM_CARE.robotsReimbursable, false);
  assert.ok(LONG_TERM_CARE.officialWording.includes('探索'));
  assert.ok(LONG_TERM_CARE.catalog.includes('36 项'));
  assert.equal(PILOT_THRESHOLDS.home.households, 200);
  assert.equal(PILOT_THRESHOLDS.institution.communitiesOrInstitutions, 20);
  assert.equal(EVIDENCE_CUTOFF, '2026-12-14');
});
test('补证：G4 粗算标注非预测、G5 义务/推断区分、G6 工程假设', () => {
  assert.ok(G4_ROUGH.disclaimer.includes('粗算非预测'));
  assert.equal(G4_ROUGH.missingParams.length, 5);
  assert.ok(COMPLIANCE.obligations.length >= 6);
  assert.ok(COMPLIANCE.inferences.length >= 3);
  assert.ok(COMPLIANCE.noDurationKpi.includes('增强情感依恋'));
  assert.equal(ARCHITECTURE_ASSUMPTIONS.level, 'engineering-assumption');
  assert.equal(ARCHITECTURE_ASSUMPTIONS.items.length, 6);
  assert.ok(ARCHITECTURE_ASSUMPTIONS.claim.includes('非外部实证结论'));
});
test('补证：加限定、开放项、数字口径、业务判定不隐去', () => {
  assert.equal(ANTHROPOMORPHISM_SUPPORT.length, 4);
  assert.equal(EFFECT_LIMITS.length, 5);
  assert.ok(EMOTION_SIGNAL_GAP.includes('须自家访谈判定'));
  assert.ok(ONE_SHOT_BASELINE_GAP.includes('须自家点动测试建立'));
  assert.ok(OPEN_ITEMS.some(x => x.includes('≥200 户/200 台套')));
  assert.ok(OPEN_ITEMS.some(x => x.includes('矛盾条款')));
  assert.equal(ACCEPTED_RESIDUE.length, 4);
  assert.ok(NUMBER_RULINGS.some(x => x.includes('38%')));
  assert.equal(BUSINESS_JUDGEMENT.contentPackFeasible, true);
  assert.ok(BUSINESS_JUDGEMENT.businessModelNotEstablished.includes('不成立'));
  assert.equal(BUSINESS_JUDGEMENT.noPromises.length, 3);
  assert.equal(INCUMBENT_SUPPLY.length, 5);
  assert.ok(INCUMBENT_CONCLUSION.includes('够用即可'));
});
