// 会话状态文件（--state-file）：只存 ElderSession 的结构化快照（计数 / 时间戳 / 账本记录），
// 不存对话原文与回复原文；损坏或版本不符时按新会话处理，不阻断说话。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ElderSession, type ElderSessionSnapshot, type ElderMemorySink } from './session.js';

export function loadSessionSnapshot(file: string): ElderSessionSnapshot | undefined {
  const target = path.resolve(file);
  if (!existsSync(target)) return undefined;
  try {
    const raw = JSON.parse(readFileSync(target, 'utf8'));
    return raw && raw.version === 1 && typeof raw === 'object'
      ? raw as ElderSessionSnapshot : undefined;
  } catch { return undefined; }
}

export function saveSessionSnapshot(file: string, snap: ElderSessionSnapshot): void {
  const target = path.resolve(file);
  const dir = path.dirname(target);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(snap, null, 2), 'utf8');
  renameSync(tmp, target);
}

export function openSession(file?: string, sink?: ElderMemorySink): ElderSession {
  const s = new ElderSession(sink ? { sink } : {});
  if (file) s.restore(loadSessionSnapshot(file));
  return s;
}

export function persistSession(s: ElderSession, file?: string): void {
  if (file) saveSessionSnapshot(file, s.snapshot());
}
