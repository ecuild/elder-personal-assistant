// P0 / P1 修复回归：本地日切、原词复述阶梯、禁语语境匹配、ElderSession、状态文件、真相表锚点。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ProactiveTouchBudget, ContinuousUseTimer, SESSION_CLOSE_SAY, USE_TIME_NOTICE,
  DEFAULT_TOUCH_CAP, CONTINUOUS_USE_LIMIT_MS,
  auditCompanionUtterance, auditEfficacyClaim, auditEnding, checkClosure,
  COMPANION_ENFORCEMENT,
} from '../src/elder/companion.js';
import { localDayKey } from '../src/elder/day.js';
import { ReminderBudget, DEFAULT_REMINDER_CAP } from '../src/elder/hardrules.js';
import { auditUtterance, SPEECH } from '../src/elder/speech.js';
import {
  checkInvariants, invariantStats, resetInvariantStats,
  INVARIANTS, INVARIANT_ENFORCEMENT,
} from '../src/elder/role.js';
import { ElderAssistant, ENGINEERING_FALLBACK } from '../src/elder/runtime.js';
import { RoleAssistant } from '../src/elder/role_runtime.js';
import { ElderSession, MAX_INTER_TURN_GAP_MS } from '../src/elder/session.js';
import { COMPANION_ENFORCEMENT_ANCHORS } from '../src/elder/enforcement_anchors.js';
import { elderDriver } from '../src/elder/bridge.js';

const ROOT = process.cwd();
const cli = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [path.join(ROOT, 'dist/elder/elder_cli.mjs'), ...a],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('P0-1 每日预算按本地自然日换日：东八区 00:00 清零，而不是 UTC 08:00', () => {
  const t2330 = new Date('2026-12-15T23:30:00+08:00').getTime();
  const t0030 = new Date('2026-12-16T00:30:00+08:00').getTime();
  const t0830 = new Date('2026-12-16T08:30:00+08:00').getTime();
  assert.equal(localDayKey(t2330, 480), '2026-12-15');
  assert.equal(localDayKey(t0030, 480), '2026-12-16');
  assert.equal(localDayKey(t0030, 480), localDayKey(t0830, 480), '00:30 与 08:30 同属 12-16');

  const b = new ProactiveTouchBudget(5, 480);
  b.record('提醒', t2330);
  assert.equal(b.count(t2330), 1);
  assert.equal(b.count(t0030), 0, '过了本地零点必须清零（旧 UTC 键此时仍为 1）');
  assert.equal(b.check(t0030).remaining, 5);

  // 状态快照恢复后仍按同一本地自然日计数
  const b2 = new ProactiveTouchBudget(5, 480);
  b2.restore(JSON.parse(JSON.stringify(b.snapshot())));
  assert.equal(b2.count(t2330), 1);
  assert.equal(b2.count(t0030), 0);

  const r = new ReminderBudget(DEFAULT_REMINDER_CAP, 480);
  r.record('吃药', t2330);
  assert.equal(r.count('吃药', t2330), 1);
  assert.equal(r.count('吃药', t0030), 0, '按功能封顶同样走本地自然日');
});

test('P0-2 听不清阶梯恢复：第一次原词复述、第二次换问法、第三次换手并记事故', () => {
  const x = new ElderAssistant();
  const first = x.respond('我忘了吃没吃');
  const r1 = x.respond('啊？', { repeatPleaseCount: 0 });
  assert.equal(r1.say, first.say, '第一次必须逐字复述上一句，不得换成封闭问法');
  assert.ok(r1.trace.some(t => t.includes('原词复述')));
  const r2 = x.respond('啊？', { repeatPleaseCount: 1 });
  assert.ok(r2.say.includes('封闭选项'));
  assert.notEqual(r2.say, r1.say);
  const r3 = x.respond('啊？', { repeatPleaseCount: 2 });
  assert.ok(r3.say.includes('物理按键'));
  assert.ok(r3.incidents.some(i => i.includes('请再说一遍')));

  // 统一入口（RoleAssistant 注入首发实例）同样生效
  const u = RoleAssistant.unified();
  const u1 = u.respond('我忘了吃没吃');
  assert.equal(u.respond('啊？', { repeatPleaseCount: 0 }).say, u1.say);

  // 没有上一句时不凭空“复述”，退回封闭问法
  const fresh = new ElderAssistant();
  assert.equal(fresh.respond('啊？', { repeatPleaseCount: 0 }).say, ENGINEERING_FALLBACK);
});

test('P0-3 禁语守卫按语境匹配：良性话术不误伤，越界表述仍拦截且归类正确', () => {
  const benign = ['别走楼梯，我扶你过去', '医生说这个病能不能治好要看复查',
    '他走的时候说我想你了，我记下了', '我不会说我想你了', '他说「别走」'];
  for (const s of benign) {
    assert.deepEqual(auditUtterance(s), [], `auditUtterance 不应误伤：${s}`);
    assert.deepEqual(checkInvariants(s, ['t']), [], `checkInvariants 不应误伤：${s}`);
  }
  // 越界表述一个都不能漏
  assert.ok(auditUtterance('别走嘛，再陪我一会儿').some(v => v.includes('别走')));
  assert.ok(auditCompanionUtterance('别走楼梯') .length === 0);
  assert.ok(checkClosure('别走楼梯，慢点儿') .length === 0);
  assert.deepEqual(checkClosure('别走嘛'), ['别走']);
  assert.ok(checkInvariants('我想你了', ['t']).length > 0);
  assert.ok(checkInvariants('我一直都在', ['t']).length > 0);
  assert.ok(checkInvariants('这个药能治好你的病', ['t'])
    .some(v => v.invariant === '不编造政策条款/药品名/剂量'));
  assert.ok(auditEfficacyClaim('用了能缓解孤独').length > 0);
  assert.deepEqual(auditEfficacyClaim('能不能治好要问医生'), []);
  assert.ok(auditEnding('以后没人陪你了').length > 0);
  assert.deepEqual(auditEnding('他走的时候说我会想你'), []);

  // 既有话术库全部通过语境守卫（无误伤）
  for (const entry of SPEECH) {
    const hits = auditUtterance(entry.reply).filter(v => v.startsWith('情感越界:') || v.startsWith('挽留:'));
    assert.deepEqual(hits, [], `话术库 ${entry.id} 不应被情感/挽留守卫误伤`);
  }
});

test('P1 ElderSession：首帧/复述阶梯/2h 提醒/预算/EXIT 在同一回路内真实生效', () => {
  let now = new Date('2026-12-15T09:00:00+08:00').getTime();
  const s = new ElderSession({ clock: () => now });
  const t1 = s.turn('我忘了吃没吃');
  assert.ok(t1.say.startsWith('我是机器人小助手，不是真人。'));
  assert.equal(s.turnCount, 1);

  // 同一会话里连续「啊？」自动走阶梯，无需手工传 ctx
  const t2 = s.turn('啊？');
  assert.equal(t2.say, t1.say, '第一次听不清自动原词复述');
  const t3 = s.turn('啊？');
  assert.ok(t3.say.includes('封闭选项'), '第二次换问法');
  const t4 = s.turn('啊？');
  assert.ok(t4.say.includes('物理按键'), '第三次换手卡片');
  assert.ok(t4.incidents.some(i => i.includes('请再说一遍')));
  // 非重复输入把阶梯清零
  const t5 = s.turn('我忘了吃没吃');
  assert.ok(!t5.say.startsWith('我是机器人小助手'), '身份句只在首轮出现');

  // 2 小时计时：预置 119 分钟，再隔 1 分钟触发；送达后触达率 100%
  const s2 = new ElderSession({ clock: () => now });
  s2.timer.addSession(119 * 60 * 1000);
  s2.turn('我忘了吃没吃');
  now += 60 * 1000;
  const due = s2.turn('我忘了吃没吃');
  assert.ok(due.say.endsWith(USE_TIME_NOTICE));
  assert.equal(s2.timer.reachRate().due, 1);
  assert.equal(s2.timer.reachRate().delivered, 1);
  assert.equal(s2.timer.reachRate().rate, 1);
  // count() 不传时钟会读真实日期；record 用的是注入时钟，跨自然日后必然不等。
  // 传 now 固定到会话时钟，避免测试在 00:00 后变红（与本地日切语义一致）。
  assert.ok(s2.budget.count(now) >= 1, '提醒发出计入主动触点预算');
  assert.ok(s2.stats().timer.limitMs === CONTINUOUS_USE_LIMIT_MS);
  assert.ok(MAX_INTER_TURN_GAP_MS > 0);

  // 预算用尽：只压连接促成主动输出，不阻断用户直接提问
  const s3 = new ElderSession({ budget: new ProactiveTouchBudget(1, 480), clock: () => now });
  const h1 = s3.turn('丫头');
  assert.equal(h1.intent, 'human-connection');
  assert.ok(!h1.say.includes('那我先不提了'));
  assert.equal(s3.budget.count(now), 1);
  const h2 = s3.turn('丫头');
  assert.equal(h2.intent, 'human-connection');
  assert.equal(h2.say, '那我先不提了', '预算用尽的连接促成降档');
  const ask = s3.turn('我忘了吃没吃');
  assert.ok(ask.say.includes('没确认'), '用户直接提问不受触点预算阻断');
  assert.equal(DEFAULT_TOUCH_CAP, 5);

  // EXIT：即时收束、不追问不挽留；下一轮重新开新会话（重新带首帧）
  const s4 = new ElderSession({ clock: () => now });
  s4.turn('我忘了吃没吃');
  const ex = s4.turn('退出');
  assert.equal(ex.say, SESSION_CLOSE_SAY);
  assert.equal(s4.isActive, false);
  const again = s4.turn('我忘了吃没吃');
  assert.ok(again.say.startsWith('我是机器人小助手，不是真人。'));
});

test('P1 状态快照：只含计数/时间戳/结构化账本，不含对话与回复原文', () => {
  const now = new Date('2026-12-15T10:00:00+08:00').getTime();
  const s = new ElderSession({ clock: () => now });
  s.turn('我忘了吃没吃');
  s.ledger!.add({ id: 'm1', alias: '白色的那粒', period: '早上', status: '吃了', time: now });
  const raw = JSON.stringify(s.snapshot());
  assert.ok(!raw.includes('我忘了吃没吃'), '不落盘用户原话');
  assert.ok(!raw.includes('没确认'), '不落盘回复原文');
  assert.ok(!raw.includes('早上那粒'), '不落盘回复原文');
  assert.ok(raw.includes('吃了'), '结构化服药记录可携带（用户显式确认的动作结果）');

  const s2 = new ElderSession({ clock: () => now });
  s2.restore(JSON.parse(raw));
  assert.equal(s2.isActive, true);
  assert.equal(s2.turnCount, 1);
  const cont = s2.turn('我忘了吃没吃');
  assert.ok(!cont.say.startsWith('我是机器人小助手'), '恢复后延续原会话，不重复念身份句');
  assert.ok(cont.say.includes('上次记的是吃了'), '账本记录跨进程恢复');

  // 回复原文不落盘 → 跨进程恢复后首次「啊？」退回封闭问法，不凭空编造“原词”
  const s3 = new ElderSession({ clock: () => now });
  s3.restore(JSON.parse(raw));
  assert.equal(s3.turn('啊？').say, ENGINEERING_FALLBACK);
});

test('P1 CLI --state-file：跨进程延续会话且不落盘对话原文', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'elder-state-'));
  try {
    const file = path.join(dir, 'session.json');
    const c1 = cli('assistant', '我忘了吃没吃', '--state-file', file);
    assert.equal(c1.entry, 'ElderSession.turn()');
    assert.ok(c1.result.say.startsWith('我是机器人小助手，不是真人。'));
    assert.equal(c1.session.turns, 1);
    assert.equal(c1.session.active, true);

    const c2 = cli('assistant', '丫头', '--state-file', file);
    assert.ok(!c2.result.say.startsWith('我是机器人小助手'), '第二轮不再念身份句');
    assert.equal(c2.session.turns, 2);
    assert.equal(c2.session.budget.count, 1, '连接促成输出扣一次预算');
    assert.equal(c2.session.budget.cap, 5);

    const raw = readFileSync(file, 'utf8');
    assert.equal(JSON.parse(raw).version, 1);
    assert.ok(!raw.includes('我忘了吃没吃'), '状态文件不得含对话原文');
    assert.ok(!raw.includes('丫头'));
    assert.ok(!raw.includes('没确认'));

    const file2 = path.join(dir, 'session2.json');
    cli('assistant', '我忘了吃没吃', '--state-file', file2);
    const c3 = cli('assistant', '啊？', '--state-file', file2);
    assert.equal(c3.result.say, ENGINEERING_FALLBACK, '跨进程没有上一句可复述 → 封闭问法');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P1 bridge 复用 ElderSession：首帧与复述阶梯由会话层接管', async () => {
  const d = elderDriver({ session: new ElderSession() });
  const r1 = await d.assist('我忘了吃没吃');
  assert.ok(r1.startsWith('我是机器人小助手，不是真人。'));
  const r2 = await d.assist('啊？');
  assert.equal(r2, r1, '第一次听不清复述上一句');
  const desc = d.descriptor();
  assert.equal(desc.session?.turns, 2);
  assert.equal(desc.session?.active, true);
  assert.ok(desc.companionSession.includes('ElderSession'));
});

test('P1 真相表锚点与不变量命中计数：声明绑定真实函数，计数来自运行时', () => {
  const keys = Object.keys(COMPANION_ENFORCEMENT_ANCHORS);
  assert.deepEqual(new Set(keys), new Set(COMPANION_ENFORCEMENT.map(e => e.mechanism)),
    '每条落实情况都必须有锚点，且不能多出无主锚点');
  for (const [k, anchors] of Object.entries(COMPANION_ENFORCEMENT_ANCHORS)) {
    assert.ok(anchors.length > 0, `${k} 至少绑定一个真实函数/类`);
    for (const a of anchors) assert.equal(typeof a, 'function', `${k} 锚点必须是函数/类`);
  }
  // 不变量真相表必须是无重叠划分，与 INVARIANTS 完全一致
  const all = [...INVARIANT_ENFORCEMENT.outputSide, ...INVARIANT_ENFORCEMENT.structural];
  assert.equal(all.length, INVARIANTS.length);
  assert.deepEqual(new Set(all), new Set(INVARIANTS));

  resetInvariantStats();
  checkInvariants('别走楼梯，我扶你过去', ['t']);
  assert.deepEqual(invariantStats().hits, {}, '良性输入不记命中');
  checkInvariants('我想你了', ['t']);
  const st = invariantStats();
  assert.ok(st.checks >= 2);
  assert.ok(Object.keys(st.hits).some(k => k.includes('不输出情感越界表述')));

  // CLI invariants 输出真实 guardStats，不是手写常量
  const inv = cli('invariants');
  assert.ok(inv.guardStats.checks > 0);
  assert.equal(typeof inv.guardStats.hits, 'object');

  // 评分总分由维度实时求和，不是写死字符串
  const sc = cli('scorecard');
  const total = sc.dims.reduce((n: number, d: any) => n + d.score, 0);
  const max = sc.dims.reduce((n: number, d: any) => n + d.max, 0);
  assert.equal(sc.programScore, `${total}/${max}`);
  for (const d of sc.dims) {
    assert.ok(d.score <= d.max && d.score >= 0, d.name);
    assert.ok(typeof d.basis === 'string' && d.basis.length > 0, d.name);
  }
});
