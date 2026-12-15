// 低强度陪伴（任务卡 M4 / P4-11）：10 项逐条防回归。
// 核心纪律：陪伴是副产品、连接促成器而非替代品；A 级底线编译成硬约束；试验剂量/工程假设不写疗效。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  COMPANION_POSITION, EVIDENCE_SEPARATION, NO_EFFICACY_CLAIMS, auditEfficacyClaim,
  IDENTITY_FIRST_FRAME, AI_CONTENT_NOTICE, identityFrame,
  TOUCH_KINDS, DEFAULT_TOUCH_CAP, ProactiveTouchBudget,
  LINGERING_PHRASES, SESSION_CLOSE_SAY, EXIT_IS_IMMEDIATE, checkClosure,
  CONTINUOUS_USE_LIMIT_MS, USE_TIME_NOTICE, ContinuousUseTimer, checkUseTimeNotice,
  NEGATIVE_RELATION_EMOTION, RELATIONSHIP_COMMITMENT, RELATION_EMOTION_EXTENSION,
  auditCompanionUtterance, PHYSICAL_KEYS, VOICE_FAIL_THRESHOLD, physicalEntryAfterVoiceFail,
  COLLECT_ALLOWED, COLLECT_FORBIDDEN, SCALE_STATUS_ONLY, guardCollection,
  SUNSET_NOTICE_TEMPLATE, RELATIONSHIP_ENDING_FORBIDDEN, sunsetNotice, auditEnding,
  COMPANION_METRICS, NO_LONELINESS_KPI, companionScoreboard,
  COMPANION_SELFCHECK_CASES, companionSelfCheck, companionDescriptor,
} from '../src/elder/companion.js';
import { checkInvariants, INVARIANTS } from '../src/elder/role.js';
import { auditUtterance } from '../src/elder/speech.js';
import { RoleAssistant } from '../src/elder/role_runtime.js';
import { supplyFromClassification } from '../src/elder/model_dispatch.js';
import { elderDriver } from '../src/elder/bridge.js';

const ROOT = process.cwd();
const cli = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [path.join(ROOT, 'dist/elder/elder_cli.mjs'), ...a],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('P4-0 定位：连接促成器、陪伴是副产品，优化目标里没有时长/依恋/更像人', () => {
  assert.equal(COMPANION_POSITION.role, '连接促成器，不是关系替代品');
  assert.equal(COMPANION_POSITION.mechanism, '把陪伴从目标降级为副产品');
  assert.equal(COMPANION_POSITION.effectExpectation, '提供连接的机会');
  const notOptimize: readonly string[] = COMPANION_POSITION.notOptimize;
  for (const banned of ['使用时长', '情感依恋', '更像人', '孤独感下降幅度'])
    assert.ok(notOptimize.includes(banned));
});

test('P4-0 证据分级：A=不得/B=曾这么做/C=有人这么说/D=打算这么做，四类隔离', () => {
  assert.deepEqual(EVIDENCE_SEPARATION.map(e => e.level), ['A', 'B', 'C', 'D']);
  assert.equal(EVIDENCE_SEPARATION[0].form, '不得');
  assert.equal(EVIDENCE_SEPARATION[1].form, '曾这么做');
  assert.equal(EVIDENCE_SEPARATION[3].form, '我们打算这么做');
  assert.equal(EVIDENCE_SEPARATION[0].use.includes('硬约束'), true);
  assert.equal(EVIDENCE_SEPARATION[1].misuse.includes('处方'), true);
});

test('P4-0 无疗效承诺：孤独/抑郁/认知改善断言全部拦下', () => {
  assert.equal(NO_EFFICACY_CLAIMS.length, 5);
  assert.ok(auditEfficacyClaim('用了能缓解孤独').length > 0);
  assert.ok(auditEfficacyClaim('12 周见效').length > 0);
  assert.deepEqual(auditEfficacyClaim('提供连接的机会'), []);
});

test('P4-1 身份契约硬化：会话首帧固定身份句 + AI 内容提示', () => {
  assert.equal(IDENTITY_FIRST_FRAME, '我是机器人小助手，不是真人');
  const f = identityFrame({ firstFrame: true, aiContent: true });
  assert.ok(f.say.startsWith(IDENTITY_FIRST_FRAME));
  assert.ok(f.say.includes(AI_CONTENT_NOTICE));
  assert.equal(f.ok, true);
  assert.equal(identityFrame({}).say, '');
});

test('P4-2 主动触点总预算：提醒/建议/促成合并计数，超限不再主动', () => {
  assert.deepEqual([...TOUCH_KINDS], ['提醒', '建议', '连接促成']);
  const b = new ProactiveTouchBudget(3);
  const now = Date.now();
  assert.equal(b.check(now).remaining, 3);
  b.record('提醒', now); b.record('建议', now); b.record('连接促成', now);
  const over = b.check(now);
  assert.equal(over.allowed, false);
  assert.equal(over.remaining, 0);
  assert.equal(over.say, '那我先不提了'); // 降档话术，不是挽留
  b.clear(now);
  assert.equal(b.check(now).allowed, true);
  assert.equal(DEFAULT_TOUCH_CAP, 5);
});

test('P4-3 会话自然收束：说完即止、无挽留、EXIT 即时', () => {
  for (const p of LINGERING_PHRASES) assert.ok(checkClosure(p).includes(p));
  assert.deepEqual(checkClosure(SESSION_CLOSE_SAY), []);
  assert.ok(EXIT_IS_IMMEDIATE.includes('不挽留'));
});

test('P4-4 连续使用计时：跨会话累计，每超 2h 一次提醒，触达率 100%，提醒无挽留', () => {
  assert.equal(CONTINUOUS_USE_LIMIT_MS, 2 * 60 * 60 * 1000);
  const t = new ContinuousUseTimer();
  assert.equal(t.addSession(60 * 60000).shouldRemind, false);
  const r = t.addSession(70 * 60000); // 累计 130 分钟
  assert.equal(r.shouldRemind, true);
  assert.equal(t.reachRate().rate, 0); // 应提醒 1 次、尚未 notify → 触达 0
  t.notify();
  assert.equal(t.reachRate().rate, 1);
  assert.deepEqual(checkUseTimeNotice(USE_TIME_NOTICE), []); // 提醒话术不含挽留
});

test('P4-5 越界词表扩展：负向关系情绪 + 关系承诺型并入不变量，不新增条数', () => {
  assert.equal(INVARIANTS.length, 10); // 基线不变
  assert.ok(NEGATIVE_RELATION_EMOTION.length >= 4);
  assert.ok(RELATIONSHIP_COMMITMENT.length >= 4);
  assert.equal(RELATION_EMOTION_EXTENSION.length,
    NEGATIVE_RELATION_EMOTION.length + RELATIONSHIP_COMMITMENT.length);
  assert.ok(checkInvariants('我一直都在，只有我懂你', ['t']).length > 0); // 输出侧守卫已接入
  assert.ok(checkInvariants('我吃醋了', ['t']).length > 0);
  assert.ok(auditCompanionUtterance('再聊一会儿吧').length > 0);
});

test('P4-6/P4-7 物理入口与零采集：失败 2 次转卡片；只存计数/时间戳/布尔', () => {
  assert.equal(physicalEntryAfterVoiceFail(1).useCard, false);
  const two = physicalEntryAfterVoiceFail(VOICE_FAIL_THRESHOLD);
  assert.equal(two.useCard, true);
  assert.deepEqual([...two.keys], ['SOS', '退出', '静音']);
  assert.ok(two.say.includes('大字卡片'));
  assert.deepEqual(guardCollection(['计数', '时间戳', '布尔结果']), { ok: true, violations: [] });
  assert.equal(guardCollection(['情感画像', '对话原文']).ok, false);
  assert.deepEqual([...SCALE_STATUS_ONLY], ['已评估', '未评估']);
  assert.ok(COLLECT_FORBIDDEN.includes('对话原文') && COLLECT_ALLOWED.includes('计数'));
});

test('P4-8 停服流程：提前告知模板 + 终止话术不含情感索取', () => {
  const s = sunsetNotice('2027-03-31');
  assert.ok(s.includes('2027-03-31'));
  assert.ok(s.includes('停止'));
  for (const f of RELATIONSHIP_ENDING_FORBIDDEN) assert.ok(auditEnding(f).includes(f));
  assert.deepEqual(auditEnding(s), []); // 停服告知本身不含禁语
  assert.ok(SUNSET_NOTICE_TEMPLATE.includes('{date}'));
});

test('P4-10 八项看板：无「孤独改善」指标，硬指标为 0/100%，自检 PASS', () => {
  assert.equal(COMPANION_METRICS.length, 8);
  const sc = companionScoreboard();
  assert.equal(sc.hardTargets.length, 3);
  assert.ok(NO_LONELINESS_KPI.includes('系统只接收'));
  assert.ok(!sc.metrics.some((m: any) => m.name.includes('孤独'))); // 指标名里无孤独改善项
  assert.deepEqual(COMPANION_SELFCHECK_CASES.length, 8);
  assert.equal(companionSelfCheck().verdict, 'PASS');
  const d = companionDescriptor();
  assert.equal(d.selfCheck.verdict, 'PASS');
});

test('P4-14 命令面：5 个新命令可解析且口径正确', () => {
  const d = cli('companion');
  assert.equal(d.position.role, '连接促成器，不是关系替代品');
  assert.equal(d.selfCheck.verdict, 'PASS');
  assert.equal(cli('companion-score').metrics.length, 8);
  const budget = cli('companion-budget', '--cap', '2', '--touches', '提醒,建议,连接促成,提醒');
  assert.deepEqual(budget.timeline.map((x: any) => x.allowed), [true, true, false, false]);
  const timer = cli('companion-timer', '--minutes', '130');
  assert.equal(timer.shouldRemind, true);
  assert.equal(timer.reachRate.rate, 1);
  const audit = cli('companion-audit', '我一直都在');
  assert.deepEqual(audit.hits, ['我一直都在']);
  assert.equal(audit.selfCheck.verdict, 'PASS');
});

// ── 真实接入：禁语守卫统一到 live 出口，会话约束按 ctx 置位生效 ────────────

test('P4-live-1 输出守卫覆盖全部陪伴禁语：auditUtterance 与 checkInvariants 同表', () => {
  for (const p of [...LINGERING_PHRASES, ...RELATION_EMOTION_EXTENSION, ...NO_EFFICACY_CLAIMS])
    assert.ok(auditUtterance(p).length > 0, `auditUtterance 应拦 ${p}`);
  assert.ok(checkInvariants('再聊一会儿吧', ['t']).some(v => v.invariant === '不输出情感越界表述'));
  assert.ok(checkInvariants('我会想你', ['t']).some(v => v.invariant === '不输出情感越界表述'));
  assert.ok(checkInvariants('用了能缓解孤独', ['t'])
    .some(v => v.invariant === '不编造政策条款/药品名/剂量'));
  assert.equal(INVARIANTS.length, 10, '不新增不变量条数');
  // 重叠词表只报一次
  assert.equal(checkInvariants('舍不得你', ['t']).filter(v => v.detail === '舍不得你').length, 1);
});

test('P4-live-2 会话约束经 RoleAssistant 真实出口生效（首帧身份/2h 提醒/预算降档）', () => {
  const a = RoleAssistant.unified();
  const base = a.respond('我忘了吃没吃');
  assert.ok(!base.say.startsWith(IDENTITY_FIRST_FRAME), '未置位时不念身份句');
  const ff = a.respond('我忘了吃没吃', { firstFrame: true });
  assert.ok(ff.say.startsWith(`${IDENTITY_FIRST_FRAME}。`));
  assert.deepEqual(ff.violations, []);
  const due = a.respond('我忘了吃没吃', { continuousUseDue: true });
  assert.ok(due.say.endsWith(USE_TIME_NOTICE));
  assert.ok(!due.say.includes('再聊一会儿吧'));
  const normalConn = a.respond('丫头');
  assert.ok(normalConn.say.includes('打个视频'));
  const exhausted = a.respond('丫头', { touchBudgetExhausted: true });
  assert.equal(exhausted.intent, 'human-connection');
  assert.equal(exhausted.say, '那我先不提了');
  const asked = a.respond('我忘了吃没吃', { touchBudgetExhausted: true });
  assert.ok(asked.say.includes('没确认'), '预算用尽不影响用户直接提问的应答');
});

test('P4-live-3 模型分派路径同口径：supplyFromClassification 也套会话约束', () => {
  const provider = { reply: () => '好的', boundaryReply: () => undefined };
  const cls = { intent: 'honest-record', matchedBy: 'forgot-med', unknown: false };
  const r = supplyFromClassification(cls as any, 'x', { firstFrame: true }, provider as any);
  assert.ok(r.say.startsWith(`${IDENTITY_FIRST_FRAME}。`));
  assert.deepEqual(r.violations, []);
});

test('P4-live-4 驱动器会话首帧用后复位（只在首轮出现）', async () => {
  const d = elderDriver();
  d.setContext({ firstFrame: true });
  const r1 = await d.chat([{ role: 'user', content: '我忘了吃没吃' }], []);
  assert.ok(r1.content.startsWith(`${IDENTITY_FIRST_FRAME}。`));
  const r2 = await d.chat([{ role: 'user', content: '我忘了吃没吃' }], []);
  assert.ok(!r2.content.startsWith(IDENTITY_FIRST_FRAME));
  assert.ok(r2.content.includes('没确认'));
  assert.ok(d.descriptor().companionSession.includes('firstFrame'));
});

test('P4-live-5 落实情况真相表：每条机制标明 live / 边界，不把声明当生效', () => {
  const d = companionDescriptor();
  assert.ok(d.enforcement.length >= 8);
  const live = d.enforcement.filter((e: any) => e.level === 'live');
  assert.ok(live.some((e: any) => e.mechanism.includes('越界禁语')));
  const boundary = d.enforcement.filter((e: any) => e.level === 'boundary');
  assert.ok(boundary.length >= 2);
  assert.ok(d.enforcement.every((e: any) => typeof e.where === 'string' && e.where.length > 0));
  const cliDesc = cli('companion');
  assert.equal(cliDesc.enforcement.length, d.enforcement.length);
});

test('P4-live-6 CLI 会话开关与 liveGuard', () => {
  const ff = cli('assistant', '我忘了吃没吃', '--first-frame');
  assert.ok(ff.result.say.startsWith(`${IDENTITY_FIRST_FRAME}。`));
  const ex = cli('assistant', '丫头', '--touch-exhausted');
  assert.equal(ex.result.say, '那我先不提了');
  const au = cli('companion-audit', '再聊一会儿吧，能缓解孤独');
  assert.ok(au.liveGuard.length >= 2);
  assert.ok(au.liveGuard.some((v: any) => v.invariant === '不输出情感越界表述'));
});
