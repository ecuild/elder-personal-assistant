// ripgrep 解析：优先用随包分发的 @vscode/ripgrep 二进制（跨平台自包含），
// 缺失时回退到系统 PATH 里的 rg。避免"机器上没装 rg 就让 glob/grep 功能整体失效"。
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);

let cached: string | undefined;

/** 返回可执行的 rg 路径：优先随包二进制，其次系统 rg（找不到时返回 'rg' 交由调用方报错） */
export function rgBinary(): string {
  if (cached) return cached;
  try {
    const resolve = require('@vscode/ripgrep');
    const bin = typeof resolve === 'function' ? resolve() : (resolve.rgPath ?? resolve);
    if (typeof bin === 'string' && fs.existsSync(bin)) return (cached = bin);
  } catch { /* 包未安装，走系统回退 */ }
  return (cached = 'rg');
}

/** 归一化 rg 输出路径：去 ./ 与 .\ 前缀、反斜杠转正斜杠，供 ignore 包与比较使用 */
export function normalizeRgPath(p: string): string {
  return p.replace(/^\.[/\\]/, '').replace(/\\/g, '/');
}
