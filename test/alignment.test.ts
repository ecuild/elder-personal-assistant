import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BASE_PERMISSIONS, mergeLayers } from '../src/config_layer.js';
import { loadConfig } from '../src/config_parse.js';
import { evaluate } from '../src/permissions.js';
import { reservedTokens, isOverflow, DEFAULT_COMPACTION } from '../src/compaction.js';
import { enumerateMCP } from '../src/mcp.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cc-align-'));
const clean = (d: string) => fs.rmSync(d, { recursive: true, force: true });

test('OpenCode V2 官方基础规则：无配置时不是"全部 ask"', () => {
  assert.deepEqual(BASE_PERMISSIONS, [
    { action: '*', resource: '*', effect: 'allow' },
    { action: 'read', resource: '*.env', effect: 'ask' },
    { action: 'read', resource: '*.env.*', effect: 'ask' },
    { action: 'read', resource: '*.env.example', effect: 'allow' },
  ]);
  const d = tmp();
  try {
    const c = loadConfig({ codexHome: path.join(d, 'home'), cwd: d });
    assert.equal(c.config.permissions.length, 4);
    assert.equal(evaluate(c.config.permissions, 'glob', '**/*'), 'allow');
    assert.equal(evaluate(c.config.permissions, 'read', '.env'), 'ask', '.env 保护');
    assert.equal(evaluate(c.config.permissions, 'read', '.env.example'), 'allow');
  } finally { clean(d); }
});

test('权限规则按官方层序追加而非覆盖：基础 → 全局 → 项目 → agent', () => {
  const a = mergeLayers({ permissions: BASE_PERMISSIONS },
    { permissions: [{ action: 'shell', resource: '*', effect: 'ask' }] },
    { permissions: [{ action: 'shell', resource: 'git push *', effect: 'deny' }] });
  assert.equal(a.permissions!.length, 6);
  assert.equal(evaluate(a.permissions!, 'shell', 'git push origin'), 'deny', '最后一条匹配生效');
  assert.equal(evaluate(a.permissions!, 'shell', 'npm test'), 'ask');
  assert.equal(evaluate(a.permissions!, 'read', 'src/a.ts'), 'allow', '基础 allow-all 仍生效');
  // 非冲突键保留
  const b = mergeLayers({ compaction: DEFAULT_COMPACTION }, { permissions: [] });
  assert.ok(b.compaction && b.permissions !== undefined);
});

test('instructions 追加、mcp 同名 server 整体替换（官方合并语义）', () => {
  const a = mergeLayers({ instructions: ['a.md'], mcp: { x: { type: 'local', command: ['a'] } } },
    { instructions: ['b.md'], mcp: { x: { type: 'remote', url: 'https://x' }, y: { type: 'local', command: ['y'] } } });
  assert.deepEqual(a.instructions, ['a.md', 'b.md']);
  assert.equal(a.mcp!.x.type, 'remote', '同名整体替换');
  assert.equal(Object.keys(a.mcp!).length, 2);
});

test('Codex 官方 [mcp_servers.NAME] → local MCP 形状', () => {
  const d = tmp();
  try {
    const home = path.join(d, 'home'); fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, 'config.toml'), `
[mcp_servers.memory]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-memory@1.0.0"]

[mcp_servers.memory.env]
MEMORY_FILE_PATH = "~/mcp-data/memory.jsonl"

[mcp_servers.docs]
url = "https://docs.example.com/mcp"
`);
    const c = loadConfig({ codexHome: home, cwd: d });
    assert.equal(c.config.mcp.memory.type, 'local');
    assert.deepEqual(c.config.mcp.memory.command,
      ['npx', '-y', '@modelcontextprotocol/server-memory@1.0.0']);
    assert.equal(c.config.mcp.memory.environment?.MEMORY_FILE_PATH, '~/mcp-data/memory.jsonl');
    assert.equal(c.config.mcp.docs.type, 'remote');
    const { report } = enumerateMCP(c.config.mcp);
    assert.ok(report.enabled >= 1);
  } finally { clean(d); }
});

test('Codex 官方 project_root_markers 默认 [".git"]', () => {
  const d = tmp();
  try {
    const c = loadConfig({ codexHome: path.join(d, 'home'), cwd: d });
    assert.deepEqual(c.config.project_root_markers, ['.git']);
    const home = path.join(d, 'home'); fs.mkdirSync(home);
    fs.writeFileSync(path.join(home, 'config.toml'), 'project_root_markers = [".hg", ".sl"]\n');
    assert.deepEqual(loadConfig({ codexHome: home, cwd: d }).config.project_root_markers, ['.hg', '.sl']);
  } finally { clean(d); }
});

test('compaction 窗口取 input 但不超过 context（官方口径）', () => {
  const a = reservedTokens({ ...DEFAULT_COMPACTION, buffer: '20%' },
    { context: 100000, input: 200000, maxOutputTokens: 4000 });
  assert.equal(a, 20000, 'input 超过 context 时夹到 context');
  const b = reservedTokens({ ...DEFAULT_COMPACTION, buffer: '20%' },
    { context: 100000, input: 50000, maxOutputTokens: 4000 });
  assert.equal(b, 16000, '取较小窗口 50k 的 20% = 10k，但官方默认至少 16k');
  // 两项都没设 → 不自动压缩
  assert.equal(isOverflow(DEFAULT_COMPACTION, { context: 0, maxOutputTokens: 1000 },
    { input: 999999, output: 0, cacheRead: 0, cacheWrite: 0 }), false);
});

test('debug 打印基础规则与项目根标记，可复核配置层序', async () => {
  const { debugConfig } = await import('../src/config_parse.js');
  const d = tmp();
  try {
    const c = loadConfig({ codexHome: path.join(d, 'home'), cwd: d });
    const s = debugConfig(c, []);
    assert.ok(s.includes('base=4'));
    assert.ok(s.includes('project_root_markers=[.git]'));
    assert.ok(s.includes('effective config layers'));
  } finally { clean(d); }
});
