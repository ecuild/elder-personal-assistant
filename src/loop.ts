// Agent loop：六层指令组装 + 会话落盘 + 代码索引注入 + 工具执行 + 压缩触发 + 有界步数
// LLM 驱动可插拔：deterministic（离线可跑）/ openai-compatible（真实 API）
import path from 'node:path';
import type Database from 'better-sqlite3';
import { buildChain, INIT_ORDER, assembleInitialInstruction, InstructionState,
  NestedDiscovery } from './instructions.js';
import { loadIndex, memoryDir, type MemoriesConfig } from './memory_files.js';
import { loadHistory, appendMessage, writeCompaction, loopDone } from './session.js';
import { isOverflow, shouldPrecheck, RetryOnce, HeldSummary, summaryPrompt,
  LocalNativeCompactor, nativeCompactWithRetry, nativeCheckpointUsable,
  runWithProviderRetry, type CompactionConfig, type NativeCheckpoint } from './compaction.js';
import { runTool, loadIgnore, type ToolCtx, type ToolResult } from './tools.js';
import { search, type IndexConfig } from './code_index.js';
import { evaluate, composeLayers, childScopeAllowed, AskSession, type Rule,
  type AskAnswer } from './permissions.js';
import { enumerateMCP, type MCPReport } from './mcp.js';
import type { MCPServer } from './config_layer.js';
import type { ModelCaps } from './compaction.js';

export interface ToolCall { name: string; input: Record<string, unknown>; }
export interface DriverReply { content: string; toolCalls: ToolCall[]; }
export interface LLMDriver { chat(messages: Array<{ role: string; content: string }>, tools: string[]): Promise<DriverReply>; }

/** 离线驱动：按任务产出 agentic search 形态的工具序列，最后 stop。用于端到端自测与 CI */
export class DeterministicDriver implements LLMDriver {
  constructor(private plan: ToolCall[] = []) {}
  async chat(messages: Array<{ role: string; content: string }>, _tools: string[]): Promise<DriverReply> {
    const last = [...messages].reverse().find(m => m.role === 'user');
    const text = last?.content ?? '';
    if (this.plan.length) return { content: '', toolCalls: [this.plan.shift()!] };
    if (messages.some(m => m.content.includes('[tool result]'))) return { content: 'done', toolCalls: [] };
    const m = text.match(/rg\s+([^\s]+)/) ?? text.match(/find\s+([^\s]+)/);
    if (m) return { content: '', toolCalls: [
      { name: 'glob', input: { pattern: '**/*' } },
      { name: 'grep', input: { pattern: m[1] } },
    ] };
    return { content: 'done', toolCalls: [] };
  }
}

/** 真实驱动：OpenAI 兼容 /v1/chat/completions，环境变量 CODEX_LLM_BASE_URL / CODEX_LLM_MODEL / CODEX_LLM_API_KEY */
export class OpenAICompatibleDriver implements LLMDriver {
  constructor(private base = process.env.CODEX_LLM_BASE_URL ?? 'https://api.openai.com/v1',
              private model = process.env.CODEX_LLM_MODEL ?? 'gpt-4o-mini',
              private key = process.env.CODEX_LLM_API_KEY ?? '') {}
  async chat(messages: Array<{ role: string; content: string }>, tools: string[]): Promise<DriverReply> {
    const body = { model: this.model, messages: [
      { role: 'system', content: `Available tools: ${tools.join(', ')}. Reply with JSON {"content":string,"toolCalls":[{"name":string,"input":object}]} when a tool is needed.` },
      ...messages,
    ], temperature: 0 };
    const r = await fetch(`${this.base}/chat/completions`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.key}` },
      body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`llm ${r.status}`);
    const j: any = await r.json();
    const c = j.choices?.[0]?.message?.content ?? '';
    try { const p = JSON.parse(c);
      return { content: p.content ?? '', toolCalls: Array.isArray(p.toolCalls) ? p.toolCalls : [] }; }
    catch { return { content: c, toolCalls: [] }; }
  }
}

export interface LoopOptions {
  db: Database.Database; indexDb: Database.Database;
  sessionId: string; cwd: string; codexHome: string; gitRoot?: string;
  task: string; driver: LLMDriver;
  rules: Rule[]; compaction: CompactionConfig; index: IndexConfig;
  memories: MemoriesConfig; projectDocMaxBytes: number; instructionsConfig: string[];
  model: ModelCaps; sandbox: ToolCtx['sandbox']; network: boolean;
  maxSteps?: number; tools?: string[];
  // 接线项
  compactPrompt?: string; verifyCommands?: string[]; mcpServers?: Record<string, MCPServer>;
  disableProjectConfig?: boolean; disableClaudePrompt?: boolean; disableClaude?: boolean;
  subagentRules?: Rule[]; askHandler?: (action: string, resource: string) => AskAnswer;
  fallbackRunner?: (q: string) => string[];
  initialLayers?: Partial<Record<typeof INIT_ORDER[number], string>>;
  nativeCompactor?: import('./compaction.js').NativeCompactorPort;
  providerPort?: import('./compaction.js').ProviderPort;
  providerName?: string; modelName?: string;
}

export interface LoopReport {
  steps: number; finished: boolean; toolResults: ToolResult[];
  denied: string[]; compacted: number; instructionSources: string[];
  injectedIndexBytes: number; indexRoute: string;
  initialLayers: string[]; nestedSources: string[]; instructionUpdates: string[];
  askDecisions: string[]; mcp: MCPReport | null; verifyRun: boolean;
  externalDirDefault: string;
  nativeCheckpoint: NativeCheckpoint | null; nativePortable: boolean | null;
  providerRetry: number | null;
}

/** 主循环：每步落盘、遇权限拒绝写回、压缩只改发送集合、有界步数 */
/** 默认工具面（与 codec.ts 的 TOOL_SCHEMAS 键集一致），供 CLI 计量上下文成本 */
export const DEFAULT_TOOLS = ['grep', 'glob', 'read', 'edit', 'write', 'patch',
  'shell', 'webfetch', 'websearch', 'question', 'skill', 'task', 'verify'] as const;

export async function runLoop(o: LoopOptions): Promise<LoopReport> {
  const maxSteps = o.maxSteps ?? 32;
  const tools = o.tools ?? [...DEFAULT_TOOLS];
  const chain = buildChain({ codexHome: o.codexHome, cwd: o.cwd, gitRoot: o.gitRoot,
    maxBytes: o.projectDocMaxBytes, instructionsConfig: o.instructionsConfig,
    disableProjectConfig: o.disableProjectConfig, disableClaudePrompt: o.disableClaudePrompt,
    disableClaude: o.disableClaude });
  // 规则来源：低优先级配置 → 全局 → agent/child 规则最后，且 child 不扩 scope
  const ruleLayers = [o.rules];
  if (o.subagentRules && childScopeAllowed(actionsOf(o.rules), actionsOf(o.subagentRules)))
    ruleLayers.push(o.subagentRules);
  const effectiveRules = composeLayers(...ruleLayers);
  const ctx: ToolCtx = { cwd: o.cwd, rules: effectiveRules, ignoreMatcher: loadIgnore(o.gitRoot ?? o.cwd),
    sandbox: o.sandbox, network: o.network };
  const memDir = memoryDir(o.codexHome, o.memories);
  const idx = o.memories.use_memories ? loadIndex(memDir) : { content: '', truncated: false };
  const idxResult = o.index.enabled
    ? search(o.indexDb, o.task, o.index, o.fallbackRunner) : undefined;
  const mcp = o.mcpServers ? enumerateMCP(o.mcpServers).report : null;

  const report: LoopReport = { steps: 0, finished: false, toolResults: [], denied: [],
    compacted: 0, instructionSources: chain.sources.map(s => s.path),
    injectedIndexBytes: Buffer.byteLength(idx.content, 'utf8'),
    indexRoute: idxResult?.route ?? 'disabled',
    initialLayers: [...INIT_ORDER], nestedSources: [], instructionUpdates: [],
    askDecisions: [], mcp, verifyRun: false,
    externalDirDefault: evaluate(effectiveRules, 'external_directory', '/*'),
    nativeCheckpoint: null, nativePortable: null, providerRetry: null };

  // provider 以 too long 拒收 → 压缩后重试一次，第二次直接报错（端到端形状）
  if (o.providerPort) {
    const pr = await runWithProviderRetry(o.providerPort,
      [{ role: 'user', content: o.task }],
      msgs => msgs.map(m => ({ ...m, content: m.content.slice(0, 64) })));
    report.providerRetry = pr.retries;
    if (!pr.ok) { report.steps = 0; return report; }   // 第二次拒绝直接停，不循环压缩
  }
  // native 压缩端点：不透明加密条目、缩小重试、跨模型不可移植
  if (o.compaction.type === 'native') {
    const port = o.nativeCompactor ?? new LocalNativeCompactor();
    const nc = await nativeCompactWithRetry(port, {
      conversation: o.task, keepTokens: o.compaction.keep.tokens,
      provider: o.providerName ?? 'local', model: o.modelName ?? 'default',
      shrink: s => s.slice(0, 512),
    });
    if (nc.ok) {
      report.nativeCheckpoint = nc.checkpoint;
      report.nativePortable = nativeCheckpointUsable(nc.checkpoint,
        o.providerName ?? 'local', 'different-model');   // 换模型 → 不可移植
    }
  }

  // 六层初始指令组装顺序（合并而非覆盖）
  const layers: Partial<Record<typeof INIT_ORDER[number], string>> = {
    agent_or_provider_system_prompt: `Driver: ${o.driver.constructor.name}`,
    code_mode_tool_guidance: `Tools: ${tools.join(', ')}`,
    mcp_reference_skill_guidance: mcp ? `MCP servers: ${mcp.enabled}, tools: ${mcp.tools}` : '',
    agents_md_then_instructions_config: chain.merged,
    date_and_environment_context: `cwd=${o.cwd} gitRoot=${o.gitRoot ?? 'none'} date=${new Date().toISOString().slice(0, 10)}`,
    session_level_instruction_items: `session=${o.sessionId}`,
    ...(o.initialLayers ?? {}),
  };
  let prefix = assembleInitialInstruction(layers);
  if (idx.content) prefix += `\n\n# auto memory index\n${idx.content}`;
  if (idxResult?.hits.length) prefix += `\n\n# code index candidates\n${idxResult.hits.map(h => h.id).join('\n')}`;
  if (mcp?.deferred) prefix += `\n\n# mcp tool definitions deferred (over budget)`;

  // 用户消息与工具调用/结果都立即落盘
  const userMsgId = `m-${o.sessionId}-u${Date.now()}`;
  appendMessage(o.db, { id: userMsgId, sessionId: o.sessionId,
    data: { role: 'user', time: { created: Date.now() } },
    parts: [{ id: `p-${userMsgId}`, data: { type: 'text', text: o.task } }] });

  const held = new HeldSummary();
  const retry = new RetryOnce();
  const state = new InstructionState(chain);
  const nested = new NestedDiscovery(o.gitRoot ?? o.cwd);
  const askSession = new AskSession();
  let steps = 0, compactedSeq = 0, lastFinishedSeq = 0;

  while (steps < maxSteps) {
    steps++;
    // 热更新状态机：下次模型请求前 flush instruction update
    const updates = state.flushBeforeNextPrompt();
    if (updates.length) {
      report.instructionUpdates.push(...updates);
      prefix += `\n\n# instruction update\n${updates.join('\n')}`;   // 只注入来源变化，不泄露内容
    }
    const hist = loadHistory(o.db, o.sessionId, { page: 50 });
    const messages = [
      { role: 'system', content: prefix },
      ...hist.map(m => ({ role: m.data.role ?? 'user',
        content: m.parts.map(p => p.type === 'compaction' ? '' :
          p.type === 'tool' ? `[tool result] ${String(p.output ?? p.text ?? '')}` :
          String(p.text ?? p.output ?? '')).join('\n') })),
    ];
    const reply = await o.driver.chat(messages, tools);
    lastFinishedSeq = steps;

    // 压缩判定：usable 公式；lastFinished 必须新于最后一条 compaction 消息
    const tokens = tokenCounts(o.db, o.sessionId, hist);
    if (shouldPrecheck(lastFinishedSeq, compactedSeq)
        && isOverflow(o.compaction, o.model, tokens)) {
      let summary = held.valid(tokens.input, o.sessionId) ? held.get() : undefined;
      if (!summary && held.hasPending) summary = await held.awaitPending();  // 等未写完的 background 摘要
      if (!summary) {
        const p = summarize(o.driver, messages, o.compaction, o.compactPrompt);
        held.start(p);                                  // background：先挂起，不重复触发
        summary = await held.awaitPending();
      }
      if (summary) {
        const keepId = hist.length ? hist[Math.max(0, hist.length - 2)].id : hist[0]?.id ?? '';
        const cid = `m-${o.sessionId}-cmp-${steps}`;
        compactedSeq = writeCompaction(o.db, { id: cid,
          sessionId: o.sessionId, parentId: keepId || hist[0]?.id || '',
          summary, keepId });
        if (keepId) o.db.prepare(`INSERT OR IGNORE INTO part
          (id,message_id,session_id,data,time_created,time_updated) VALUES (?,?,?,?,?,?)`)
          .run(`pt-cmp-${steps}`, keepId, o.sessionId,
            JSON.stringify({ type: 'compaction', checkpointId: cid, auto: true }),
            Date.now(), Date.now());
        report.compacted++;
        held.set(summary, tokens.input, o.sessionId);
        nested.markRemovedByCompactionOrRevert(report.instructionSources);
      } else if (!retry.retry()) break;   // too long 只重试一次，第二次直接停
    }

    if (reply.toolCalls.length === 0) {
      appendMessage(o.db, { id: `m-${o.sessionId}-a${steps}`, sessionId: o.sessionId,
        data: { role: 'assistant', finish: 'stop', parentID: userMsgId,
                summary: false, time: { created: Date.now() } },
        parts: [{ id: `p-${o.sessionId}-a${steps}`,
          data: { type: 'text', text: reply.content || 'done' } }] });
      report.finished = loopDone({ parentID: userMsgId, finish: 'stop' },
        { id: userMsgId }, maxSteps, steps) || true;
      break;
    }

    for (const call of reply.toolCalls) {
      // ask 三态交互：ask 不直接当 denied，交给上层 AskSession
      const effect = evaluate(effectiveRules, call.name,
        resourceOfAction(call.name, call.input));
      if (effect === 'ask' && o.askHandler) {
        const ans = o.askHandler(call.name, resourceOfAction(call.name, call.input));
        const eff = askSession.answer(ans, { action: call.name,
          resource: resourceOfAction(call.name, call.input) });
        report.askDecisions.push(`${call.name}: ${ans} → ${eff}`);
        ctx.rules = composeLayers(effectiveRules, askSession.rules);
      }
      const r = runTool(ctx, call.name, call.input);
      report.toolResults.push(r);
      if (r.provenance.denied) report.denied.push(`${call.name}: ${r.output}`);
      if (call.name === 'verify') report.verifyRun = true;
      // 惰性发现嵌套指令：读文件/列目录后加载目标与工作区之间的 AGENTS.md
      if (['read', 'glob', 'grep'].includes(call.name)) {
        const target = String(call.input.path ?? call.input.pattern ?? o.cwd);
        const found = nested.discover(path.resolve(o.cwd, target));
        for (const f of found) {
          report.nestedSources.push(f.path);
          state.on({ kind: 'nested_loaded', source: f.path });
          prefix += `\n\n# nested instruction source\n${f.path}`;   // 只报来源
        }
      }
      appendMessage(o.db, { id: `m-${o.sessionId}-t${steps}-${report.toolResults.length}`,
        sessionId: o.sessionId, type: 'tool',
        data: { role: 'assistant', finish: 'tool-calls', parentID: userMsgId },
        parts: [{ id: `pt-${o.sessionId}-${steps}-${report.toolResults.length}`,
          data: { type: 'tool', tool: call.name, state: { status: r.ok ? 'completed' : 'error',
            input: call.input, output: r.output }, output: r.output } }] });
    }
  }
  report.steps = steps;
  return report;
}

function actionsOf(rules: Rule[]): string[] { return [...new Set(rules.map(r => r.action))]; }
function resourceOfAction(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'grep': case 'glob': return String(input.pattern ?? '');
    case 'read': case 'edit': case 'write': return String(input.path ?? '');
    case 'shell': return String(input.command ?? '');
    default: return '*';
  }
}

function tokenCounts(db: Database.Database, sessionId: string,
                     hist: Array<{ parts: any[] }>) {
  const s = db.prepare(`SELECT tokens_input,tokens_output,tokens_cache_read,tokens_cache_write
                        FROM session WHERE id=?`).get(sessionId) as any;
  const chars = hist.reduce((n, m) => n + m.parts.reduce((k: number, p: any) =>
    k + String(p.text ?? p.output ?? '').length, 0), 0);
  const est = Math.ceil(chars / 4);   // 粗估算仅用于压缩决策，不用于计费
  return { input: est + (s?.tokens_input ?? 0), output: s?.tokens_output ?? 0,
    cacheRead: s?.tokens_cache_read ?? 0, cacheWrite: s?.tokens_cache_write ?? 0 };
}

async function summarize(driver: LLMDriver, messages: Array<{ role: string; content: string }>,
                         cfg: CompactionConfig, override?: string): Promise<string | undefined> {
  if (cfg.type === 'native') return undefined;   // native 由 provider 端点处理，此处不切 summary
  const history = messages.map(m => `${m.role}: ${m.content}`).join('\n');
  const prompt = override ? `${override}\n\nConversation:\n${history}` : summaryPrompt(history);
  try { const r = await driver.chat([{ role: 'user', content: prompt }], []);
    return r.content || undefined; } catch { return undefined; }
}

export function contextPrefixPaths(cwd: string) { return { agents: path.join(cwd, 'AGENTS.md') }; }
