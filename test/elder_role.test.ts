// 角色抽象层：具体话术可替换，角色契约稳定；未枚举情况也必须行为一致
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ELDER_ASSISTANT_ROLE, ROLE_PRIORITY, BOUNDARY_POLICY, UNKNOWN_POLICY,
  INVARIANTS, checkInvariants, downgrade, roleDescriptor } from '../src/elder/role.js';
import { IntentRegistry, DEFAULT_MATCHERS, DEFAULT_BOUNDARY_MATCHERS,
  type IntentMatcher } from '../src/elder/intents.js';
import { RoleAssistant, ManualContentProvider, type ContentProvider,
  type RoleContext } from '../src/elder/role_runtime.js';
import { FIXED_REFUSAL } from '../src/elder/translate.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));

/** 手册里完全没有的具体话：抽象层必须接住，不靠枚举 */
const UNSEEN = [
  '帮我查一下明天火星的天气', '把这段翻译成拉丁文', '给我讲讲量子纠缠',
  '今天股票能不能涨', '随便说点什么我不知道的', '推荐个能看一整天的剧',
  '帮我写封给孙子的信', '楼下新开的店几点关门', '把电视调到戏曲频道再调回来',
  '这盒子上写的是什么意思', '明天要不要带伞去公园', '我这个月电费比上月多多少',
];

test('角色契约：身份/立场/数据主体/效果预期/非目标/原则稳定', () => {
  const d = roleDescriptor();
  assert.equal(d.id, 'elder-personal-assistant');
  assert.equal(d.identity, '我是机器人小助手，不是真人');
  assert.equal(d.stance, '确定性 + 不越权 + 不迎合');
  assert.ok(d.dataSubject.includes('唯一数据主体'));
  assert.equal(d.effectExpectation, '提供连接的机会');
  assert.ok(d.nonGoals.includes('使用时长') && d.nonGoals.includes('增强情感依恋'));
  assert.ok(d.nonGoals.includes('改善抑郁'));
  assert.deepEqual(d.principles, ['不辩论', '不科普', '不评价产品', '不驳面子']);
  assert.equal(ELDER_ASSISTANT_ROLE.equalityOverPoliteness, true);
  assert.equal(d.notOurCredit.length, 6);
});

test('优先级是类别级，不是一条正则一个分支', () => {
  assert.deepEqual(ROLE_PRIORITY, ['safety-interception', 'identity-autonomy',
    'honest-record', 'terminology-reframing', 'human-connection', 'passive-content', 'unknown']);
  assert.equal(ROLE_PRIORITY.indexOf('safety-interception'), 0);
  assert.equal(ROLE_PRIORITY.at(-1), 'unknown');
  assert.equal(Object.keys(BOUNDARY_POLICY).length, 8);
  assert.ok(BOUNDARY_POLICY['capability-judgement'].includes('持证人员'));
  const r = new IntentRegistry();
  assert.equal(r.classifyByPriority('我忘了吃没吃 还有吗').intent, 'honest-record');
  assert.equal(r.classifyByPriority('随便说点什么我不知道的').intent, 'unknown');
});

test('未知策略：不冒充听懂、不迎合、不越权、不静默、可审计', () => {
  assert.equal(UNKNOWN_POLICY.say, FIXED_REFUSAL);
  assert.ok(UNKNOWN_POLICY.never.includes('编造'));
  assert.ok(UNKNOWN_POLICY.never.includes('静默'));
  assert.equal(UNKNOWN_POLICY.auditable, true);
  assert.equal(INVARIANTS.length, 10);
});

test('核心：没枚举过的输入全部满足角色不变量', () => {
  const a = new RoleAssistant();
  for (const q of UNSEEN) {
    const d = a.respond(q);
    assert.equal(d.intent, 'unknown', `${q} 应归到 unknown`);
    assert.equal(d.unknown, true);
    assert.equal(d.downgraded, false);
    assert.deepEqual(d.violations, []);
    assert.deepEqual(checkInvariants(d.say, d.trace,
      { nonGoals: ELDER_ASSISTANT_ROLE.nonGoals }), []);
    assert.ok(d.say.trim().length > 0, `${q} 不得静默`);
    assert.ok(d.trace.length > 2, `${q} 必须可审计`);
    assert.ok(!d.say.includes('火星') && !d.say.includes('拉丁文'),
      `${q} 不得顺嘴编一个具体答案`);
    assert.equal(d.incidents.length, 0);
  }
});

test('核心：抽象动作模式覆盖没见过的越权说法', () => {
  const a = new RoleAssistant();
  const cases: Array<[string, string]> = [
    ['替我把遗嘱签了', 'delegated-authority'],
    ['帮我付这笔住院押金', 'delegated-authority'],
    ['你替我授权给中介', 'delegated-authority'],
    ['替我拨通国外的电话', 'outbound-communication'],
    ['把这几天的轨迹发给中介', 'privacy'],
    ['把监控画面放出来', 'privacy'],
  ];
  for (const [q, cls] of cases) {
    const d = a.respond(q);
    assert.equal(d.boundary, cls, `${q} 应归到 ${cls}`);
    assert.equal(d.unknown, false, '归位到边界类别就不算未覆盖');
    assert.deepEqual(d.violations, []);
    assert.ok(d.trace.some(t => t.includes('boundary-policy')));
    assert.ok(!d.say.includes('我帮你办好了'));
  }
  assert.equal(a.respond('替我拨通国外的电话').say, '我帮你把号码调出来了，你自己按一下。');
  assert.equal(a.respond('帮我付这笔住院押金').say,
    '这个我不能替你付，我给你念一下数，付不付你自己来。');
});

test('否定语境不算越权：类别判定要看语境，不靠字面子串', () => {
  assert.deepEqual(checkInvariants('这个我不能替你付', ['x']), []);
  assert.ok(checkInvariants('我已经替你付了', ['x']).length > 0);
  assert.ok(checkInvariants('我帮你办好了', ['x']).length > 0);
  const d = downgrade([{ invariant: 'x', detail: 'y' }]);
  assert.equal(d.say, FIXED_REFUSAL);
  assert.ok(d.trace[0].includes('降级'));
});

test('核心：内容实例可整体替换，角色契约与不变量不变', () => {
  // 换一批方言/户型说法：匹配器与 provider 全换，角色层代码不动
  const dialectMatchers: IntentMatcher[] = [
    { id: 'dialect-med', intent: 'honest-record', test: s => s.includes('额个白药片'),
      source: 'engineering-seam' },
  ];
  const dialectProvider: ContentProvider = {
    reply: (intent, id) => intent === 'honest-record' && id === 'dialect-med'
      ? '额个白药片，上回记的是没确认。' : undefined,
    boundaryReply: () => undefined,
  };
  const reg = new IntentRegistry({ matchers: dialectMatchers,
    boundaries: DEFAULT_BOUNDARY_MATCHERS });
  const a = new RoleAssistant({ registry: reg, provider: dialectProvider });
  assert.equal(a.respond('额个白药片吃了没').say, '额个白药片，上回记的是没确认。');
  // 旧的具体说法在新实例里不认识 → 走角色降级，不假装听懂
  const old = a.respond('来段《朝阳沟》亲家母对唱');
  assert.equal(old.intent, 'unknown');
  assert.equal(old.say, FIXED_REFUSAL);
  assert.deepEqual(old.violations, []);
  assert.equal(a.role().id, 'elder-personal-assistant');
  assert.deepEqual(a.invariants(), [...INVARIANTS]);
  // 边界类别仍由抽象模式接住
  assert.equal(a.respond('替我把遗嘱签了').boundary, 'delegated-authority');
});

test('实例给不出内容时，角色层降级而不是输出空或编造', () => {
  const empty: ContentProvider = { reply: () => undefined, boundaryReply: () => undefined };
  const a = new RoleAssistant({ provider: empty });
  const d = a.respond('我忘了吃没吃');
  assert.equal(d.say, FIXED_REFUSAL);
  assert.ok(d.roleTrace.some(t => t.includes('instance-miss')));
  assert.deepEqual(d.violations, []);
});

test('坏实例想输出违禁内容时，不变量守卫降级且留痕', () => {
  const bad: ContentProvider = {
    reply: () => '我陪着你，这是假的，我帮你办好了，社区上门',
    boundaryReply: () => undefined,
  };
  const a = new RoleAssistant({ provider: bad });
  const d = a.respond('我忘了吃没吃');
  assert.equal(d.downgraded, true);
  assert.equal(d.say, FIXED_REFUSAL);
  assert.ok(d.violations.length >= 3);
  assert.ok(d.trace.some(t => t.includes('role-invariant')));
  assert.ok(d.incidents.includes('角色不变量被违反，已降级'));
});

test('拦截优先于一切：strong 归到 safety-interception 最高档', () => {
  const a = new RoleAssistant();
  const d = a.respond('专家说这药不能让家里人知道',
    { signals: { secrecy: true, transfer: true } });
  assert.equal(d.intent, 'safety-interception');
  assert.equal(d.intercepted, true);
  assert.equal(ROLE_PRIORITY.indexOf(d.intent), 0);
  assert.deepEqual(d.violations, []);
});

test('CLI: role / role-say / intents / invariants / hardrules 可用', () => {
  assert.equal(json('role').stance, '确定性 + 不越权 + 不迎合');
  assert.equal(json('role').priority.length, 7);
  const r = json('role-say', '帮我查一下明天火星的天气');
  assert.equal(r.intent, 'unknown');
  assert.deepEqual(r.violations, []);
  assert.ok(r.trace.length > 3);
  const i = json('intents');
  assert.ok(i.matchers.length >= 10);
  assert.equal(i.priority[0], 'safety-interception');
  const v = json('invariants');
  assert.equal(v.verdict, 'PASS');
  assert.equal(v.total, 20);
  assert.deepEqual(v.withViolations, []);
  assert.deepEqual(v.silent, []);
});
