#!/usr/bin/env node
// 命令面：init / run / index * / resume / fork / config / memories / debug / verify / restore-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rgBinary, normalizeRgPath } from './rg.js';
import { execFileSync } from 'node:child_process';
import { loadConfig, debugConfig } from './config_parse.js';
import { openSessionDb, ensureProject, createSession, fork, loadHistory } from './session.js';
import { openIndex, indexChunk, search, respectsIgnore } from './code_index.js';
import { initTreeSitter, chunkFile } from './chunker.js';
import { loadIgnore, runTool } from './tools.js';
import { runLoop, DeterministicDriver, OpenAICompatibleDriver, DEFAULT_TOOLS } from './loop.js';
import { runMemoriesWorker, deriveFeedbackCandidates } from './memories_worker.js';
import { buildChain } from './instructions.js';
import { mcpDebugLine, verifyRestoreCopy } from './mcp.js';
import { shareCheck, verifyGenerated, cleanupSessionLogs } from './memory_files.js';
import { LocalNativeCompactor, nativeCompactWithRetry } from './compaction.js';
import { createLLMV2 } from './llm/driver.js';
import { loadLlmConfig } from './llm/config.js';
import { llmDebug } from './llm/config.js';
import { specsForNames, toolSchemaChars } from './llm/codec.js';

const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SCHEMA = path.join(PKG, 'schema.sql');
/** 已知 flag 及其取值，用于在拼任务/查询文本时剔除，避免 `--session s2` 污染 task */
const FLAGS_WITH_VALUE = ['session', 'to', 'from', 'q', 'path', 'copy', 'limit', 'budget', 'db', 'jobs'];
function arg(name: string, def?: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? def) : def;
}
/** 剔除 `--flag value` 与 `--flag`（保留其余文本，含任务里合法的 --xxx 字面量交给调用方决定） */
function stripFlags(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const m = t.match(/^--([A-Za-z][\w-]*)$/);
    if (m && FLAGS_WITH_VALUE.includes(m[1])) { i++; continue; }   // 连同取值一起跳过
    out.push(t);
  }
  return out;
}
function out(v: unknown) { console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 2)); }

async function main() {
  const cmd = process.argv[2] ?? 'help';
  const cwd = process.cwd();
  const codexHome0 = process.env.CODEX_HOME ?? path.join(process.env.HOME ?? cwd, '.codex');
  const loaded0 = loadConfig({ codexHome: codexHome0, cwd });
  // Codex 官方：从 cwd 向上找含 project_root_markers 的目录；markers=[] 时以 cwd 为项目根
  const markers = loaded0.config.project_root_markers;
  let gitRoot: string | undefined = cwd;
  if (markers.length) {
    let cur = cwd;
    let found: string | undefined;
    for (;;) {
      if (markers.some(m => fs.existsSync(path.join(cur, m)))) { found = cur; break; }
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    gitRoot = found ?? cwd;
  }
  const codexHome = codexHome0;
  const loaded = loadConfig({ codexHome, cwd, gitRoot });
  const c = loaded.config;
  // sqlite_home 决定会话库落盘位置（官方键，可配置）
  const dbPath = path.resolve(cwd, c.sqlite_home, 'session.db');
  const idxPath = path.resolve(cwd, c.code_index.index_path);
  // 索引降级真跑 ignore-aware 文件搜索
  const fallbackRunner = (q: string) => {
    try {
      return execFileSync(rgBinary(), ['--files', '--hidden', '-g', '!.git', '-g', q ? `*${q}*` : '*', '.'],
        { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\n').filter(Boolean)
        .filter(p => !loadIgnore(gitRoot ?? cwd).ignores(normalizeRgPath(p)));
    } catch { return []; }
  };

  switch (cmd) {
    case 'init': {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      fs.mkdirSync(path.dirname(idxPath), { recursive: true });
      const { db, close } = openSessionDb(dbPath, SCHEMA);
      ensureProject(db, 'p1', gitRoot ?? cwd);
      try { createSession(db, { id: arg('session', 's1')!, projectId: 'p1', slug: 's1',
        directory: cwd, title: 'session', version: '2' }); } catch { /* 已存在：init 幂等 */ }
      close();
      const idb = openIndex(idxPath, SCHEMA); idb.close();
      out({ ok: true, sessionDb: dbPath, indexDb: idxPath, configLayers: loaded.sources });
      break;
    }
    case 'index': {
      const sub = process.argv[3] ?? 'status';
      await initTreeSitter();
      const idb = openIndex(idxPath, SCHEMA);
      const ig = loadIgnore(gitRoot ?? cwd);
      if (sub === 'init' || sub === 'update') {
        const files = execFileSync(rgBinary(), ['--files', '--hidden', '-g', '!.git', '.'],
          { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\n').filter(Boolean);
        let n = 0;
        for (const f of files) {
          const abs = path.resolve(cwd, f);
          if (!respectsIgnore(normalizeRgPath(f), p => ig.ignores(normalizeRgPath(p)))) continue;
          let content: string;
          try { content = fs.readFileSync(abs, 'utf8'); } catch { continue; }
          for (const ch of await chunkFile(f, content)) { indexChunk(idb, ch); n++; }
        }
        out({ ok: true, sub, chunks: n, embedding: c.code_index.embedding });
      } else if (sub === 'search') {
        const q = stripFlags(process.argv.slice(4)).join(' ') || arg('q', '')!;
        const r = search(idb, q, c.code_index, fallbackRunner);
        out({ query: q, route: r.route, hits: r.hits });
      } else if (sub === 'status') {
        const n = (idb.prepare('SELECT count(*) AS n FROM chunk').get() as any).n;
        out({ ok: true, chunks: n, index_path: idxPath, embedding: c.code_index.embedding });
      } else {
        out({ ok: false, error: `index: unknown subcommand "${sub}" (init|update|status|search)` });
        process.exitCode = 1;
      }
      idb.close(); break;
    }
    case 'run': {
      const task = stripFlags(process.argv.slice(3)).join(' ') || 'check repo';
      const { db, close } = openSessionDb(dbPath, SCHEMA);
      ensureProject(db, 'p1', gitRoot ?? cwd);
      const sid = arg('session', 's1')!;
      try { createSession(db, { id: sid, projectId: 'p1', slug: sid,
        directory: cwd, title: task.slice(0, 40), version: '2' }); } catch { /* 已存在 */ }
      const idb = openIndex(idxPath, SCHEMA);
      if (!c.permissions.length)
        console.error('[warn] no permission rules configured: every tool call resolves to "ask" and will be denied. Copy config/opencode.json into the repo or set permissions in config.toml.');
      const llmCfg = loadLlmConfig({ codexHome, cwd, gitRoot });
      const useReal = Boolean(process.env.CODEX_LLM_API_KEY) || llmCfg.registry.profiles.size > 0;
      if (!useReal)
        console.error('[warn] CODEX_LLM_API_KEY unset: running deterministic offline driver (CI/self-test), not a real model.');
      let driver: any;
      if (useReal) {
        try {
          const r = await createLLMV2({ codexHome, cwd, gitRoot,
            toolNames: [...(c as any).tools ?? []], db, sessionId: sid });
          driver = r.legacy;
          console.error(`[llm] profile=${r.profile.id} wire=${r.profile.wire} caps=${r.profile.caps.source} transport=${r.driver.profile().configSource}`);
        } catch (e) {
          console.error(`[llm] ${(e as Error).message}`);
          process.exitCode = 1; idb.close(); close(); return;
        }
      } else driver = new DeterministicDriver();
      const report = await runLoop({ db, indexDb: idb, sessionId: sid, cwd, codexHome, gitRoot,
        task, driver, rules: c.permissions, compaction: c.compaction, index: c.code_index,
        memories: c.memories, projectDocMaxBytes: c.project_doc_max_bytes,
        instructionsConfig: c.instructions,
        model: { context: 128000, input: 128000, maxOutputTokens: 16000 },
        sandbox: c.sandbox_mode, network: c.network_access,
        compactPrompt: c.compact_prompt, verifyCommands: c.verify_commands,
        mcpServers: c.mcp, disableProjectConfig: c.disable_project_config,
        disableClaudePrompt: c.disable_claude_prompt, disableClaude: c.disable_claude,
        fallbackRunner,
        providerPort: undefined, nativeCompactor: undefined,
        providerName: 'local', modelName: process.env.CODEX_LLM_MODEL ?? 'default' });
      idb.close(); close(); out(report); break;
    }
    case 'share-check': {
      const p = arg('path', '')!;
      if (!p) { out({ ok: false, error: 'usage: share-check --path FILE' }); process.exitCode = 1; break; }
      out(shareCheck(p));
      break;
    }
    case 'native-compact': {
      const q = process.argv.slice(3).join(' ') || 'sample conversation';
      const r = await nativeCompactWithRetry(new LocalNativeCompactor(), {
        conversation: q, keepTokens: c.compaction.keep.tokens,
        provider: 'local', model: 'default', shrink: s => s.slice(0, 512) });
      out(r); break;
    }
    case 'verify': {
      out(runTool({ cwd, rules: c.permissions, ignoreMatcher: loadIgnore(gitRoot ?? cwd),
        sandbox: c.sandbox_mode, network: c.network_access }, 'verify',
        { commands: c.verify_commands }));
      break;
    }
    case 'restore-check': {
      out(verifyRestoreCopy({ home: codexHome, copy: arg('copy', path.join(cwd, '.codex-restore-copy'))! }));
      break;
    }
    case 'resume': {
      const { db, close } = openSessionDb(dbPath, SCHEMA);
      const sid = arg('session', 's1')!;
      const exists = db.prepare('SELECT 1 FROM session WHERE id=?').get(sid);
      out({ ok: !!exists, session: sid,
        ...(exists ? {} : { error: `session "${sid}" not found (run "init" first)` }),
        messages: loadHistory(db, sid).map(m => ({
          id: m.id, role: m.data.role, parts: m.parts.map(p => p.type) })) });
      close(); break;
    }
    case 'fork': {
      const { db, close } = openSessionDb(dbPath, SCHEMA);
      const to = arg('to', `s-${Date.now()}`)!;
      try { fork(db, arg('from', 's1')!, to, 'p1'); }
      catch (e) { close(); out({ ok: false, error: String((e as Error).message) }); process.exitCode = 1; return; }
      out({ ok: true, forked: to }); close(); break;
    }
    case 'llm': {
      const sub = process.argv[3] ?? 'status';
      const lc = loadLlmConfig({ codexHome, cwd, gitRoot });
      if (sub === 'profiles') {
        out([...lc.registry.profiles.values()].map(p => ({ id: p.id, wire: p.wire,
          wireDeclared: p.wireDeclared, chatUrl: p.chatUrl, model: p.model,
          modelIdAlias: p.modelIdAlias, caps: p.caps, quirks: p.compatibility,
          credential: p.auth.helper ? `helper ${p.auth.helper.command}` : `$${p.auth.apiKeyEnv ?? '(none)'}`,
          timeouts: p.timeouts, retries: p.retries, source: p.configSource })));
      } else if (sub === 'status') {
        let p; try { p = [...lc.registry.profiles.values()].find(x => x.id === lc.registry.defaultProfile)
          ?? [...lc.registry.profiles.values()][0]; } catch { /* none */ }
        const names = [...DEFAULT_TOOLS] as string[];
        out(llmDebug(lc, p, { contextCost: `tool_schema=${toolSchemaChars(names)} chars (${names.length} tools)`,
          transportState: 'runtime state: see `llm calls` (static debug has no live driver)' }));
      } else if (sub === 'calls') {
        const { db: sdb, close } = openSessionDb(dbPath, SCHEMA);
        const rows = sdb.prepare('SELECT * FROM llm_call ORDER BY id DESC LIMIT 50').all();
        close(); out({ count: rows.length, calls: rows });
      } else if (sub === 'verify') {
        // 离线契约自检：不联网、不需要 key
        const { buildWireBody } = await import('./llm/transform.js');
        const { recoverToolCallsFromText } = await import('./llm/codec.js');
        const { parseSSEStream } = await import('./llm/sse.js');
        const errs: string[] = [];
        const p = [...lc.registry.profiles.values()][0];
        if (!p) errs.push('no profiles configured');
        else {
          const w: string[] = [];
          const b = buildWireBody({ messages: [{ role: 'user', content: 'hi' }],
            tools: specsForNames(['grep', 'read']), toolChoice: 'auto', temperature: 0,
            maxOutputTokens: 100, stream: true }, p, w);
          if (b.messages[0]?.role !== 'user') errs.push('wire messages malformed');
          if (b.temperature === 0 && p.request.temperatureZero === 'omit')
            errs.push('temperature=0 should be omitted');
          if (!b.model) errs.push('missing model');
        }
        const recovered = recoverToolCallsFromText('```json\n{"name":"grep","input":{"pattern":"x"}}\n```',
          specsForNames(['grep']));
        if (!recovered?.length) errs.push('text recovery failed');
        const frames: string[] = [];
        const fake = (async function* () { yield new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'); })();
        for await (const f of parseSSEStream(fake)) frames.push(f.type);
        if (!frames.includes('chunk') || !frames.includes('done')) errs.push('SSE parser failed');
        const credErrors = (await import('./llm/registry.js')).validateCredentials(lc.registry)
          .filter(e => p && e.startsWith(`${p.id}:`));
        out({ ok: errs.length === 0, errors: errs, profiles: lc.registry.profiles.size,
          warnings: lc.warnings, credentialErrors: credErrors,
          note: 'llm verify is offline-only: credentialErrors are informational and do not affect ok' });
      } else {
        out({ ok: false, error: `llm: unknown subcommand "${sub}" (status|profiles|verify|calls)` });
        process.exitCode = 1;
      }
      break;
    }
    case 'config': { out(loaded); break; }
    case 'debug': {
      const chain = buildChain({ codexHome, cwd, gitRoot,
        maxBytes: c.project_doc_max_bytes, instructionsConfig: c.instructions,
        disableProjectConfig: c.disable_project_config,
        disableClaudePrompt: c.disable_claude_prompt, disableClaude: c.disable_claude });
      out(debugConfig(loaded, chain.sources.map(s => s.path)) + '\n' + mcpDebugLine(c.mcp, cwd));
      break;
    }
    case 'cleanup': {
      // 显式运维动作：不自动跑，避免误删；记忆目录由 cleanupSessionLogs 内部排除
      const days = Number(arg('days', '30')!);
      if (!Number.isFinite(days) || days <= 0) {
        out({ ok: false, error: 'usage: cleanup --days N (N > 0)' });
        process.exitCode = 1; break;
      }
      out({ ok: true, days, removed: cleanupSessionLogs(codexHome, days) });
      break;
    }
    case 'memories': {
      // 默认 smoke：固定候选验证门控/落盘；--session <id> 从真实会话记录派生 feedback 候选
      let thread: any = { sessionId: 's1', transcript: '', idleMs: 120000,
        rateLimitRemainingPercent: 100, usedExternalContext: false,
        suggested: [{ name: 'cli-smoke', type: 'feedback',
          body: '确认过：就这样做，不要跳过测试' }] };
      const sid = arg('session');
      if (sid) {
        const { db, close } = openSessionDb(dbPath, SCHEMA);
        const hist = loadHistory(db, sid, { page: 200 });
        close();
        const msgs = hist.flatMap((m: any) => m.parts.filter((p: any) => p.type === 'text')
          .map((p: any) => ({ role: String(m.data.role ?? 'user'), text: String(p.text ?? '') })));
        thread = { sessionId: sid, transcript: '', idleMs: 120000,
          rateLimitRemainingPercent: 100, usedExternalContext: false,
          suggested: deriveFeedbackCandidates(msgs) };
      }
      const r = runMemoriesWorker({ home: codexHome, cfg: c.memories, threads: [thread] });
      out(r); break;
    }
    default:
      out('commands: init | index init|update|status|search | run <task> | llm status|profiles|verify|calls | verify | share-check --path FILE | native-compact TEXT | restore-check | resume | fork | config | debug | cleanup --days N | memories');
  }
}
main().catch(e => {
  const msg = e instanceof Error ? e.message : String(e);
  // 解析类错误转成一行可读提示；内部栈只在调试开关下暴露
  if (/Invalid TOML|jsonc parse error/i.test(msg)) console.error(`config error: ${msg}`);
  else console.error(`error: ${msg}`);
  if (process.env.CODEX_DEBUG && e instanceof Error) console.error(e.stack);
  process.exit(1);
});
