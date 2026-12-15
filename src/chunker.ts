// 真实 tree-sitter 节点分块（web-tree-sitter + tree-sitter-wasms 预编译 grammar）
// 官方：按语言与 tree-sitter 节点分块，解析失败走安全 fallback。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Parser, Language } from 'web-tree-sitter';
import type { Chunk } from './code_index.js';

const PKG = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const GRAMMAR_DIR = path.join(PKG, 'node_modules', 'tree-sitter-wasms', 'out');
const CORE_WASM = path.join(PKG, 'node_modules', 'web-tree-sitter', 'tree-sitter.wasm');

const LANG_BY_EXT: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'javascript',
  '.mjs': 'javascript', '.cjs': 'javascript', '.py': 'python', '.go': 'go',
  '.rs': 'rust', '.java': 'java', '.c': 'c', '.h': 'c', '.cpp': 'cpp',
  '.cs': 'c_sharp', '.rb': 'ruby', '.php': 'php', '.json': 'json',
  '.bash': 'bash', '.sh': 'bash', '.html': 'html', '.css': 'css',
  '.kt': 'kotlin', '.lua': 'lua', '.dart': 'dart', '.ex': 'elixir',
};

let initialized = false;
const langCache = new Map<string, Language | undefined>();

export async function initTreeSitter(): Promise<void> {
  if (initialized) return;
  await Parser.init({ locateFile: () => CORE_WASM });
  initialized = true;
}

async function languageFor(ext: string): Promise<Language | undefined> {
  const name = LANG_BY_EXT[ext];
  if (!name) return undefined;
  if (langCache.has(name)) return langCache.get(name);
  const wasm = path.join(GRAMMAR_DIR, `tree-sitter-${name}.wasm`);
  if (!fs.existsSync(wasm)) { langCache.set(name, undefined); return undefined; }
  try { const l = await Language.load(wasm); langCache.set(name, l); return l; }
  catch { langCache.set(name, undefined); return undefined; }  // 解析失败 → 安全 fallback
}

/** 顶层声明节点切成 chunk；节点过大时按行再切（贴合 token budget 前的形状） */
const DECL_TYPES = new Set([
  'function_declaration', 'function_definition', 'class_declaration', 'class_definition',
  'method_definition', 'interface_declaration', 'type_alias_declaration', 'export_statement',
  'lexical_declaration', 'variable_declaration', 'struct_item', 'impl_item', 'enum_item',
  'trait_item', 'mod_item', 'decorated_definition', 'rule_spec',
]);

export async function chunkFile(filePath: string, content: string,
                                maxLinesPerChunk = 60): Promise<Chunk[]> {
  const ext = path.extname(filePath).toLowerCase();
  const lang = await languageFor(ext);
  const lines = content.split('\n');
  const build = (startLine: number, endLine: number, symbol?: string, nodeType?: string): Chunk => ({
    chunkId: `${filePath}:${startLine}-${endLine}`, path: filePath, lang: LANG_BY_EXT[ext],
    startLine, endLine, content: lines.slice(startLine - 1, endLine).join('\n'),
    symbol, nodeType,
  });
  if (!lang) return fallback(filePath, content, maxLinesPerChunk, build);  // grammar 缺失/加载失败

  const parser = new Parser(); parser.setLanguage(lang);
  let tree: ReturnType<Parser['parse']> | null = null;
  try { tree = parser.parse(content); } catch { return fallback(filePath, content, maxLinesPerChunk, build); }
  if (!tree) return fallback(filePath, content, maxLinesPerChunk, build);
  const nodes = tree.rootNode.namedChildren.filter((n): n is NonNullable<typeof n> => !!n && DECL_TYPES.has(n.type));
  if (nodes.length === 0) return fallback(filePath, content, maxLinesPerChunk, build);

  const out: Chunk[] = [];
  for (const n of nodes) {
    const start = n.startPosition.row + 1, end = n.endPosition.row + 1;
    const nameNode = (n.namedChildren ?? []).find((c: any) => !!c &&
      (c.type === 'identifier' || c.type === 'type_identifier' || c.type === 'name' || c.type === 'property_identifier'));
    const symbol = nameNode?.text;
    if (end - start + 1 > maxLinesPerChunk) {
      for (let s = start; s <= end; s += maxLinesPerChunk)
        out.push(build(s, Math.min(end, s + maxLinesPerChunk - 1), symbol, n.type));
    } else out.push(build(start, end, symbol, n.type));
  }
  // 顶层间隙（import、注释等）补成无符号 chunk
  let cursor = 1;
  for (const n of nodes) {
    const s = n.startPosition.row + 1;
    if (s > cursor) out.push(build(cursor, s - 1));
    cursor = Math.max(cursor, n.endPosition.row + 2);
  }
  if (cursor <= lines.length) out.push(build(cursor, lines.length));
  return out.sort((a, b) => a.startLine - b.startLine);
}

function fallback(filePath: string, content: string, max: number,
                  build: (s: number, e: number, sym?: string, nt?: string) => Chunk): Chunk[] {
  const lines = content.split('\n');
  const out: Chunk[] = [];
  for (let s = 1; s <= lines.length; s += max)
    out.push(build(s, Math.min(lines.length, s + max - 1), undefined, 'fallback_lines'));
  return out;
}
