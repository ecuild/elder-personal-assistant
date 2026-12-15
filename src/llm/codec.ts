// 单点协议翻译：内部 {content,toolCalls} ⇄ OpenAI function calling。纯函数、零 IO。
import { createHash } from 'node:crypto';
import type { ChatMessage, ChatRequest, ChatResult, StopReason, ToolCall,
  ToolSpec, ToolChoice, StreamEvent, Usage } from './types.js';
import { STOP_REASON_MAP } from './types.js';

const canonical = (v: unknown) => JSON.stringify(v, Object.keys(v as object ?? {}).sort());

/** 内部端口不暴露 tool_call_id；由内容确定性派生，index + 消息序号消解同名同参并发 */
export function deterministicId(name: string, input: Record<string, unknown>,
                                index: number, msgIndex = 0): string {
  const h = createHash('sha1').update(`${name}:${JSON.stringify(input)}:${msgIndex}`).digest('hex').slice(0, 12);
  return `call_${name}_${h}_${index}`;
}

export function toWireTools(tools?: ToolSpec[]): any[] | undefined {
  if (!tools?.length) return undefined;
  return tools.map(t => ({ type: 'function',
    function: { name: t.name, description: t.description ?? '', parameters: t.parameters } }));
}
export function toWireToolChoice(c?: ToolChoice): any {
  if (c === undefined || c === 'auto' || c === 'none' || c === 'required') return c;
  return { type: 'function', function: { name: c.name } };
}

/** Codex chat_completions.rs：合并 system/developer 为单条 system；tool 消息补合成 assistant 前驱 */
export function toWireMessages(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  const system: string[] = [];
  // 当前 assistant 的 tool_call_id 列表与消费游标：连续多条 tool 结果必须共享同一前驱、按序对 id
  let pendingIds: string[] = [];
  let cursor = 0;
  for (const [mi, m] of messages.entries()) {
    if (m.role === 'system') { system.push(m.content); continue; }
    if (m.role === 'user') { pendingIds = []; cursor = 0;
      out.push({ role: 'user', content: m.content }); continue; }
    if (m.role === 'assistant') {
      const a: any = { role: 'assistant', content: m.content || null };
      pendingIds = []; cursor = 0;
      if (m.toolCalls?.length) {
        a.tool_calls = m.toolCalls.map((tc, i) => {
          const id = deterministicId(tc.name, tc.input, i, mi);
          pendingIds.push(id);
          return { id, type: 'function',
            function: { name: tc.name, arguments: JSON.stringify(tc.input) } };
        });
      }
      // 智谱交错思考 / 豆包密文：reasoning 原样挂回 assistant 消息，不重排不截断
      if (m.reasoning !== undefined) a.reasoning_content = m.reasoning;
      out.push(a); continue;
    }
    // role:'tool' —— OpenAI 形状要求前驱是带 tool_calls 的 assistant；
    // 连续多条 tool 结果共享该前驱，tool_call_id 按声明顺序对应，绝不重复或插入伪前驱
    let tid: string;
    if (cursor < pendingIds.length) {
      tid = pendingIds[cursor++];
    } else {
      tid = deterministicId(m.name, {}, 0, mi);
      out.push({ role: 'assistant', content: null, tool_calls: [
        { id: tid, type: 'function', function: { name: m.name, arguments: '{}' } }] });
    }
    out.push({ role: 'tool', tool_call_id: tid, content: m.result });
  }
  if (system.length) out.unshift({ role: 'system', content: system.join('\n\n') });
  return out;
}

/** 分片聚合：按 index 落位，不按到达顺序 push（SSE 下 arguments 是字符串且乱序） */
export class ToolCallAccumulator {
  private buf = new Map<number, { id?: string; name?: string; args: string }>();
  add(index: number, d: { id?: string; name?: string; argumentsChunk?: string }) {
    const e = this.buf.get(index) ?? { args: '' };
    if (d.id) e.id = d.id;
    if (d.name) e.name = d.name;
    if (d.argumentsChunk) e.args += d.argumentsChunk;
    this.buf.set(index, e);
  }
  /** 返回 [toolCalls, malformed]；坏 JSON 不丢整轮，原文进 malformed 供上层决定 */
  finish(): { toolCalls: ToolCall[]; malformed: Array<{ index: number; raw: string }> } {
    const toolCalls: ToolCall[] = [];
    const malformed: Array<{ index: number; raw: string }> = [];
    for (const index of [...this.buf.keys()].sort((a, b) => a - b)) {
      const e = this.buf.get(index)!;
      try {
        const input = e.args ? JSON.parse(e.args) : {};
        if (e.name) toolCalls.push({ name: e.name, input });
      } catch { malformed.push({ index, raw: e.args }); }
    }
    return { toolCalls, malformed };
  }
}

export function fromWireMessage(msg: any): { content: string; toolCalls: ToolCall[];
  reasoning?: string; malformed: Array<{ index: number; raw: string }> } {
  const content = typeof msg?.content === 'string' ? msg.content : '';
  const reasoning = reasoningTextOf(msg?.reasoning_content ?? msg?.reasoning_details ?? msg?.reasoning);
  const acc = new ToolCallAccumulator();
  if (Array.isArray(msg?.tool_calls)) msg.tool_calls.forEach((tc: any, i: number) => acc.add(
    Number(tc?.index ?? i), { id: tc?.id, name: tc?.function?.name,
      argumentsChunk: tc?.function?.arguments }));
  return { content, reasoning, ...acc.finish() };
}

/** 弱模型退化为纯文本时的兜底：只做一轮、不做 LLM 二次改写 */
export function recoverToolCallsFromText(text: string, tools: ToolSpec[] = []): ToolCall[] | undefined {
  const names = new Set(tools.map(t => t.name));
  const tryOne = (s: string): ToolCall | undefined => {
    let o: any; try { o = JSON.parse(s); } catch { return undefined; }
    if (!o || typeof o !== 'object' || typeof o.name !== 'string') return undefined;
    if (names.size && !names.has(o.name)) return undefined;
    const spec = tools.find(t => t.name === o.name);
    const required: string[] = Array.isArray(spec?.parameters?.required)
      ? (spec!.parameters as any).required : [];
    const input = (o.input && typeof o.input === 'object') ? o.input : {};
    if (required.some(k => !(k in input))) return undefined;
    return { name: o.name, input };
  };
  const direct = tryOne(text.trim()); if (direct) return [direct];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  if (fenced) { const d = tryOne(fenced.trim()); if (d) return [d]; }
  // 抽第一个平衡的 {...}
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') { if (depth === 0) start = i; depth++; }
    else if (ch === '}') { depth--; if (depth === 0 && start >= 0) {
      const d = tryOne(text.slice(start, i + 1)); if (d) return [d]; start = -1;
    } }
  }
  return undefined;
}

export function toWireUsage(u: any): Usage | undefined {
  if (!u || typeof u !== 'object') return undefined;
  const out: Usage = { inputTokens: u.prompt_tokens ?? u.input_tokens,
    outputTokens: u.completion_tokens ?? u.output_tokens,
    reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens,
    totalTokens: u.total_tokens };
  return Object.values(out).some(v => typeof v === 'number') ? out : undefined;
}
export function finishReasonOf(v: any): StopReason {
  return STOP_REASON_MAP[String(v ?? '')] ?? (v ? 'other' : 'stop');
}

/** 从 SSE delta 抽事件（含 reasoning 增量、usage 独立帧、meta） */
/** 部分网关（Gemini 兼容形态）把思考内容放在 reasoning_details 数组里，逐项抽 text */
export function reasoningTextOf(v: unknown): string | undefined {
  if (typeof v === 'string') return v || undefined;
  if (Array.isArray(v)) {
    const s = v.map(x => typeof x === 'string' ? x
      : (x && typeof x === 'object' ? String((x as any).text ?? '') : '')).join('');
    return s || undefined;
  }
  return undefined;
}

export function deltaToEvents(chunk: any): StreamEvent[] {
  const ev: StreamEvent[] = [];
  const choice = chunk?.choices?.[0];
  const d = choice?.delta ?? {};
  if (typeof d.content === 'string' && d.content) ev.push({ type: 'text-delta', text: d.content });
  const reasoning = reasoningTextOf(d.reasoning_content ?? d.reasoning_details ?? d.reasoning);
  if (reasoning) ev.push({ type: 'reasoning-delta', text: reasoning });
  if (Array.isArray(d.tool_calls)) for (const tc of d.tool_calls)
    ev.push({ type: 'tool-call-delta', index: Number(tc?.index ?? 0), id: tc?.id,
      name: tc?.function?.name, argumentsChunk: tc?.function?.arguments });
  const usage = toWireUsage(chunk?.usage);
  if (usage) ev.push({ type: 'usage', usage });
  if (choice?.finish_reason) ev.push({ type: 'finish', stopReason: finishReasonOf(choice.finish_reason) });
  return ev;
}

/**
 * 与 src/tools.ts 的实现逐项对齐的真实参数 schema。
 * 之前是空壳 `{properties:{}, additionalProperties:true}` —— 模型看不到参数名，
 * 只能靠提示词猜，接真实端点时会把 `pattern`/`path`/`command` 发错。
 * 每个工具的参数键、必填项、类型与 tools.ts 的 input 用法一致。
 */
const S = (type: string, description: string) => ({ type, description });
const obj = (properties: Record<string, unknown>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false });
export const TOOL_SCHEMAS: Record<string, { description: string; parameters: Record<string, unknown> }> = {
  grep: { description: 'Search repository content with ripgrep (returns path:line:text)',
    parameters: obj({ pattern: S('string', 'Regex/text pattern to search for'),
      path: S('string', 'File or directory to search (default: .)') }, ['pattern']) },
  glob: { description: 'List repository files matching a glob pattern',
    parameters: obj({ pattern: S('string', 'Glob pattern (default: **/*)') }) },
  read: { description: 'Read a file with line numbers',
    parameters: obj({ path: S('string', 'Path to read'),
      offset: S('number', 'First line (default 1)'), limit: S('number', 'Max lines (default 2000)') }, ['path']) },
  edit: { description: 'Replace an exact substring in a file',
    parameters: obj({ path: S('string', 'Path to edit'), old: S('string', 'Exact text to replace'),
      new: S('string', 'Replacement text') }, ['path', 'old', 'new']) },
  write: { description: 'Write content to a file',
    parameters: obj({ path: S('string', 'Path to write'), content: S('string', 'Full file content') },
      ['path', 'content']) },
  shell: { description: 'Run a shell command in the workspace',
    parameters: obj({ command: S('string', 'Command to run') }, ['command']) },
  patch: { description: 'Apply multiple exact-string edits across files',
    parameters: obj({ changes: { type: 'array', description: 'Edits to apply',
      items: { type: 'object', properties: { path: S('string', 'File'), old: S('string', 'Exact text'),
        new: S('string', 'Replacement') }, required: ['path', 'old', 'new'] } } }, ['changes']) },
  webfetch: { description: 'Fetch a URL (requires network access)',
    parameters: obj({ url: S('string', 'URL') }, ['url']) },
  websearch: { description: 'Web search (requires network access)',
    parameters: obj({ query: S('string', 'Search query') }, ['query']) },
  question: { description: 'Ask the user a question',
    parameters: obj({ question: S('string', 'Question text') }, ['question']) },
  skill: { description: 'Load a skill document from .opencode/skills',
    parameters: obj({ id: S('string', 'Skill id') }, ['id']) },
  task: { description: 'Run a restricted subagent tool (read/grep/glob only)',
    parameters: obj({ tool: S('string', 'One of read|grep|glob (default grep)'),
      input: S('object', 'Arguments forwarded to the sub-tool') }) },
  verify: { description: 'Run project verification commands',
    parameters: obj({ commands: { type: 'array', description: 'lint|typecheck|test|compiler',
      items: { type: 'string' } } }) },
  filesearch_fallback: { description: 'ignore-aware file listing when the code index is unavailable',
    parameters: obj({ query: S('string', 'Filename substring filter') }) },
};

/** 给 loop.ts 的旧端口用的工具 schema：把工具名列表变成标准 tools 声明 */
export function specsForNames(names: string[]): ToolSpec[] {
  return names.map(name => {
    const s = TOOL_SCHEMAS[name];
    return s ? { name, description: s.description, parameters: s.parameters }
      : { name, description: `Run the ${name} tool`,
          parameters: { type: 'object', properties: {}, additionalProperties: true } };
  });
}
/** 上下文成本分母：标准 tools 声明的 JSON 字符数（cc 式可计量） */
export function toolSchemaChars(names: string[]): number {
  return JSON.stringify(toWireTools(specsForNames(names)) ?? []).length;
}
