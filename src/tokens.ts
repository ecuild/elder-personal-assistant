// token 粗估（仅用于压缩阈值与检索预算，不用于计费）：
// 拉丁字符约 4 字符 ≈ 1 token；CJK 字符约 1 字 ≈ 1 token，避免中文被 chars/4 低估 4 倍。
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

export function isCjkChar(ch: string): boolean { return CJK.test(ch); }
export function hasCjk(s: string): boolean { return CJK.test(s); }

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (CJK.test(ch)) cjk++;
    else other++;
  }
  return cjk + Math.ceil(other / 4);
}
