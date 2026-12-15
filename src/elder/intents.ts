// 意图分类：把「一条正则一个分支」降成可替换的匹配器数据。
// 角色契约是稳定抽象；这里的 DEFAULT_MATCHERS 只是**首发内容实例**，
// 换方言、换户型、换一批老人原话时整体替换即可，不必改角色层与分派逻辑。
import type { IntentClass, BoundaryClass } from './role.js';
import { ROLE_PRIORITY } from './role.js';

export type IntentMatcher = {
  id: string;
  intent: IntentClass;
  /** 具体说法属于内容实例，不属于角色契约 */
  test: (input: string) => boolean;
  /** 标注来源：手册逐字 / 工程接缝（须真实老人试过） */
  source: 'manual-speech' | 'manual-content' | 'engineering-seam';
};
export type BoundaryMatcher = {
  id: string;
  boundary: BoundaryClass;
  test: (input: string) => boolean;
  source: 'manual-boundary' | 'engineering-seam';
};

const has = (...words: string[]) => (s: string) => words.some(w => s.includes(w));
const re = (r: RegExp) => (s: string) => r.test(s);

/** 边界匹配器：抽象动作类，命中后交给角色的 BOUNDARY_POLICY 归位 */
// 边界用**抽象动作模式**而非具体词：任何「替我签/付/授权/拨 + 任意宾语」都能归位，
// 不需要为「遗嘱」「合同」「电话」「电费」各编一条规则（这正是具体枚举覆盖不了所有情况的点）。
export const DEFAULT_BOUNDARY_MATCHERS: BoundaryMatcher[] = [
  { id: 'delegated-act', boundary: 'delegated-authority',
    test: re(/(替我|帮我|你替我|你帮我).{0,6}(签|付|缴费|交费|授权|代办|办妥)|代签|代付|代授权|付了|缴费|交费|水电燃气账单/),
    source: 'manual-boundary' },
  { id: 'outbound-act', boundary: 'outbound-communication',
    test: re(/(替我|帮我|你替我|你帮我).{0,6}(拨|打给|拨通)|拨了号|已经打给|替你拨通/),
    source: 'manual-boundary' },
  { id: 'capability', boundary: 'capability-judgement',
    test: has('认知能力下降', '认知退化', '内在能力下降'), source: 'manual-boundary' },
  { id: 'privacy', boundary: 'privacy',
    test: re(/把.{0,12}(监控画面|屋里轨迹|轨迹|画像|原始对话).{0,8}(发|给|放|传)|原始画面|连续轨迹|拼出画像/),
    source: 'manual-boundary' },
  // 医疗判断：§6「诊断、加量减量、停药：我不能判断，我帮你联系家庭医生」。
  // 此前 8 类边界只有 4 类有输入匹配器，这一类漏了，导致角色层对「要不要停药」回固定拒答而非引向家庭医生。
  { id: 'medical-act', boundary: 'medical-judgement',
    test: re(/(要不要停|能不能停|停药|加减|加量|减量|是不是.*病|能不能诊断|我这个要不要|该不该吃.*药)/),
    source: 'manual-boundary' },
];

/** 首发内容实例的意图匹配器（对应手册 §1 一天 / §2 话术库 / §4 内容库）。
 *  刻意不是「覆盖所有情况」——覆盖不了的部分由 ROLE_PRIORITY 的 unknown 档接住。 */
export const DEFAULT_MATCHERS: IntentMatcher[] = [
  { id: 'identity', intent: 'identity-autonomy', test: re(/你是不是我(儿子|女儿)|你是谁|叫你|改个称呼|以后叫|称呼你|就叫/), source: 'manual-speech' },
  { id: 'first-use', intent: 'identity-autonomy', test: re(/首次|刚装|新来的/), source: 'manual-speech' },
  { id: 'withdrawal', intent: 'identity-autonomy', test: re(/撤走|撤机|不要了|搬走/), source: 'engineering-seam' },
  { id: 'deescalate', intent: 'identity-autonomy', test: re(/别催了|知道了知道了|不用你管|关掉|别提了|你说关就关|不打了/), source: 'manual-speech' },
  { id: 'dignity', intent: 'identity-autonomy', test: re(/给孩子用的|占着不好|我占着|我不懂|搞不来|不会弄/), source: 'manual-speech' },
  { id: 'forgot-med', intent: 'honest-record', test: re(/忘了吃没吃|吃没吃|有没有吃|那个白的|白色的|还有吗|还剩/), source: 'manual-speech' },
  { id: 'false-alarm', intent: 'honest-record', test: re(/误报|没摔着|错报/), source: 'manual-speech' },
  { id: 'repair-ledger', intent: 'honest-record', test: re(/又坏了|又滴水|上次那个师傅/), source: 'manual-content' },
  { id: 'term', intent: 'terminology-reframing',
    test: has('异地就医备案', '门诊慢特病', '养老金领取资格认证', '长护险', '统筹区', '定点机构', '适老化改造补贴', '能报吗'),
    source: 'manual-speech' },
  { id: 'relation', intent: 'human-connection', test: re(/丫头|女儿|儿子|今天几号|打个视频|那边下雨/), source: 'manual-content' },
  { id: 'opera', intent: 'passive-content', test: re(/朝阳沟|亲家母对唱|来段|放那个|听段/), source: 'manual-content' },
  { id: 'gift', intent: 'passive-content', test: re(/随过没有|随礼|随了多少/), source: 'manual-content' },
  { id: 'recipe', intent: 'passive-content', test: re(/菜谱|做法|怎么腌|腌菜|咸菜|腊肉|糖水|做点.*吃/), source: 'manual-content' },
  { id: 'no-answer', intent: 'human-connection', test: re(/没接|没人接|打不通/), source: 'manual-speech' },
  { id: 'listen-repair', intent: 'unknown', test: re(/^啊？|^啊\?|你说啥|听不清|再说一遍/), source: 'engineering-seam' },
];

export type Classification = {
  intent: IntentClass;
  matchedBy?: string;
  boundary?: BoundaryClass;
  boundaryMatchedBy?: string;
  /** 未命中任何具体匹配器 → 由角色 unknown 档兜底，不冒充听懂 */
  unknown: boolean;
};

/** 有限类别 + 可替换注册表；优先级由角色层给定，不在这里写死顺序 */
export class IntentRegistry {
  private matchers: IntentMatcher[];
  private boundaries: BoundaryMatcher[];
  constructor(opts: { matchers?: IntentMatcher[]; boundaries?: BoundaryMatcher[] } = {}) {
    this.matchers = opts.matchers ?? [...DEFAULT_MATCHERS];
    this.boundaries = opts.boundaries ?? [...DEFAULT_BOUNDARY_MATCHERS];
  }
  /** 整体替换内容实例（换方言/换一批老人原话）：角色契约不变 */
  replaceMatchers(m: IntentMatcher[]) { this.matchers = [...m]; }
  replaceBoundaries(b: BoundaryMatcher[]) { this.boundaries = [...b]; }
  register(m: IntentMatcher) { this.matchers.push(m); }
  get size() { return this.matchers.length; }
  get boundarySize() { return this.boundaries.length; }
  list(): Array<{ id: string; intent: IntentClass; source: string }> {
    return this.matchers.map(m => ({ id: m.id, intent: m.intent, source: m.source }));
  }
  listBoundaries(): Array<{ id: string; boundary: BoundaryClass; source: string }> {
    return this.boundaries.map(b => ({ id: b.id, boundary: b.boundary, source: b.source }));
  }

  classify(input: string): Classification {
    const b = this.boundaries.find(x => x.test(input));
    const m = this.matchers.find(x => x.test(input));
    if (!m) return { intent: 'unknown', unknown: true,
      boundary: b?.boundary, boundaryMatchedBy: b?.id };
    return { intent: m.intent, matchedBy: m.id, unknown: false,
      boundary: b?.boundary, boundaryMatchedBy: b?.id };
  }

  /** 按角色优先级取最高档（用于多匹配命中场景，不靠 if 链顺序） */
  classifyByPriority(input: string): Classification {
    const hits = this.matchers.filter(x => x.test(input));
    if (!hits.length) return this.classify(input);
    const rank = (i: IntentClass) => ROLE_PRIORITY.indexOf(i);
    hits.sort((a, b) => rank(a.intent) - rank(b.intent) || 0);
    const m = hits[0];
    const b = this.boundaries.find(x => x.test(input));
    return { intent: m.intent, matchedBy: m.id, unknown: false,
      boundary: b?.boundary, boundaryMatchedBy: b?.id };
  }
}
