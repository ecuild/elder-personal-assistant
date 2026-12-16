// v5 §8.5 单次协助请求 + 指标升级 + 别名回流 + 处置留痕的回归测试。
// 关键断言均为 reverse-probe 形状：改造前缺失（red）、改造后通过（green）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { AssistRequestFlow, OUTCOME_SPEECH, OUTCOME_HARD_BOUNDARY,
  requestClosureRate, DRAFT_SPEECH } from '../src/elder/assist_request.js';
import { detectFalseCompletion, METRICS, FALSE_COMPLETION_CLAIMS } from '../src/elder/metrics.js';
import { AliasRegistry, UTTERANCE_RULING } from '../src/elder/utterance.js';
import { TRANSLATIONS } from '../src/elder/translate.js';
import { ElderAssistant } from '../src/elder/runtime.js';
import { RoleAssistant } from '../src/elder/role_runtime.js';
import { ConsentRegistry } from '../src/elder/memory.js';
import { buildSummary, OPTIONAL_ADD, NOT_ADDED, RECEIPT_BOUNDARY } from '../src/elder/family.js';
import { speechById } from '../src/elder/speech.js';

const T0 = Date.parse('2026-12-15T10:00:00+08:00');
const scope = () => ({ once: true as const, matter: '下周二社区医院复诊',
  recipient: '小林', fields: ['时间', '什么事'], expiresAt: Date.parse('2026-12-22T18:00:00+08:00') });

function flowWithReflow(onCorrection?: (r: string, c: string) => void) {
  return new AssistRequestFlow('下周二社区医院复诊，想找小林陪我去',
    { now: () => T0, onCorrection });
}

test('v5-1 状态机：draft→修正回流→ready→send→resolved，五分支都有下一句话', () => {
  const corrections: Array<[string, string]> = [];
  const f = flowWithReflow((r, c) => corrections.push([r, c]));
  const d = f.draft();
  assert.equal(f.state().phase, 'draft');
  assert.ok(d.say.includes('对吗'), '整理后让老人修正');

  const corr = f.correct('取药', '复诊');
  assert.equal(corr.say, OUTCOME_SPEECH['misheard-fixed'], '听错当场改：不要求重讲来龙去脉');
  assert.deepEqual(corrections, [['取药', '复诊']], '修正回流到别名/说法表');

  const r = f.askToSend(scope());
  assert.equal(f.state().phase, 'ready');
  assert.ok(r.say.includes('一次、一件事'), '发出前给单次分享范围');

  const sent = f.send();
  assert.equal(f.state().phase, 'sent');
  assert.ok(sent.say.includes('收到没有我不确定'), '只说留了话，不承诺办成');

  for (const outcome of Object.keys(OUTCOME_SPEECH) as Array<keyof typeof OUTCOME_SPEECH>) {
    const g = flowWithReflow();
    g.draft(); g.askToSend(scope()); g.send();
    const res = g.resolve(outcome, { byWhom: '小林' });
    assert.equal(g.state().phase, 'resolved');
    assert.equal(res.say, OUTCOME_SPEECH[outcome], `${outcome} 话术逐字对齐手册`);
    assert.ok(res.receipt.at === T0, '留痕带时间戳');
    assert.ok(g.state().trace.some(t => t.includes(OUTCOME_HARD_BOUNDARY[outcome])), `${outcome} 硬边界进轨迹`);
  }
});

test('v5-2 撤回当场生效：清分享、只记撤回、不通知子女', () => {
  const f = flowWithReflow();
  f.draft(); f.askToSend(scope()); f.send();
  const res = f.resolve('elder-withdrew');
  assert.equal(res.say, '好，那我不发了。');
  assert.equal(f.state().scope, undefined, '撤回清掉这次分享范围');
  const trace = f.state().trace.join('|');
  assert.ok(trace.includes('已按老人要求撤回'));
  assert.ok(trace.includes('不通知子女'), '硬边界明确声明不通知子女"你妈撤回了"');
  assert.ok(!/已通知|notified|推送子女/.test(trace), '没有独立的通知子女动作记录');
});

test('v5-3 未回应不进家属摘要当焦虑素材；闭环率只认结果分支', () => {
  const f = flowWithReflow();
  f.draft(); f.askToSend(scope()); f.send();
  f.resolve('no-response');
  assert.ok(f.state().trace.join('|').includes('不进家属摘要当焦虑素材'));
  // 只发出未落分支：闭环率 0；落分支后 1
  assert.equal(requestClosureRate({ sent: 1, resolved: 0 }).rate, 0);
  assert.equal(requestClosureRate({ sent: 1, resolved: 1 }).rate, 1);
  assert.equal(requestClosureRate({ sent: 0, resolved: 0 }).rate, 0);
});

test('v5-4 防串账：只留话未落分支时"办成了"类断言被检出', () => {
  for (const claim of FALSE_COMPLETION_CLAIMS) {
    assert.ok(detectFalseCompletion(claim, false).length > 0, `${claim} 应被检出`);
    assert.deepEqual(detectFalseCompletion(claim, true), [], '已落分支后允许相应陈述');
  }
  assert.deepEqual(detectFalseCompletion('还没回。要不要我再问一次', false), [], '合规话术不误伤');
});

test('v5-5 指标定义升级：接通≠聊上≠办成', () => {
  const m = METRICS.find(x => x.name.includes('真人连接促成率'))!;
  assert.ok(m.definition.includes('结果分支'), '定义改为有结果分支的请求闭环率');
  assert.ok(m.risk.includes('接通 ≠ 聊上 ≠ 办成'));
});

test('v5-6 别名回流：修正词回流单一注册表，且与术语表同源', () => {
  const reg = new AliasRegistry();
  const added = reg.recordCorrection('取药', '复诊');
  assert.equal(added.length, 2, '听错词与改对词都收录，避免下一户再错');
  assert.equal(reg.sourceOf('复诊'), 'correction');
  assert.equal(reg.resolve('我记成取药了').canonical, '复诊');
  assert.ok(reg.knownWritten().includes('长护险'), '与术语翻译表同源的一套老人词');
  assert.ok(UTTERANCE_RULING.priority.includes('先补说法与别名'));
});

test('v5-7 处置留痕：给老人看的凭据，默认不渲染、不外泄', () => {
  const consent = new ConsentRegistry();
  consent.grant({ key: 'k', recipientName: '女儿', recipientContact: '138',
    purpose: '事件摘要', infoKinds: ['服药'], retentionDays: 90, granted: true });
  const base = { medication: { confirmed: 1, unconfirmed: 0 }, anomalies: [], todos: [] };
  const noReceipt = buildSummary(base, consent, 'k');
  assert.ok(!noReceipt.text!.includes('处置留痕'), '未提供留痕时默认不渲染');
  const withReceipt = buildSummary({ ...base,
    handlingReceipts: [{ who: '小林', action: '确认' as const, at: T0 }] }, consent, 'k');
  assert.ok(withReceipt.text!.includes('处置留痕'), '显式提供才渲染');
  assert.ok(withReceipt.text!.includes('小林确认'));
  assert.ok(OPTIONAL_ADD.includes('谁确认/驳回'), '可选增加项口径正确');
  assert.ok(NOT_ADDED.includes('情绪绕弯信号'), '不增加情绪绕弯信号');
  assert.ok(RECEIPT_BOUNDARY.includes('不得扩成子女可随时查看的明细'), '留痕是凭据不是监控素材');
});

test('v5-8 respond 接线：仅 pending 时命中结果分支，不污染普通对话', () => {
  const a = new ElderAssistant();
  const plain = a.respond('她说下周二陪我去', { assistRequestPending: false });
  assert.ok(!plain.say.includes('记在日历上'), '无 pending 时不命中，走普通分派');
  const pending = a.respond('她说下周二陪我去', { assistRequestPending: true });
  assert.equal(pending.say, OUTCOME_SPEECH.agreed, 'pending 时命中同意分支话术');
  const withdraw = a.respond('算了不发了', { assistRequestPending: true });
  assert.equal(withdraw.say, OUTCOME_SPEECH['elder-withdrew']);
  assert.equal(withdraw.humanConnection, false, '撤回不算促成连接');
});

test('v5-10 角色层最后一公里：pending 时委托实例，五分支经 RoleAssistant 可达', () => {
  const role = RoleAssistant.unified();
  const map: Array<[string, string]> = [
    ['她说下周二陪我去', OUTCOME_SPEECH.agreed],
    ['还没回音', OUTCOME_SPEECH['no-response']],
    ['这次不方便', OUTCOME_SPEECH.inconvenient],
    ['算了不发了', OUTCOME_SPEECH['elder-withdrew']],
    ['是复诊不是取药', OUTCOME_SPEECH['misheard-fixed']],
  ];
  for (const [input, expected] of map) {
    const d = role.respond(input, { assistRequestPending: true } as any);
    assert.equal(d.say, expected, `${input} 经角色层到达结果分支`);
    assert.ok(d.roleTrace.some(t => t.includes('§8.5结果分支')), '轨迹标明委托路径');
  }
  // 无 pending 不得命中（普通对话不被污染）
  const plain = role.respond('她说下周二陪我去');
  assert.notEqual(plain.say, OUTCOME_SPEECH.agreed);
});

test('v5-9 五条分支话术已入统一话术库并过审', () => {
  for (const [id, say] of Object.entries(OUTCOME_SPEECH)) {
    const entry = speechById(`assist-${id === 'inconvenient' ? 'inconvenient'
      : id === 'no-response' ? 'no-response' : id === 'elder-withdrew' ? 'withdrew'
      : id === 'misheard-fixed' ? 'misheard' : 'agreed'}`);
    assert.ok(entry, `${id} 在话术库`);
    assert.equal(entry!.reply, say, '话术库与状态机同源');
    assert.equal(entry!.evidence, 'hard-rule');
  }
  assert.ok(DRAFT_SPEECH.scope.includes('一次、一件事'));
});
