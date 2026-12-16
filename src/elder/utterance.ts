// 说法收录诊断：把最终报告最硬的一条「别名是一等公民 / 说法收录优先于模型升级」做成运行时机制。
// 报告必问一题：「没听清」还是「没收录你的说法」——两个原因对应完全不同的钱（换模型 vs 收录别名与说法）。
// 本模块不新增话术条目、不升级模型，只做诊断路径与可替换的别名注册表。
import type { EvidenceLevel } from './types.js';
import { TRANSLATIONS } from './translate.js';

export type MissKind = 'matched' | 'not-collected' | 'not-understood';

/** 合成场景示例，非一手材料、不得当证据引用（与 REPORT_ALIGNMENT.sceneDeclaration 一致） */
export const DEMO_ALIASES: Record<string, string> = {
  '灶披间': '厨房',
  '白色的那粒': '氨氯地平（老人叫法，卡片与嘴里同一个叫法）',
};
export const DEMO_ALIAS_NOTE =
  '以上为报告合成场景里的叫法示例，仅用于跑通替换机制；不是真实老人语料，不得当证据引用';

/** 可整体替换的别名注册表：内容实例可换，机制不动 */
export class AliasRegistry {
  private map: Map<string, string>;
  /** 回流来源：seed / correction（仅 audit，不进老人内容） */
  private sources: Map<string, 'seed' | 'correction'>;
  readonly note = DEMO_ALIAS_NOTE;
  constructor(initial: Record<string, string> = DEMO_ALIASES) {
    this.map = new Map(Object.entries(initial));
    this.sources = new Map(Object.keys(initial).map(k => [k, 'seed' as const]));
  }
  register(alias: string, canonical: string, source: 'seed' | 'correction' = 'seed') {
    this.map.set(alias, canonical);
    this.sources.set(alias, source);
    return this;
  }
  resolve(input: string): { alias?: string; canonical?: string; resolved: boolean } {
    for (const [alias, canonical] of this.map)
      if (input.includes(alias)) return { alias, canonical, resolved: true };
    return { resolved: false };
  }
  /** 整体换一批方言/户型说法，机制与角色契约不动 */
  replaceAll(next: Record<string, string>) {
    this.map = new Map(Object.entries(next));
    this.sources = new Map(Object.keys(next).map(k => [k, 'seed' as const]));
    return this;
  }
  size() { return this.map.size; }
  list() { return Object.fromEntries(this.map); }
  sourceOf(alias: string): 'seed' | 'correction' | undefined { return this.sources.get(alias); }

  /** 术语翻译表里的书面说法：与别名表同源的一套老人词（只读投影，不另写一份） */
  knownWritten(): string[] { return TRANSLATIONS.map(t => t.written); }

  /**
   * v5 §8.5 回流半环：老人当场改系统听错的内容（"复诊"被听成"取药"）。
   * raw=听错的词、corrected=老人改对的词，两者都收录，避免下一户再犯同一个错。
   */
  recordCorrection(raw: string, corrected: string): Array<{ alias: string; source: 'correction' }> {
    const added: Array<{ alias: string; source: 'correction' }> = [];
    for (const [word, canonical] of [[raw, corrected], [corrected, corrected]] as const) {
      if (word && !this.map.has(word)) {
        this.register(word, canonical, 'correction');
        added.push({ alias: word, source: 'correction' });
      }
    }
    return added;
  }
}

/** 未收录说法的形态：不是发音差、不是模型不够大，是说法没被收录 */
const UNCOLLECTED_FORMS = ['那个', '电视里放过', '叫什么来着', '就那个', '上回那个', '放那个'];
/** 含糊/听不清的形态（口径保守：只在明确出现时判 not-understood） */
const UNCLEAR_FORMS = ['嗯……啊', '听不清', '含含糊糊', '啊？啊？'];

export function classifyMiss(input: string, registry = new AliasRegistry()):
  { kind: MissKind; alias?: string; canonical?: string; reason: string } {
  const r = registry.resolve(input);
  if (r.resolved) return { kind: 'matched', alias: r.alias, canonical: r.canonical,
    reason: '命中别名表：他的词进得了系统' };
  if (UNCLEAR_FORMS.some(f => input.includes(f)))
    return { kind: 'not-understood', reason: '语音前端/听不清形态；不排除模型，但先别急着换模型' };
  if (UNCOLLECTED_FORMS.some(f => input.includes(f)))
    return { kind: 'not-collected', reason: '说法没被收录；投入顺序是先补说法与别名，再考虑模型' };
  return { kind: 'not-collected',
    reason: '默认按「说法未收录」处理（报告判定：不是发音差、不是模型不够大）' };
}

/** 换手路径：第三次换手是**等价路径不是失败降级**；「请再说一遍」累计三次才是内容事故 */
export type Handoff = {
  attempt: number;
  mode: 'closed-options' | 'big-card-or-button' | 'manual-handoff';
  instruction: string;
  equivalentPath: boolean;
  closedIntent?: boolean;
  slots?: number;
  incident: 'three_repeats' | null;
};

export function handoffPlan(attempt: number): Handoff {
  if (attempt <= 1) return { attempt, mode: 'closed-options',
    instruction: '二次切封闭选项（如「是沪剧，还是越剧？」）',
    equivalentPath: false, closedIntent: true, slots: 2, incident: null };
  if (attempt === 2) return { attempt, mode: 'big-card-or-button',
    instruction: '第三次换大字卡片或物理按键：等价路径，不是失败降级',
    equivalentPath: true, incident: null };
  return { attempt, mode: 'manual-handoff',
    instruction: '连续三次「请再说一遍」= 内容事故；回退当周改动，不再让老人重复',
    equivalentPath: true, incident: 'three_repeats' };
}

/** 收录运营：季度 + 每次点动失败复盘（v4 给运营目录加的行），真机流程未跑过 */
export const COLLECTION_CYCLE = {
  cycle: '季度 + 每次点动失败复盘',
  owner: '内容运营 + DPO（方言采集单独同意）',
  unresolved: '她新冒出一个叫法、或修水龙头的李师傅换成王师傅，谁在多久内录进去？真机流程没跑过',
  level: 'open-item' as EvidenceLevel,
};

export const UTTERANCE_RULING = {
  priority: '先补说法与别名，再考虑模型',
  notA: '不是发音差、不是模型不够大',
  basis: '央广网田野「小丽你给我唱首歌」无反应；Home Assistant 官方「用自定义句子补，而不是指望本地模型听懂所有口语」；Speech-to-Phrase 只认封闭子集',
  level: 'industry-observation' as EvidenceLevel,
};
