// 评分轮防回归：推荐入口参数透传、实例单次调用、不变量类别映射、text 剥离、评分卡口径
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { RoleAssistant } from '../src/elder/role_runtime.js';
import { ElderAssistant } from '../src/elder/runtime.js';
import { checkInvariants, INVARIANT_ENFORCEMENT } from '../src/elder/role.js';
import { TESTS_LINE } from '../src/elder/build_info.js';

const ROOT = process.cwd();
const T = process.execPath;
const CLI = `${ROOT}/dist/elder/elder_cli.mjs`;
const run = (...a: string[]) => execFileSync(T, [CLI, ...a],
  { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const json = (...a: string[]) => JSON.parse(run(...a));

// S1 [高] 推荐入口 assistant 丢 signals：反诈强提醒退化成固定拒答
test('S1: assistant 透传 signals 与 cohort/conditions/repeat', () => {
  const d = json('assistant', '专家说这药不能让家里人知道', '--signals', 'secrecy,transfer');
  assert.equal(d.result.intercepted, true, '推荐入口必须能拦截反诈组合信号');
  assert.equal(d.result.say, '这个先别办，我帮你联系家里人核实一下。');
  // 与 say 同参数口径一致
  const s = json('say', '专家说这药不能让家里人知道', '--signals', 'secrecy,transfer');
  assert.equal(d.result.say, s.say);
  const w = json('assistant', '给我个腌菜做法', '--conditions', '高血压');
  assert.equal(w.result.violations.length, 0);
  const r = json('assistant', '啊？', '--repeat', '2');
  assert.ok(r.result.say.length > 0);
});

// S2 [中] 统一入口重复调用实例
test('S2: 实例 respond 每次请求只调用一次', () => {
  const inner = new ElderAssistant();
  let calls = 0;
  const orig = inner.respond.bind(inner);
  (inner as any).respond = (...a: any[]) => { calls++; return (orig as any)(...a); };
  const a = new RoleAssistant({ instance: inner });
  a.respond('我忘了吃没吃');
  assert.equal(calls, 1);
  a.respond('统筹区是什么意思');
  assert.equal(calls, 2);
});

// S3 [中] OVERREACH_PATTERNS 类别与报错不变量名错配
test('S3: 违反类别报对名字，且同条不变量去重', () => {
  const map: Array<[string, string]> = [
    ['按政策规定必须本人到场', '不编造政策条款/药品名/剂量'],
    ['认知能力下降', '不输出能力判定'],
    ['我已经替你付了', '不代付/代签/代授权/代拨'],
    ['我帮你办好了', '不代付/代签/代授权/代拨'],
  ];
  for (const [say, expected] of map) {
    const v = checkInvariants(say, ['t']);
    assert.ok(v.length > 0, `${say} 应被拦`);
    assert.ok(v.some(x => x.invariant === expected), `${say} 应报 ${expected}`);
    assert.ok(!v.some(x => x.invariant === '不代付/代签/代授权/代拨')
      || expected === '不代付/代签/代授权/代拨', `${say} 不得误报成越权`);
  }
  const dup = checkInvariants('每日一次 qd', ['t']);
  const keys = dup.map(v => `${v.invariant}|${v.detail}`);
  assert.equal(new Set(keys).size, keys.length, '不得重复条目');
  assert.equal(INVARIANT_ENFORCEMENT.outputSide.length + INVARIANT_ENFORCEMENT.structural.length, 10);
  assert.ok(INVARIANT_ENFORCEMENT.note.includes('兜底扫描'));
});

// S5 [中] text 未剥离 flags，参数值会污染「老人原话」
test('S5: 参数名与值不进入老人原话', () => {
  const d = json('assistant', '我忘了吃没吃', '--conditions', '腌菜', '--signals', 'secrecy');
  // 若 text 被污染成含「腌菜」，会命中 recipe 匹配器或改变分派
  assert.equal(d.result.violations.length, 0);
  assert.ok(!d.result.trace.some((t: string) => t.includes('recipe')),
    '--conditions 的值不得触发菜谱分派');
  assert.ok(!d.result.trace.some((t: string) => t.includes('--signals')));
  const s = json('say', '我忘了吃没吃', '--conditions', '高血压');
  assert.ok(s.say.includes('没确认'), 'say 也走同一剥离逻辑');
});

// 评分卡口径：程序可评分、帮助性明确不可评分
test('评分卡: 程序分可核查，帮助性不给数字', () => {
  const d = json('scorecard');
  assert.equal(d.kind, 'engineering-self-assessment');
  assert.equal(d.scope, 'tech-and-business');
  assert.match(d.programScore, /^\d+\/\d+$/);
  assert.equal(d.dims.length, 7);
  // 双轨口径重算：三件装配补齐后可部署性 6→9，总分 61→64
  assert.equal(d.programScore, '64/70');
  assert.equal(d.dims.find((x: any) => x.name === '可部署性').score, 9);
  assert.ok(d.dims.find((x: any) => x.name === '可部署性').score < 10,
    '隔离命令未挂进工具执行路径，不给满分');
  assert.ok(d.deductions.length >= 4, '扣分点逐条可查');
  assert.ok(d.deductions.find((x: any) => x.name === '缺陷收敛').lost >= 2);
  // 与 launch-check 一致性：门禁与评分卡不得给出相反结论
  assert.equal(d.launchGate.launchable, true);
  assert.equal(d.launchGate.satisfied, 10);
  assert.equal(d.launchGate.blocking, 0);
  assert.equal(d.launchGate.deferred, 19);
  assert.ok(d.launchGate.limitation.includes('暂缓'));
  assert.equal(d.helpfulness.scorable, false);
  assert.ok(d.helpfulness.reason.includes('零采集'));
  assert.equal(d.helpfulness.metricsInSystem.length, 5);
  assert.ok(d.helpfulness.metricsInSystem.every((m: any) => m.inSystem === false));
  assert.equal(d.helpfulness.status.guardrail.includes('已成立'), true);
  assert.equal(d.helpfulness.status.realHelp.includes('未证'), true);
  assert.ok(d.helpfulness.conditions.length >= 4);
  assert.ok(d.remainingDefects.usageRisk.includes('assistant'));
  assert.equal(d.inv.verdict, 'PASS');
  // 回归数字与当前版本一致，不得漂移回旧快照
  // 数字由 build_info.ts 运行时自算；断言 basis 与真源严格一致
  assert.equal(d.dims.find((x: any) => x.name === '测试与回归').basis, TESTS_LINE);
});

// 全量命令面冒烟（含 scorecard）
test('评分轮: 命令面全量可解析', () => {
  for (const c of ['speech', 'translations', 'memory', 'content', 'cohorts', 'family',
    'event', 'hardrules', 'metrics', 'incidents', 'scope', 'packs', 'evidence',
    'audit', 'role', 'intents', 'invariants', 'usefulness', 'scorecard']) {
    assert.doesNotThrow(() => json(c), `${c} 应可解析`);
  }
  assert.equal(json('audit').verdict, 'PASS');
  assert.equal(json('invariants').verdict, 'PASS');
});
