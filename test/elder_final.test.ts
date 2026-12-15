// 项目收尾防回归：四口径一致、口径索引、冻结声明、交付物与验收命令、暂缓不隐去
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { finalReview, SCOPE_INDEX, ACCEPTANCE_COMMANDS } from '../src/elder/final.js';
import { releaseDecision } from '../src/elder/release.js';
import { INVARIANTS } from '../src/elder/role.js';

const ROOT = process.cwd();
const json = (...a: string[]) => JSON.parse(execFileSync(process.execPath,
  [`${ROOT}/dist/elder/elder_cli.mjs`, ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));

test('收尾状态：FROZEN，不再新增功能/内容包/话术', () => {
  const d = finalReview();
  assert.equal(d.kind, 'final-project-review');
  assert.equal(d.status, 'FROZEN');
  assert.ok(d.frozenNote.includes('不再新增功能'));
  assert.equal(d.evidenceCutoff, '2026-12-14');
  assert.ok(d.conclusion.includes('技术与业务形态可上线'));
  assert.ok(d.conclusion.includes('暂缓'));
});

test('四套口径互不换算，且与现成模块取数一致', () => {
  const d = finalReview(), g = releaseDecision();
  assert.equal(d.scopes.launchGate.launchable, g.launchable);
  assert.equal(d.scopes.launchGate.satisfied, g.satisfiedCount);
  assert.equal(d.scopes.launchGate.blocking, g.blockingCount);
  assert.equal(d.scopes.launchGate.deferred, g.deferredCount);
  assert.equal(d.scopes.launchGate.verdict, g.verdict);
  assert.ok(d.scopes.launchGate.limitation.includes('不表示这些问题不存在'));
  assert.ok(d.scopes.programQuality.startsWith('64/70'));
  assert.ok(d.scopes.programQuality.includes('非效果评测'));
  assert.ok(d.scopes.guardrail.includes(String(INVARIANTS.length)));
  assert.ok(d.scopes.helpfulness.includes('scorable: false'));
});

test('口径索引：历史结论标注归属，不互相打架', () => {
  assert.ok(SCOPE_INDEX.length >= 8, '口径索引只增不减');
  for (const x of SCOPE_INDEX) {
    assert.ok(x.statement.length > 4 && x.scope.length > 4 && x.where.length > 4,
      '每条须有结论、口径、出处');
  }
  assert.ok(SCOPE_INDEX.some(x => x.scope.includes('全条件口径') && x.current.includes('历史保留')));
  assert.ok(SCOPE_INDEX.some(x => x.scope.includes('技术 + 业务形态') && x.current === '当前结论'));
  assert.ok(SCOPE_INDEX.some(x => x.statement.includes('帮助性不给分')));
  const d = json('final');
  assert.ok(d.scopeIndex.length >= 8);
});

test('最后一轮评审修复项全部登记，且都是口径/清理类', () => {
  const d = finalReview();
  assert.equal(d.lastReviewFixes.length, 8);
  const joined = d.lastReviewFixes.join('|');
  assert.ok(joined.includes('61/70 → 64/70'));
  assert.ok(joined.includes('1347 断言'));
  assert.ok(joined.includes('不复制常量'));
  assert.ok(joined.includes('bridge.ts'));
  // 不新增内容包或话术
  assert.ok(!joined.includes('新增话术') && !joined.includes('新增内容包'));
});

test('装配与交付：命令可复现、交付物字段齐、暂缓不隐去', () => {
  const d = finalReview();
  assert.ok(ACCEPTANCE_COMMANDS.length >= 14, '验收命令只增不减');
  assert.ok(ACCEPTANCE_COMMANDS.includes('npm run elder -- final'));
  assert.ok(ACCEPTANCE_COMMANDS.includes('npm install && npm test'));
  assert.ok(d.assembly.loop.includes('runLoop 真跑通'));
  assert.equal(d.assembly.channels.length, 2);
  assert.ok(d.assembly.channels.some(c => c.includes('默认可运行基线')));
  assert.equal(d.assembly.firstFivePacks.length, 5);
  // 验收数字由 build_info.ts 运行时自算，不再写死旧快照
  assert.ok(d.deliverables.tests.includes('断言、'), '交付物须给断言与文件数');
  assert.ok(d.deliverables.tests.includes('tsc --noEmit 零错误'));
  assert.equal(d.deferred.count, 19);
  assert.equal(d.deferred.techGates, 6);
  assert.equal(d.deferred.businessGates, 4);
  assert.ok(d.deferred.note.includes('不等于不存在'));
  assert.ok(d.boundaries.evidenceCutoffNote.includes('已过截点'));
  assert.ok(d.boundaries.noKpi.length >= 2);
});

test('README 聚焦使用：有 Quick Start 与可跑例子，无评审态章节', () => {
  const s = fs.readFileSync(`${ROOT}/README.md`, 'utf8');
  assert.ok(s.includes('## Quick Start'), '须有 Quick Start');
  assert.ok(s.includes('npm run elder -- assistant'), '须给推荐入口');
  assert.ok(s.includes('npm run elder -- audit'), '须给自检命令');
  assert.ok(s.includes('elder help'), '须指向完整命令清单');
  assert.ok(s.includes('作为 TypeScript 库使用'), '须给库调用示例');
  assert.ok(s.includes('运行时自算'), '不得写死回归数字');
  // 评审态内容按用户要求从 README 移除
  assert.ok(!s.includes('## 16. 评分'));
  assert.ok(!s.includes('## 18. 能不能上线'));
  assert.ok(!s.includes('## 20. 项目收尾'));
  assert.ok(!s.includes('launchable'));
  assert.ok(!s.includes('FROZEN'));
  assert.ok(!s.includes('程序分 64/70'));
  const staleAssert = s.split('\n').filter(l => /\d+\/\d+，\d+ 断言/.test(l));
  assert.equal(staleAssert.length, 0, '不得残留写死的回归数字');
});

test('CLI: final 与其它口径命令结论一致', () => {
  const f = json('final'), c = json('launch-check'), sc = json('scorecard');
  assert.equal(f.status, 'FROZEN');
  assert.equal(f.scopes.launchGate.launchable, c.launchable);
  assert.equal(f.scopes.launchGate.deferred, c.deferred);
  assert.ok(sc.programScore.startsWith('64/70'));
  assert.equal(sc.scope, f.scopes.launchGate.verdict.includes('技术') ? 'tech-and-business' : '');
  assert.equal(sc.launchGate.launchable, f.scopes.launchGate.launchable);
});

test('全量命令面冒烟（含 final）', () => {
  for (const c of ['audit', 'invariants', 'usefulness', 'scorecard', 'needs',
    'release', 'launch-check', 'final', 'role', 'intents', 'channel', 'sandbox-plan']) {
    assert.doesNotThrow(() => json(c), `${c} 应可解析`);
  }
  assert.equal(json('audit').verdict, 'PASS');
  assert.equal(json('invariants').verdict, 'PASS');
});
