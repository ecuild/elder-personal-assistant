// SSE 字节流：按字节累积、残行保留、UTF-8 跨帧、双终止条件、畸形帧不抛异常。
// 对齐 Codex spawn_response_stream / chat_completions.rs 的「无 [DONE] 关闭流」处理。
// 关键修复：dataLines/eventName 必须是实例状态，跨 push 保留（event 与 data 分帧、多行 data 跨帧）。
export type SSEFrame = { kind: 'data'; value: string } | { kind: 'done' }
  | { kind: 'terminal'; event: string; value: string }
  | { kind: 'malformed'; value: string } | { kind: 'heartbeat' };

export class SSEParser {
  private decoder = new TextDecoder();
  private buf = '';
  private dataLines: string[] = [];
  private eventName = '';
  private finished = false;

  private flush(): SSEFrame[] {
    if (!this.dataLines.length) {
      const out: SSEFrame[] = this.eventName ? [{ kind: 'heartbeat' }] : [];
      this.dataLines = []; this.eventName = '';
      return out;
    }
    const v = this.dataLines.join('\n').replace(/\r$/, '');
    const ev = this.eventName;
    this.dataLines = []; this.eventName = '';
    if (v.trim() === '[DONE]') { this.finished = true; return [{ kind: 'done' }]; }
    if (ev && /completed|failed|incomplete|error/i.test(ev))
      return [{ kind: 'terminal', event: ev, value: v }];
    return [{ kind: 'data', value: v }];
  }

  push(chunk: Uint8Array | string): SSEFrame[] {
    if (this.finished) return [];
    this.buf += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true });
    const lines = this.buf.split('\n');
    this.buf = lines.pop() ?? '';       // 末位残行留给下一帧
    const out: SSEFrame[] = [];
    for (const line of lines) {
      const l = line.replace(/\r$/, '');
      if (l === '') { out.push(...this.flush()); continue; }
      if (l.startsWith(':')) continue;                  // 注释/心跳
      const colon = l.indexOf(':');
      const field = colon < 0 ? l : l.slice(0, colon);
      const value = colon < 0 ? '' : l.slice(colon + 1).replace(/^ /, '');
      if (field === 'data') this.dataLines.push(value);
      else if (field === 'event') this.eventName = value;
      // id / retry 忽略
    }
    return out;
  }

  /** 流被对端关闭：末行可能没有换行，且最后一条事件可能没有空行分隔 → 强制 flush */
  end(): SSEFrame[] {
    const out: SSEFrame[] = [];
    const rest = this.buf; this.buf = '';   // 先取出，避免 push 里 this.buf += 造成重复拼接
    if (rest.trim()) out.push(...this.push(rest + '\n'));
    out.push(...this.flush());          // 补最后一条未分隔事件
    return out;
  }
  get isFinished() { return this.finished; }
}

export type ParsedSSEEvent =
  | { type: 'chunk'; value: any }
  | { type: 'done'; reason: string }
  | { type: 'malformed'; value: string }
  | { type: 'terminal'; event: string; value: string };

/** 从字节流产出解析后的 JSON 帧；畸形 JSON 记为 malformed-response 而不中断流 */
export async function* parseSSEStream(body: AsyncIterable<Uint8Array | string>):
  AsyncGenerator<ParsedSSEEvent> {
  const parser = new SSEParser();
  const emit = function* (frames: SSEFrame[]): Generator<ParsedSSEEvent> {
    for (const f of frames) {
      if (f.kind === 'data') {
        try { yield { type: 'chunk', value: JSON.parse(f.value) }; }
        catch { yield { type: 'malformed', value: f.value }; }
      } else if (f.kind === 'done') yield { type: 'done', reason: '[DONE]' };
      else if (f.kind === 'terminal') yield { type: 'terminal', event: f.event, value: f.value };
    }
  };
  for await (const raw of body) {
    yield* emit(parser.push(raw));
    if (parser.isFinished) return;
  }
  yield* emit(parser.end());
  if (parser.isFinished) return;
  // Codex 社区修复明确处理「无 [DONE] 关闭流」：正常收尾，不报错
  yield { type: 'done', reason: 'stream-closed-without-DONE' };
}
