// 最终报告启发的**装配层实质改造**防回归：不是只读归档，是行为改了且可验证。
// 守住：不改话术/内容包/门禁判定、loop.ts 与 tools.ts 执行语义不变、FROZEN 内容冻结不变。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { elderDriver } from '../src/elder/bridge.js';
import { OSBroadcastQueue, moduleOutput, osS0Event, CAPABILITY_SPLIT,
  SERVICE_NOT_RESEARCH, PRIORITY_ORDER } from '../src/elder/os_queue.js';
import { classifyMiss, handoffPlan, AliasRegistry, UTTERANCE_RULING,
  COLLECTION_CYCLE } from '../src/elder/utterance.js';
import { guardClaim, guardSceneEvidence, admitRule, evidenceGuardReport } from '../src/elder/evidence_guard.js';
import { IncidentTracker, incidentProbe, INCIDENT_TYPES, HARASSMENT_BUDGET } from '../src/elder/incidents.js';
import { claimPilotMetric, lastGridDescriptor } from '../src/elder/last_grid.js';
import { releaseDecision } from '../src/elder/release.js';
import { FOUR_SENTENCES, INSIGHT_VERDICT } from '../src/elder/insight.js';
import { METRICS } from '../src/elder/metrics.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('bridge 行为不变：LLMDriver 契约、toolCalls 恒空、turns 形状', async () => {
  const d = elderDriver();
  const r = await d.chat([{ role: 'user', content: '我忘了吃没吃' }], ['grep', 'read']);
  assert.ok(r.content.includes('没确认'));
  assert.deepEqual(r.toolCalls, []);
  assert.equal(d.turns.length, 1);
  assert.equal(d.turns[0].violations, 0);
  assert.equal(d.descriptor().toolCalls, 'always empty（§9 内容层不执行动作）');
  assert.equal(d.descriptor().needsApiKey, false);
});

test('模块输出契约：产出动作码而非「整机已播报」', async () => {
  const d = elderDriver();
  await d.chat([{ role: 'user', content: '我忘了吃没吃' }], []);
  assert.equal(d.actions.length, 1);
  assert.equal(d.actions[0].code, 'S3_CONTENT');
  assert.equal(d.actions[0].priority, 'S3');
  assert.equal(d.actions[0].source, 'module-contract');
  assert.ok(d.descriptor().moduleOutput.includes('动作码'));
  assert.equal(d.descriptor().queueDecisions, 1);
  assert.equal(moduleOutput('随便一句').priority, 'S3');
});

test('OS 播报仲裁：S0>S1>S2>S3>S4 抢占，写好的话可能一句都不播', () => {
  assert.deepEqual(PRIORITY_ORDER, ['S0', 'S1', 'S2', 'S3', 'S4']);
  const q = new OSBroadcastQueue();
  const s3 = q.submit(moduleOutput('模块写好的话'));
  assert.equal(s3.broadcast, true);
  const s0 = q.submit({ code: 'S0_EMERGENCY', text: '急呼', priority: 'S0',
    source: 'os-realtime', time: Date.now() });
  assert.equal(s0.reason, 'preempted-existing-by-S0');
  assert.equal(s0.preempted[0].code, 'S3_CONTENT');
  assert.equal(q.suppressed().length, 1, '被抢占文案留痕可审计');

  const q2 = new OSBroadcastQueue();
  q2.submit({ code: 'S0_EMERGENCY', text: '急呼', priority: 'S0',
    source: 'os-realtime', time: Date.now() });
  const lost = q2.submit(moduleOutput('这句写好了但不播'));
  assert.equal(lost.broadcast, false);
  assert.equal(lost.reason, 'suppressed-by-S0');
  assert.ok(q2.suppressed().some(x => x.action.source === 'module-contract'));
  assert.equal(q2.activeAction()!.priority, 'S0');
});

test('S0 完全旁路生成模型：driverCalls=0，agent 只收闭环摘要', () => {
  const q = new OSBroadcastQueue();
  const e = osS0Event(q, { text: '凌晨两点十四，卧室，疑似跌倒', withMedical: true });
  assert.equal(e.driverCalls, 0);
  assert.equal(e.closureSummary, '事件已闭环');
  assert.ok(e.agentReceives.includes('不含图像'));
  assert.ok(e.note.includes('不输出能力判定'));
  const d = elderDriver();
  d.s0Event({ text: '夜间疑似跌倒' });
  assert.equal(d.turns.length, 0, 'S0 不经过 chat');
  assert.equal(d.actions.length, 0, 'S0 不产生模块动作码');
  assert.equal(d.queue.log[0].action.source, 'os-realtime');
  assert.equal(CAPABILITY_SPLIT.find(x => x.scene === '跌倒')!.module, '0%');
  assert.ok(SERVICE_NOT_RESEARCH.includes('误报信任修复'));
});

test('说法收录诊断：分水岭是「没听清」还是「没收录说法」', () => {
  const reg = new AliasRegistry();
  const miss = classifyMiss('放那个……电视里放过的那段', reg);
  assert.equal(miss.kind, 'not-collected');
  assert.ok(miss.reason.includes('先补说法与别名'));
  assert.equal(classifyMiss('灶披间那个又滴水了', reg).kind, 'matched');
  assert.equal(classifyMiss('嗯……啊', reg).kind, 'not-understood');
  assert.ok(UTTERANCE_RULING.notA.includes('不是模型不够大'));
  assert.equal(COLLECTION_CYCLE.level, 'open-item');
  assert.ok(COLLECTION_CYCLE.unresolved.includes('真机流程没跑过'));
});

test('别名注册表可整体替换，机制不动；第三次换手是等价路径', () => {
  const reg = new AliasRegistry();
  assert.equal(reg.resolve('灶披间').resolved, true);
  reg.register('李师傅', '上次维修记录');
  assert.equal(reg.resolve('李师傅换成王师傅了').resolved, true);
  reg.replaceAll({ '新叫法': '厨房' });
  assert.equal(reg.size(), 1);
  assert.equal(reg.resolve('灶披间').resolved, false);
  assert.ok(reg.note.includes('不得当证据引用'));

  const h1 = handoffPlan(1), h2 = handoffPlan(2), h3 = handoffPlan(3);
  assert.equal(h1.mode, 'closed-options');
  assert.equal(h1.closedIntent, true);
  assert.ok(h1.slots! <= 3);
  assert.equal(h2.mode, 'big-card-or-button');
  assert.equal(h2.equivalentPath, true, '第三次换手是等价路径不是失败降级');
  assert.equal(h2.incident, null);
  assert.equal(h3.incident, 'three_repeats');
});

test('证据等级门控：拒绝抬高等级与合成场景误引', () => {
  assert.equal(guardClaim('strong-inference', '已证实的差异化').ok, false);
  assert.equal(guardClaim('engineering-assumption', '行业惯例').ok, false);
  assert.equal(guardClaim('pending-ab', '基线承诺').ok, false);
  assert.equal(guardClaim('authoritative', '伦理指引条文可核').ok, true);
  assert.equal(guardClaim('strong-inference', '强逻辑推断，须自家试点验证').ok, true);
  assert.equal(guardSceneEvidence('陈阿姨').ok, false);
  assert.equal(guardSceneEvidence('陈阿姨（合成场景设定）').ok, true);
  assert.ok(FOUR_SENTENCES.some(f => f.level === 'strong-inference'));
  const r = evidenceGuardReport();
  assert.equal(r.verdict, true);
  assert.equal(r.rejected, 3);
  assert.equal(r.sceneRejected, 1);
  assert.equal(r.flagged, 1);
});

test('四句人话准入：归不进四句的登记项 flagged，不静默删除', () => {
  assert.equal(admitRule('有人替我记着').admitted, true);
  assert.equal(admitRule('有人不烦我').sentence, '有人不烦我');
  const bad = admitRule('提升对话轮次');
  assert.equal(bad.admitted, false);
  assert.ok(bad.reason.includes('不属于本报告'));
});

test('内容事故与骚扰预算：五类全覆盖、回退当周改动、当场降档', () => {
  const p = incidentProbe();
  assert.equal(p.allCovered, true);
  assert.equal(p.tracker.rollbackWeek, true);
  assert.equal(p.tracker.stopNewAlerts, true);
  assert.equal(p.hush.muted, true);
  assert.equal(INCIDENT_TYPES.length, 5);
  assert.equal(HARASSMENT_BUDGET.dailyCap, 3);
  const t = new IncidentTracker();
  assert.equal(t.falseAlarm(true), null, '补了那句就不是事故');
  assert.equal(t.mention('服药').incident, null);
  assert.equal(t.mention('服药').count, 2);
  assert.ok(t.mention('服药').incident, '第三遍是事故');
  assert.equal(t.hush().muted, true);
  assert.equal(t.mention('服药').muted, true, '降档后不再提');
});

test('最后一格 fail-closed：五指标一个都不许系统内代填', () => {
  const c = claimPilotMetric(METRICS[0].name);
  assert.equal(c.ok, false);
  assert.equal(c.fillableInSystem, false);
  assert.ok(c.reason.includes('系统内零采集'));
  const d = lastGridDescriptor();
  assert.equal(d.denied, METRICS.length);
  assert.equal(d.fillableInSystem, false);
  assert.ok(d.mustAsk.includes('没收录你的说法'));
  assert.equal(d.watch.length, 4);
  assert.equal(d.stopWhen.length, 3);
  assert.ok(d.lastGrid.includes('scorable:false'));
});

test('门禁与冻结不变：本轮改的是装配层，不是内容/门禁口径', () => {
  const g = releaseDecision();
  assert.equal(g.launchable, true);
  assert.equal(g.satisfiedCount, 10);
  assert.equal(g.blockingCount, 0);
  assert.equal(g.deferredCount, 19);
  assert.equal(INSIGHT_VERDICT.contentFrozenUnchanged, true);
  assert.equal(INSIGHT_VERDICT.assemblyChanged, true);
  const sc = json('scorecard');
  assert.equal(sc.programScore, '64/70');
  assert.equal(sc.helpfulness.scorable, false);
  const lc = json('launch-check');
  assert.equal(lc.launchable, true);
  assert.equal(lc.deferred, 19);
  const f = json('final');
  assert.equal(f.status, 'FROZEN');
});

test('CLI: 装配命令面全量可解析且结论一致', () => {
  const b = json('broadcast');
  assert.equal(b.s0Bypass.driverCalls, 0);
  assert.equal(b.scenarioB.writtenButNotBroadcast, true);
  assert.equal(b.scenarioA.preempted, 1);
  const e = json('os-event');
  assert.equal(e.verdict.includes('完全旁路'), true);
  assert.equal(e.driverTurns, 0);
  const u = json('utterance', '放那个……电视里放过的那段');
  assert.equal(u.diagnosis.kind, 'not-collected');
  assert.equal(u.handoffs.length, 3);
  assert.equal(json('alias').scene.includes('合成场景'), true);
  assert.equal(json('evidence-guard').verdict, true);
  assert.equal(json('incidents-runtime').allCovered, true);
  assert.equal(json('last-grid').denied, 5);
  for (const c of ['audit', 'invariants', 'usefulness', 'scorecard', 'needs',
    'release', 'launch-check', 'final', 'insight', 'role', 'intents', 'channel', 'sandbox-plan']) {
    assert.doesNotThrow(() => json(c), `${c} 应可解析`);
  }
  assert.equal(json('audit').verdict, 'PASS');
  assert.equal(json('invariants').verdict, 'PASS');
});
