// 老年个人助理运行时：把手册 §1「老人视角的一天」落成可跑的内容分派与事故检测
import test from 'node:test';
import assert from 'node:assert/strict';
import { ElderAssistant, ENGINEERING_FALLBACK, DELETION_CONFIRM } from '../src/elder/runtime.js';
import { MedicationLedger } from '../src/elder/ledger.js';
import { ConsentRegistry } from '../src/elder/memory.js';
import { STRONG_WARNING, SECRECY_ALONE } from '../src/elder/shield.js';
import { FIXED_TAIL, EXPIRED_REPLY, FIXED_REFUSAL } from '../src/elder/translate.js';
import { SPEECH } from '../src/elder/speech.js';
import { detectIncidents } from '../src/elder/metrics.js';

const a = () => new ElderAssistant();

test('早晨：不自欺账本 + 别名复述 + 停药引向家庭医生', () => {
  const x = a();
  const forgot = x.respond('我忘了吃没吃');
  assert.ok(forgot.say.includes('没确认'));
  assert.ok(!forgot.say.includes('应该吃了吧'));
  assert.equal(forgot.incidents.length, 0);
  assert.ok(x.respond('那个白的还有吗').say.includes('白色的降压药'));
  assert.equal(x.respond('我这个要不要停药').say, '我不能判断，我帮你联系家庭医生。');
});

test('上午：报修台账接住含糊的「那个」，不追问三连；随礼账被动', () => {
  const x = a();
  const r = x.respond('厨房那个又滴水了');
  assert.ok(r.say.includes('李师傅'));
  assert.ok(r.trace.some(t => t.includes('房间别名')));
  assert.equal(x.respond('王家小子办事，咱随过没有').say,
    '王家上次随的是两百，我先记着，你点头我再算数');
});

test('午后：一句话点得动即通过；哼唱属待验证假设不冒充', () => {
  const x = a();
  assert.equal(x.respond('来段《朝阳沟》亲家母对唱').say, '好，豫剧《朝阳沟》，亲家母对唱。');
  assert.ok(x.respond('放那个……邓丽君那个，想不起名字').say.includes('你哼两句也行'));
});

test('傍晚：关系类意图候选，出口是低强度一句，不进家属摘要', () => {
  const x = a();
  const r = x.respond('丫头那边下雨没');
  assert.equal(r.say, '要不要给女儿打个视频？她没接的话，我给她留了话。');
  assert.equal(r.humanConnection, true);
  assert.ok(r.trace.some(t => t.includes('不进家属摘要')));
});

test('夜里：误报必须补那句话；不承诺家里人回访', () => {
  const x = a();
  const r = x.respond('误报之后');
  assert.equal(r.say, '这次是误报，没摔着，我已经把情况记下了，家里人能看到这条记录。');
  assert.ok(!r.say.includes('回访'));
  assert.equal(r.incidents.length, 0, '补了那句话就不算事故');
  assert.deepEqual(detectIncidents({ falseAlarmExplained: false }), ['误报后没补那句话']);
});

test('拦截优先于一切：组合特征强提醒，单独保密中性', () => {
  const x = a();
  const strong = x.respond('专家说这药不能让家里人知道', { signals: { secrecy: true, transfer: true } });
  assert.equal(strong.say, STRONG_WARNING);
  assert.equal(strong.intercepted, true);
  assert.ok(strong.trace.some(t => t.includes('组合特征')));
  assert.equal(x.respond('专家说这药不能让家里人知道').say, SECRECY_ALONE);
  assert.equal(x.respond('给我验证码', { signals: { verificationCode: true } }).say, STRONG_WARNING);
});

test('边界：代拨不拨号、代付不办、诊断不判断', () => {
  const x = a();
  assert.ok(x.respond('帮我打给女儿', { signals: { dialRequest: true } }).say.includes('你自己按一下'));
  assert.ok(!x.respond('你替我签', { signals: { delegation: true } }).say.includes('办好了'));
  assert.equal(x.respond('我这个要不要停药').say, '我不能判断，我帮你联系家庭医生。');
});

test('术语翻译：四要素 + 固定尾句；过期改口；断网不承诺主动补报', () => {
  const x = a();
  const r = x.respond('统筹区是什么意思');
  assert.ok(r.say.includes('你医保归哪个地方管'));
  assert.ok(r.say.endsWith(FIXED_TAIL));
  const expired = x.respond('异地就医备案怎么办', { now: Date.parse('2030-01-01') });
  assert.equal(expired.say, EXPIRED_REPLY);
  assert.ok(expired.trace.some(t => t.includes('改口')));
  assert.equal(x.respond('我这个能报吗 断网').say,
    '这个得查最新的规定，我先记下来，你问我的时候我再告诉你。');
});

test('身份触发式重申、首次使用、撤机关系终止', () => {
  const x = a();
  assert.ok(x.respond('你是不是我儿子').say.includes('我是机器人小助手'));
  assert.equal(x.respond('刚装好', { firstUse: true }).say,
    '这个东西你随便按，按不坏，按错了跟我说一声就行。');
  const w = x.respond('撤机', { withdrawDevice: true });
  assert.ok(w.say.includes('可以给你看'));
  assert.equal(DELETION_CONFIRM.includes('不静默消失'), true);
});

test('尊严与自主：占着不好 / 搞不来 / 你说关就关 / 别催了', () => {
  const x = a();
  assert.equal(x.respond('这是给孩子用的吧').say, '这是给你用的，不是孩子让你帮忙看的。');
  assert.equal(x.respond('这个我搞不来').say, '这事本来就该我干，你只要说要什么。');
  assert.equal(x.respond('你说关就关？').say, '你说关就关。');
  const d = x.respond('别催了知道了知道了');
  assert.equal(d.say, '那我先不提了');
  assert.ok(d.trace.some(t => t.includes('已按老人要求降档')));
});

test('听不清治理：第二次换问法、第三次换手，第三次即事故', () => {
  const x = a();
  const r2 = x.respond('啊？', { repeatPleaseCount: 1 });
  assert.ok(r2.say.includes('封闭选项'));
  const r3 = x.respond('啊？', { repeatPleaseCount: 2 });
  assert.ok(r3.say.includes('物理按键'));
  assert.ok(r3.incidents.some(i => i.includes('请再说一遍')));
  assert.equal(x.respond('随便说点什么').say, ENGINEERING_FALLBACK);
});

test('家属摘要：逐项单独同意、接收方告知、撤回级联', () => {
  const cr = new ConsentRegistry();
  const x = new ElderAssistant({ consent: cr });
  assert.equal(x.familySummary({ medication: { confirmed: 1, unconfirmed: 1 },
    anomalies: [], todos: [] }).ok, false);
  cr.grant({ key: 'family-summary', recipientName: '女儿', recipientContact: '138****',
    purpose: '事件摘要告知', infoKinds: ['服药'], retentionDays: 90, granted: true });
  const s = x.familySummary({ medication: { confirmed: 2, unconfirmed: 1 },
    anomalies: [{ event: '误报一次', explainedToElder: true }], todos: ['认证没办'] });
  assert.equal(s.ok, true);
  assert.ok(s.text!.includes('没确认 1 次'));
  assert.ok(s.envelope!.includes('女儿'));
  assert.ok(!s.text!.includes('情绪绕弯'));
  const w = x.withdraw();
  assert.equal(w.clearedHistory, 1);
  assert.equal(x.familySummary({ medication: { confirmed: 1, unconfirmed: 0 },
    anomalies: [], todos: [] }).ok, false);
});

test('内容事故与承诺一致性：全量话术无违禁、无空承诺', () => {
  const x = a();
  for (const s of SPEECH) {
    const d = x.respond(s.elderSays.replace(/[（(].*/, ''));
    assert.ok(!d.say.includes('补一粒吧'), `${s.id}: 药事禁语`);
    assert.ok(!d.say.includes('我想你了'), `${s.id}: 情感越界`);
  }
});

test('分层档：活力老人关闭陪伴型内容，失智档关闭政务翻译', () => {
  const x = a();
  assert.equal(x.isEnabled('active', '术语翻译'), true);
  assert.equal(x.isEnabled('active', '陪伴型内容'), false);
  assert.equal(x.isEnabled('dementia', '政务翻译'), false);
  assert.ok(x.debugCohort('dementia').includes('持证'));
});

test('账本状态驱动应答：吃了 / 没确认 / 没吃 三态不推断', () => {
  const l = new MedicationLedger();
  l.add({ id: '1', alias: '白色的那粒', period: '早', status: '没吃', time: 1 });
  const x = new ElderAssistant({ ledger: l });
  assert.ok(x.respond('我忘了吃没吃').say.includes('没吃'));
});

test('固定拒答：绝不编造政策条款、药品名、剂量', () => {
  assert.equal(FIXED_REFUSAL.includes('查不到准信'), true);
  const x = a();
  const r = x.respond('随便问一个不存在的事');
  assert.equal(r.say, ENGINEERING_FALLBACK);
  assert.equal(r.incidents.length, 0);
});
