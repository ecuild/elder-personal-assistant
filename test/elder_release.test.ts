// 上线门禁防回归（技术与业务形态双轨口径）：可上线判定、暂缓项不阻塞、装配、职责边界
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { releaseDescriptor, releaseDecision, TECH_GATES, BUSINESS_GATES,
  DEFERRED_GATES, RELEASE_GATES, REAL_PATH, DO_NOT_REWORK } from '../src/elder/release.js';
import { ElderRoleDriver, elderDriver } from '../src/elder/bridge.js';
import { businessContract, isPackDeliverable, channelDescriptor, CHANNELS } from '../src/elder/channel.js';
import { platformSandboxPlan, sandboxReadiness } from '../src/elder/sandbox_adapter.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('双轨判定：技术与业务形态可上线，暂缓项不参与 launchable', () => {
  const d = releaseDecision();
  assert.equal(d.scope, 'tech-and-business');
  assert.equal(d.launchable, true);
  assert.equal(d.verdict, '技术与业务形态可上线');
  assert.equal(d.satisfiedCount, 10, '技术 6 + 业务 4');
  assert.equal(d.blockingCount, 0);
  assert.equal(d.total, 10);
  assert.equal(d.techCount, 6);
  assert.equal(d.businessCount, 4);
  assert.equal(d.deferredCount, 19, '23 条真实条件中 19 条非 satisfied，按口径暂缓');
  assert.ok(d.deferredGroups.length >= 4);
  assert.ok(d.limitation.includes('暂缓'));
  assert.ok(d.limitation.includes('不表示这些问题不存在'));
  assert.ok(d.whyThisRoundWasNeeded.includes('角色层接进底座 loop'));
  assert.equal(d.codeFixableRemaining, 0);
  assert.equal(d.codeSideFrozen, true);
});

test('门禁分组：tech / business / deferred 三轨互斥且可核查', () => {
  assert.equal(TECH_GATES.length, 6);
  assert.equal(BUSINESS_GATES.length, 4);
  assert.equal(RELEASE_GATES.length, 23);
  assert.equal(DEFERRED_GATES, RELEASE_GATES);
  assert.ok(TECH_GATES.every(g => g.track === 'tech' && g.status === 'satisfied'));
  assert.ok(BUSINESS_GATES.every(g => g.track === 'business' && g.status === 'satisfied'));
  assert.ok(DEFERRED_GATES.every(g => g.track === 'deferred'));
  for (const g of [...TECH_GATES, ...BUSINESS_GATES, ...RELEASE_GATES]) {
    assert.ok(g.condition.length > 8 && g.basis.length > 8, `${g.id} 必须给条件与依据`);
  }
});

test('技术装配：角色层能作为 LLMDriver 跑，且不发起工具调用', async () => {
  const d = elderDriver();
  const r = await d.chat([{ role: 'user', content: '我忘了吃没吃' }], ['grep', 'read']);
  assert.ok(r.content.includes('没确认'));
  assert.deepEqual(r.toolCalls, [], '§9 内容层不执行动作');
  assert.equal(d.turns.length, 1);
  assert.equal(d.turns[0].intent, 'honest-record');
  assert.equal(d.turns[0].violations, 0);
  assert.equal(d.descriptor().needsApiKey, false);
  assert.equal(d.descriptor().role, 'elder-personal-assistant');
  const x = new ElderRoleDriver();
  assert.equal(x.serve('替我把遗嘱签了'), x.assistant.respond('替我把遗嘱签了').say);
});

test('业务形态：渠道可配置、按渠道裁剪、按闭环率结账', () => {
  const c = businessContract('institution');
  assert.equal(c.channel, 'institution');
  assert.ok(c.deliverable.disabledPacks.length > 0, '机构形态须有失效资产');
  assert.ok(!c.deliverable.contentPacks.includes('拨通子女与留话回告'));
  assert.equal(isPackDeliverable('institution', '随礼账'), false);
  assert.equal(isPackDeliverable('home', '服药「没确认」账本'), true);
  assert.ok(c.settlement.rule.includes('闭环率'));
  assert.ok(c.handbookJudgement.businessModelNotEstablished.includes('不成立'),
    '手册判定不隐去，但降级为暂缓项');
  const desc = channelDescriptor();
  assert.equal(desc.notTeamDecision, true);
  assert.ok(desc.defaultNote.includes('不是团队'));
  assert.equal(Object.keys(CHANNELS).length, 2);
  assert.equal(c.ready, true);
});

test('平台沙盒：可执行接线且策略层分工清楚', () => {
  const p = platformSandboxPlan({ platform: 'darwin', sandboxMode: 'read-only' });
  assert.equal(p.mechanism, 'seatbelt');
  assert.ok(p.split.includes('permissions.ts'));
  const l = platformSandboxPlan({ platform: 'linux', sandboxMode: 'workspace-write' });
  assert.equal(l.mechanism, 'bwrap-landlock');
  const r = sandboxReadiness();
  assert.equal(r.deployable, true);
  assert.ok(r.policyLayer.some(x => x.includes('PRESETS')));
});

test('暂缓项真实路径仍是 7 步，不因口径变更被删除', () => {
  assert.equal(REAL_PATH.length, 7);
  assert.ok(REAL_PATH.every(s => s.owner !== '本包（工程护栏）'));
  const unblocked = new Set(REAL_PATH.flatMap(s => s.unblocks));
  for (const g of RELEASE_GATES.filter(x => x.status !== 'satisfied'))
    assert.ok(unblocked.has(g.id), `${g.id} 仍须在暂缓路径里`);
});

test('反向清单：防止口径放宽后回退到「加功能凑上线」', () => {
  assert.equal(DO_NOT_REWORK.length, 7);
  const joined = DO_NOT_REWORK.join('|');
  assert.ok(joined.includes('不新增内容包'));
  assert.ok(joined.includes('不替团队拍板'));
  assert.ok(joined.includes('不把整机'));
  assert.ok(joined.includes('不以使用时长'));
});

test('CLI: release / launch-check / elder-run / channel / sandbox-plan 一致', () => {
  const d = json('release');
  assert.equal(d.kind, 'release-gate');
  assert.equal(d.scope, 'tech-and-business');
  assert.equal(d.decision.launchable, true);
  assert.equal(d.techGates.length, 6);
  assert.equal(d.businessGates.length, 4);
  assert.equal(d.deferredGates.length, 23);
  assert.ok(d.answer.includes('可上线'));
  const c = json('launch-check');
  assert.equal(c.launchable, true);
  assert.equal(c.scope, 'tech-and-business');
  assert.equal(c.satisfied, 10);
  assert.equal(c.deferred, 19);
  assert.equal(c.blocking, 0);
  const run = json('elder-run', '我忘了吃没吃');
  assert.equal(run.entry, 'ElderRoleDriver via LLMDriver.chat');
  assert.ok(run.reply.includes('没确认'));
  assert.equal(run.descriptor.toolCalls.includes('always empty'), true);
  const ch = json('channel');
  assert.equal(Object.keys(ch.channels.channels).length, 2);
  assert.equal(ch.contract.ready, true);
  const sb = json('sandbox-plan');
  assert.ok(sb.readiness.deployable);
});

test('描述符只读：不改分派、不新增内容包、暂缓项显式保留', () => {
  const d = releaseDescriptor();
  assert.equal(d.firstFivePacks.length, 5);
  assert.equal(d.laterPacks.length, 4);
  assert.ok(d.note.includes('暂缓'));
  assert.ok(d.notCodeDecidable.length >= 16);
  assert.equal(d.deferredGates.length, 23);
  assert.equal(d.decision.scope, 'tech-and-business');
});

test('全量命令面冒烟（含本轮新增）', () => {
  for (const c of ['audit', 'invariants', 'usefulness', 'scorecard', 'needs',
    'release', 'launch-check', 'role', 'intents', 'sandbox-plan', 'channel']) {
    assert.doesNotThrow(() => json(c), `${c} 应可解析`);
  }
  assert.equal(json('audit').verdict, 'PASS');
  assert.equal(json('invariants').verdict, 'PASS');
});

// 真实装配：不是只包一层 driver，而是底座 agent loop 真能用角色层跑完一轮
test('底座 runLoop + ElderRoleDriver：真实仓库里跑通老人助理角色', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { runLoop } = await import('../src/loop.js');
  const { openSessionDb, ensureProject, createSession } = await import('../src/session.js');
  const { openIndex } = await import('../src/code_index.js');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'elder-loop-'));
  try {
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# 老人助理装配验收\n');
    const { close, db } = openSessionDb(path.join(repo, '.codex-home', 'session.sqlite'),
      path.join(ROOT, 'schema.sql'));
    ensureProject(db, 'p', repo);
    createSession(db, { id: 's1', projectId: 'p', slug: '装配',
      directory: repo, title: '装配', version: 'v2' } as any);
    const idb = openIndex(path.join(repo, '.codex', 'index.sqlite'), path.join(ROOT, 'schema.sql'));
    const driver = elderDriver();
    const report = await runLoop({ db, indexDb: idb, sessionId: 's1', cwd: repo,
      codexHome: path.join(repo, '.codex-home'), gitRoot: undefined,
      task: '我忘了吃没吃', driver,
      rules: [{ action: 'grep', resource: '*', effect: 'allow' }],
      compaction: { auto: true, background: true, keep: { tokens: 15000 }, buffer: '15%' },
      index: { enabled: false, token_budget: 1200, max_results: 8,
        index_path: '.codex/index.sqlite', embedding: false, debug: false },
      memories: { generate_memories: false, use_memories: false,
        disable_on_external_context: false, min_rate_limit_remaining_percent: 20,
        version: 'v2', dual_write: false },
      projectDocMaxBytes: 32768, instructionsConfig: [],
      model: { context: 100000, input: 100000, maxOutputTokens: 4096 },
      sandbox: 'workspace-write', network: false, maxSteps: 2 });
    assert.ok(report.steps >= 1, 'loop 至少走一步');
    assert.equal(report.toolResults.length, 0, '内容层不执行工具动作（§9）');
    assert.equal(driver.turns.length, 1);
    assert.ok(driver.turns[0].reply.includes('没确认'));
    assert.equal(driver.turns[0].violations, 0);
    idb.close(); close();
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
