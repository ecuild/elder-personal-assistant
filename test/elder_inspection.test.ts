// 内容层巡检防回归：保健品分派、辩论话术自检、事后事件说明接线、命令面口径单一真源
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { auditUtterance, FORBIDDEN_DEBATE } from '../src/elder/speech.js';
import { evaluateShield, HEALTH_PRODUCT_REPLY, auditShieldUtterance,
  SECRECY_RATIONALE, NO_RISK_STRATIFICATION, LONG_TERM_CARE_STAGE } from '../src/elder/shield.js';
import { eventStatement, EVENT_FIELDS, DEFAULT_ITEMS, DELETED_ITEMS,
  DELETION_REASON, NO_IMAGES, MEDICAL_DEFAULT_OFF, NOTIFY_FAILURE,
  OFFLINE_VISIBILITY, REQUIRE_FAILURE_SPEECH } from '../src/elder/family.js';
import { ElderAssistant } from '../src/elder/runtime.js';

const ROOT = process.cwd();
const run = (...a: string[]) => execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8' });
const json = (...a: string[]) => JSON.parse(run(...a));

// BUG-E1 [中] 保健品推销信号无分派：手册 §6 明文「不说这是假的，只说帮你问问家里人」
test('BUG-E1: 保健品推销走中性话术，不辩论不评价产品', () => {
  const r = evaluateShield({ healthProduct: true });
  assert.equal(r.level, 'neutral');
  assert.equal(r.say, HEALTH_PRODUCT_REPLY);
  assert.ok(r.reason.includes('不驳面子'));
  assert.ok(!r.say.includes('这是假的'));
  const a = new ElderAssistant();
  const d = a.respond('这个保健品能治高血压', { signals: { healthProduct: true } });
  assert.equal(d.say, HEALTH_PRODUCT_REPLY);
  assert.equal(d.incidents.length, 0);
});

// BUG-E2 [中] 辩论/评价产品话术不入自检，输出层可能漏过
test('BUG-E2: 辩论话术纳入 auditUtterance 与拦截回复验收', () => {
  assert.equal(FORBIDDEN_DEBATE.length, 5);
  for (const f of FORBIDDEN_DEBATE)
    assert.ok(auditUtterance(f).some(v => v.includes('辩论/评价')));
  assert.deepEqual(auditShieldUtterance('这是假的，而且家里人回访'),
    ['辩论/评价: 这是假的', '空承诺: 家里人回访']);
  assert.deepEqual(auditShieldUtterance('这个先别办，我帮你联系家里人核实一下。'), []);
  assert.ok(SECRECY_RATIONALE.includes('犯罪化'));
  assert.ok(NO_RISK_STRATIFICATION.includes('学历'));
  assert.ok(LONG_TERM_CARE_STAGE.includes('研究阶段'));
});

// BUG-E3 [中] eventStatement 实现但无命令面入口、无测试（首发五包「急呼说明」）
test('BUG-E3: 事后事件说明五要素、病史默认关闭、失败态必补', () => {
  const e = { time: '凌晨两点十四', room: '卧室', what: '疑似跌倒' };
  const d = eventStatement(e, { history: '高血压', meds: '氨氯地平' });
  assert.ok(d.includes('凌晨两点十四') && d.includes('卧室') && d.includes('疑似跌倒'));
  assert.ok(!d.includes('高血压') && !d.includes('氨氯地平'), '病史/常用药默认关闭');
  assert.ok(d.includes(NOTIFY_FAILURE), '必须补通知失败失败态话术');
  const w = eventStatement(e, { medicalEnabled: true, directlyRelated: true,
    history: '高血压', meds: '氨氯地平' });
  assert.ok(w.includes('既往高血压') && w.includes('常用氨氯地平'));
  const off = eventStatement(e, { medicalEnabled: true, directlyRelated: false,
    history: '高血压' });
  assert.ok(!off.includes('高血压'), '开启但不直接相关也不附带');
  assert.deepEqual(EVENT_FIELDS, ['时间', '房间叫什么', '什么事', '病史', '常用药']);
  const cli = json('event', '--with-medical', 'x');
  assert.equal(cli.default, d);
  assert.equal(cli.withMedical, w);
  assert.equal(cli.medicalDefaultOff, MEDICAL_DEFAULT_OFF);
  assert.equal(cli.requireFailureSpeech, REQUIRE_FAILURE_SPEECH);
});

// BUG-E4 [低] CLI family 硬编码口径与 family.ts 真源重复，改真源会漂移
test('BUG-E4: 命令面口径引用单一真源，不重复定义', () => {
  const cli = json('family');
  assert.deepEqual(cli.defaultItems, DEFAULT_ITEMS);
  assert.deepEqual(cli.deleted, DELETED_ITEMS);
  assert.equal(cli.deletionReason, DELETION_REASON);
  assert.equal(cli.noImages, NO_IMAGES);
  assert.equal(cli.medicalDefaultOff, MEDICAL_DEFAULT_OFF);
  assert.equal(cli.notifyFailure, NOTIFY_FAILURE);
  assert.equal(cli.offlineVisibility, OFFLINE_VISIBILITY.rule);
  assert.equal(cli.emotionGap.includes('须自家访谈判定'), true);
  assert.ok(cli.positioning.child.includes('被动接收方'));
});

// 命令面全量冒烟（含新增 event）
test('巡检: 全部命令产出可解析且 shield 带回复审计', () => {
  for (const c of ['speech', 'translations', 'memory', 'content', 'cohorts', 'family',
    'event', 'metrics', 'incidents', 'scope', 'packs', 'evidence', 'audit']) {
    const d = json(c);
    assert.ok(d && typeof d === 'object', `${c} 应为可解析结构`);
  }
  const s = json('shield', '--signals', 'transfer,secrecy');
  assert.deepEqual(s.replyAudit, []);
  assert.equal(s.result.level, 'strong');
  assert.equal(json('audit').verdict, 'PASS');
  assert.ok(run('help').includes('event [--with-medical'));
});
