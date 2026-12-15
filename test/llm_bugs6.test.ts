// 第六轮 bug 巡检的防回归用例
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadLlmConfig } from '../src/llm/config.js';
import { chatUrlOf } from '../src/llm/profiles.js';
import { retryAfterMs } from '../src/llm/errors.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'llm-bugs6-'));

// BUG-32 [中] base_url 自带查询串时路径不能拼进 query 值里
test('BUG-32: chatUrlOf 保留 base_url 的 query 在末尾', () => {
  assert.equal(chatUrlOf('https://x/v1?api-version=2024-10-21'),
    'https://x/v1/chat/completions?api-version=2024-10-21');
  assert.equal(chatUrlOf('https://x/v1/chat/completions?api-version=1'),
    'https://x/v1/chat/completions?api-version=1');
  assert.equal(chatUrlOf('https://x/v1'), 'https://x/v1/chat/completions');
});

// BUG-33 [低] CODEX_LLM_PROFILE 指向不存在的 profile 时不能写成 default
test('BUG-33: 不存在的 CODEX_LLM_PROFILE 被忽略而非成为 default', () => {
  const d = tmp();
  try {
    const c = loadLlmConfig({ codexHome: path.join(d, 'h'), cwd: d,
      env: { CODEX_LLM_PROFILE: 'ghost' } as any });
    assert.equal(c.registry.defaultProfile, undefined);
    assert.ok(c.warnings.some(w => w.includes('ignored')));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test('BUG-33b: 存在的 CODEX_LLM_PROFILE 仍覆盖 default', () => {
  const d = tmp();
  try {
    fs.mkdirSync(path.join(d, '.codex'));
    fs.writeFileSync(path.join(d, '.codex', 'config.toml'),
      'model_provider = "a"\n[model_providers.a]\nbase_url = "https://a/v1"\nenv_key = "K"\n' +
      '[model_providers.b]\nbase_url = "https://b/v1"\nenv_key = "K"\n');
    const c = loadLlmConfig({ codexHome: path.join(d, 'h'), cwd: d, gitRoot: d,
      env: { CODEX_LLM_PROFILE: 'b', K: 'k' } as any });
    assert.equal(c.registry.defaultProfile, 'b');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// BUG-34 [低] Retry-After 极端值钳制，避免 setTimeout 溢出
test('BUG-34: retryAfterMs 钳制到 24h', () => {
  assert.equal(retryAfterMs({ get: () => '1e30' }), 24 * 60 * 60 * 1000);
  assert.equal(retryAfterMs({ get: () => '-5' }), 0);
  assert.equal(retryAfterMs({ get: () => '3' }), 3000);
  assert.equal(retryAfterMs({ get: () => 'abc' }), undefined);
});
