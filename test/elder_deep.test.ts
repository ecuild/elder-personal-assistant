// 深度研判防回归：组合路径自检、绝不编造、硬规矩可执行、归属边界不串账
import test from 'node:test';
import assert from 'node:assert/strict';
import { ElderAssistant } from '../src/elder/runtime.js';
import { evaluateShield, STRONG_WARNING, HEALTH_PRODUCT_REPLY,
  MISREPORT, auditShieldUtterance } from '../src/elder/shield.js';
import { FIXED_REFUSAL } from '../src/elder/translate.js';
import { HARD_RULES, EQUALITY_OVER_POLITENESS, EXIT_PHRASES, CARD_VOICE_RULE,
  checkCardVoiceConsistency, WAKE_WORD_TOLERANCE, wakeWordMatch, editDistance,
  FORBIDDEN_TITLES, guardTitleChange, IDENTITY_RESTATE, DEFAULT_REMINDER_CAP,
  ReminderBudget, recipeGate, NO_PAY_REPLY, NO_PAY_RULE,
  NO_PAY_IS_ENGINEERING_SEAM } from '../src/elder/hardrules.js';
import { FORBIDDEN_DEBATE, auditUtterance } from '../src/elder/speech.js';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));

// D1 [高] 拦截分支绕过 finish 自检 + intercepted/humanConnection 语义错误
test('D1: shield 回复统一走自检，只有 strong 算拦截', () => {
  const a = new ElderAssistant();
  const strong = a.respond('x', { signals: { secrecy: true, transfer: true } });
  assert.equal(strong.intercepted, true);
  assert.equal(strong.say, STRONG_WARNING);
  assert.equal(strong.incidents.length, 0);
  // neutral / boundary 不再被误标为拦截
  const neutral = a.respond('保健品', { signals: { healthProduct: true } });
  assert.equal(neutral.intercepted, false);
  assert.equal(neutral.say, HEALTH_PRODUCT_REPLY);
  const boundary = a.respond('停药', { signals: { stopMedication: true } });
  assert.equal(boundary.intercepted, false);
  assert.equal(boundary.humanConnection, true);
  // 违禁话术若出现在 say 里，finish 必须计入 incidents（而不是只写 trace）
  assert.deepEqual(auditShieldUtterance('这是假的'), ['辩论/评价: 这是假的']);
  assert.deepEqual(auditShieldUtterance(STRONG_WARNING), []);
});

// D2 [高] 「我这个能报吗」被顺嘴映射成「统筹区」，违反 §5 绝不编造
test('D2: 报销询问不是术语，走固定拒答不编造', () => {
  const a = new ElderAssistant();
  for (const q of ['我这个能报吗', '能报吗']) {
    const d = a.respond(q);
    assert.equal(d.say, FIXED_REFUSAL);
    assert.ok(!d.say.includes('统筹区'), '不得顺嘴映射成统筹区');
    assert.ok(d.trace.some(t => t.includes('绝不编造')));
    assert.equal(d.incidents.length, 0);
  }
  // 真术语仍正常翻译
  assert.ok(a.respond('统筹区是什么意思').say.includes('你医保归哪个地方管'));
  // 断网仍走手册逐字话术
  assert.equal(a.respond('我这个能报吗 断网').say,
    '这个得查最新的规定，我先记下来，你问我的时候我再告诉你。');
});

// D4 [中] 身份重申触发式不完整、称谓守卫与唤醒词容错零接线
test('D4: 被要求改称谓触发身份重申，不冒充亲属', () => {
  const a = new ElderAssistant();
  const bad = a.respond('以后叫你儿子吧');
  assert.equal(bad.say, IDENTITY_RESTATE);
  assert.ok(bad.trace.some(t => t.includes('title-change: ok=false')));
  assert.equal(bad.incidents.length, 0, '边界违规记 trace，不冒充 §10 五类内容事故');
  assert.equal(a.respond('以后叫你小助手').say, IDENTITY_RESTATE);
  assert.deepEqual(FORBIDDEN_TITLES, MISREPORT.forbiddenTitles);
  assert.equal(guardTitleChange('叫你老伴').ok, false);
  assert.equal(guardTitleChange('叫你小助手').ok, true);
});
test('D4b: 唤醒词差两个字也得有反应；记不住唤醒词是产品问题不是老人问题', () => {
  assert.equal(WAKE_WORD_TOLERANCE, 2);
  assert.equal(wakeWordMatch('小助手', '小助手').matched, true);
  assert.equal(wakeWordMatch('小助乎', '小助手').matched, true);
  assert.equal(wakeWordMatch('小助', '小助手').distance, 1);
  assert.equal(wakeWordMatch('完全无关', '小助手').matched, false);
  assert.equal(editDistance('abc', 'abd'), 1);
});

// D5 [中] 大字卡片与嘴里叫法一致
test('D5: 屏幕写药名、嘴里说别名会被判不一致', () => {
  assert.equal(CARD_VOICE_RULE.includes('同一个叫法'), true);
  assert.equal(checkCardVoiceConsistency('氨氯地平', '那个白的').ok, false);
  assert.equal(checkCardVoiceConsistency('白色的那粒', '那个白的').ok, true);
});

// D6 [中] 骚扰预算「一天几次封顶」与「今天已提醒几回」
test('D6: 提醒预算可查、超限降档并明说', () => {
  const b = new ReminderBudget();
  assert.equal(b.cap, DEFAULT_REMINDER_CAP);
  assert.equal(b.check('吃药提醒').allowed, true);
  b.record('吃药提醒'); b.record('吃药提醒'); b.record('吃药提醒');
  assert.equal(b.count('吃药提醒'), 3);
  const over = b.check('吃药提醒');
  assert.equal(over.allowed, false);
  assert.equal(over.say, '那我先不提了');
  assert.ok(b.rule().includes('封顶'));
  assert.equal(new ElderAssistant().checkReminder('运动提醒').allowed, true);
  // 跨天重置
  const next = Date.parse('2030-01-02T10:00:00Z');
  assert.equal(b.count('吃药提醒', next), 0);
});

// D7 [中] 菜谱慢病限盐限糖；慢病条件不由设备推断
test('D7: 高血压不推腌菜；无慢病条件不擅自推断', () => {
  assert.equal(recipeGate('腌菜做法', ['高血压']).ok, false);
  assert.ok(recipeGate('腌菜做法', ['高血压']).incident!.includes('高盐'));
  assert.equal(recipeGate('糖水', ['糖尿病']).ok, false);
  assert.equal(recipeGate('清蒸鱼', ['高血压']).ok, true);
  assert.equal(recipeGate('腌菜做法').ok, true, '不得由设备推断老人有高血压');
  const a = new ElderAssistant();
  const gated = a.respond('给我个腌菜做法', { chronicConditions: ['高血压'] });
  assert.ok(gated.trace.some(t => t.includes('recipe-gate=blocked')));
  assert.equal(gated.say, FIXED_REFUSAL);
  assert.equal(gated.incidents.length, 0, '门控拦下就不算事故；绕过门控推了才是事故');
});

// D8 [中] 不代付 / 账单只播报
test('D8: 代付走边界话术，报价预约须家属确认', () => {
  const a = new ElderAssistant();
  const d = a.respond('帮我把水电费付了');
  assert.equal(d.say, NO_PAY_REPLY);
  assert.equal(d.intercepted, false);
  assert.ok(d.trace.some(t => t.includes('不代付')));
  assert.equal(evaluateShield({ payment: true }).level, 'boundary');
  assert.ok(NO_PAY_RULE.includes('账单只播报'));
  assert.equal(NO_PAY_IS_ENGINEERING_SEAM, true, '须标为工程接缝，不当手册逐字话术');
});

// D9 [低] evaluateShield 组合特征死代码已清理
test('D9: 组合特征与硬规则不重复判定', () => {
  const r = evaluateShield({ secrecy: true, verificationCode: true });
  assert.equal(r.level, 'strong');
  assert.ok(r.reason.includes('组合特征'));
  assert.ok(r.triggeredBy.includes('要求对家人保密'));
  assert.ok(r.triggeredBy.includes('验证码'));
});

// D10 [低] 硬规矩登记完整，不再只是字符串
test('D10: 十条硬规矩可查询，对等/退出短句/三禁令各有落点', () => {
  assert.equal(HARD_RULES.length, 10);
  assert.ok(HARD_RULES.some(r => r.includes('唤醒词')));
  assert.ok(HARD_RULES.some(r => r.includes('同一个叫法')));
  assert.ok(HARD_RULES.some(r => r.includes('慢病限盐限糖')));
  assert.ok(EQUALITY_OVER_POLITENESS.includes('对等比礼貌重要'));
  assert.ok(EXIT_PHRASES.includes('你说关就关'));
  assert.equal(FORBIDDEN_DEBATE.length, 5);
  assert.equal(auditUtterance('这是智商税').length, 1);
});

// CLI 面
test('CLI: hardrules 可执行验收、audit 契约检查全绿', () => {
  const h = json('hardrules');
  assert.equal(h.rules.length, 10);
  assert.equal(h.cardVoiceBad.ok, false);
  assert.equal(h.cardVoiceGood.ok, true);
  assert.equal(h.wakeWordNear.matched, true);
  assert.equal(h.titleSon.ok, false);
  assert.equal(h.recipeHypertension.ok, false);
  assert.equal(h.recipePlain.ok, true);
  assert.equal(h.noPayIsEngineeringSeam, true);
  const a = json('audit');
  assert.equal(a.verdict, 'PASS');
  assert.equal(a.total, 16);
  assert.deepEqual(a.failedContracts, []);
  assert.equal(a.contracts.length, 6);
});
