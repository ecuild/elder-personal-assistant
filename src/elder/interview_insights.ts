// 真实老人访谈思想主旨：把 G2 九组质性材料与 v5 老人原话表里"真实老人说过的话/做过的事"
// 提炼成可查询、可门控、可审计的一等资产。这是项目一直缺的一手用户声音层。
//
// 定位（与 insight.ts 分工）：
// - insight.ts 归档的是《最终报告》给的边界与证据等级纪律（读的是二手结论）；
// - 本模块登记的是老人**原话与行为本身**，以及从中提炼的态度主旨，并逐条指向已有话术/规则的落点。
// 不改分派、不加话术、不加内容包、不放宽门禁——只补"这句话为什么是硬规则"的可追溯证据链。
//
// 铁律（写进结构，不靠自觉遵守）：
// 1. 二手质性/媒体个案不是自家一手，substituteSelfInterview 一律 false 或部分，不得冒充；
// 2. 媒体个案/单城问卷不推普及率，limit 字段逐条标注；
// 3. 任何把二手声音说成"自家访谈/已证实/普遍如此/全国基线/疗效"的调用，由 guardInterviewClaim 拒绝；
// 4. G2 点名的五项"仍补不上"缺口登记为 NOT_CLAIMABLE，系统内不可代填。
import type { EvidenceLevel } from './types.js';
import { EVIDENCE_CUTOFF } from './types.js';

export type InterviewSource = {
  /** I1..I9，与 G2 补证分析九组材料一一对应 */
  id: string;
  label: string;
  /** 样本与方法（逐字取材料，不夸大） */
  method: string;
  level: EvidenceLevel;
  /** 能否替代自家一手访谈：全部为 false 或"部分" */
  substituteSelfInterview: boolean;
  /** 真实老人原话/行为，逐字保留，不改写成"更顺口" */
  quotes: string[];
  /** 从原话提炼出的思想主旨（拒绝把推断当成老人原话） */
  gists: string[];
  /** 落到已有模块的锚点标签：module.symbol 或 speech:<id>，测试层校验真实存在 */
  landings: string[];
  /** 限定：个案/单城/选择偏差/不推普及率 */
  limit: string;
  sourceUrl?: string;
};

/**
 * 九组材料。原话逐字取自《横向缺口补证考据分析》G2 表与其脚注[7]-[11]、
 * 《老年人低强度陪伴_深度研究》第三节。证据截点 2026-12-14。
 */
export const INTERVIEW_SOURCES: InterviewSource[] = [
  {
    id: 'I1', label: '申琦团队（复旦）：代际挤占效应',
    method: '访谈 100 多位老人 + 覆盖城乡千名老人外观偏好调查（质性+问卷）',
    level: 'academic', substituteSelfInterview: false,
    quotes: [
      '手机是孩子给的，应该让孩子先用',
      '技术是男人的东西，我搞不懂，应该让家里男人先用',
      '算算走失多年的儿子在哪儿',
      '山东独居老人一年给机器人织帽做衣当孩子养',
    ],
    gists: [
      '低使用率里有"不敢占用/不愿占用"成分，不是纯"不好用"',
      '老人会自发把设备归属给孩子、给"家里的男人"，需要被明确告知"这是给你用的"',
      '老人会自发拟人化、把机器人当倾诉对象，不排斥拟人本身',
    ],
    landings: ['speech:not-for-me', 'speech:cannot-do', 'speech:identity'],
    limit: '质性样本偏小、有选择偏差；把结构判断从推断升为有质性支撑，不推普及率',
    sourceUrl: 'https://www.chinanews.com.cn/cj/2025/12-11/10531358.shtml',
  },
  {
    id: 'I2', label: '谢立黎团队（人大）：LOVOT 随机对照实验',
    method: '随机对照实验（RCT），养老机构，情感陪伴机器人',
    level: 'academic', substituteSelfInterview: false,
    quotes: [
      '能够有效缓解老年人的孤独感',
      '对抑郁风险的改善虽然并非立竿见影，但在干预结束一个月后效果明显',
    ],
    gists: [
      '效果有时滞，不承诺"治抑郁"',
      '机制是降低门槛、改善安全感与情感联接，不是把"陪伴感受"做成优化目标',
    ],
    landings: ['companion.NO_EFFICACY_CLAIMS', 'cohorts.EFFECT_EXPECTATION', 'metrics.NO_KPI'],
    limit: '样本与效果量未公开、机构场景，非居家实体机器人；不外推到活力老人与失能老人互推',
  },
  {
    id: 'I3', label: '武宜金、张泉团队：《The Gerontologist》半结构式访谈',
    method: '半结构式访谈 + 主题分析（GSA 会刊，SSCI/SCI 一区）',
    level: 'academic', substituteSelfInterview: false,
    quotes: [
      '并非只将 AI 聊天机器人视为信息查询工具',
      '赋予其类似人类的陪伴者、支持型教师、专业咨询顾问、日常生活助手和娱乐活动促进者多重关系角色',
    ],
    gists: [
      '老人不排斥拟人，会主动赋予机器人关系角色',
      '机器人被期待为"服务导向、更像人"，支持把定位写成连接促成器',
    ],
    landings: ['speech.FORBIDDEN_EMOTION', 'speech:identity', 'companion.NO_LONELINESS_KPI'],
    limit: '对象是 AI 聊天机器人非实体机器人、"经常使用者"有选择偏差；只支撑"不排斥拟人"，不支撑疗效',
  },
  {
    id: 'I4', label: '央广网"小丽"田野',
    method: '媒体田野（养老社区+家庭），个位数家庭',
    level: 'media-case', substituteSelfInterview: false,
    quotes: [
      '小丽不会走的',
      '是宝盖头的它',
      '小丽你给我唱首歌（无反应），只认"小丽我想听歌"',
    ],
    gists: [
      '老人自发拟人化、用"它"而非"他/她"，系统不得反过来冒充亲属',
      '意图覆盖=听不懂：同一意图换说法就失效，说法收录优先于模型升级',
    ],
    landings: ['speech:repeat-1', 'utterance.classifyMiss', 'speech:identity'],
    limit: '个案，不推普及率；自发拟人化与意图覆盖是承重质性线索，非效果证据',
    sourceUrl: 'https://news.cnr.cn/native/gd/20260316/t20260316_527553005.shtml',
  },
  {
    id: 'I5', label: '老年大学发展状况调查报告',
    method: '中国老龄科学研究中心+中国老年大学协会调查报告',
    level: 'authoritative', substituteSelfInterview: false,
    quotes: [
      '传统舞蹈、书法、声乐课程占比超 80%',
      '学员提得最多的是"交朋友""学知识"',
      '一课难求',
    ],
    gists: [
      '老年大学的产出是"交朋友"，社交是既有供给强项',
      '书法等线下课程更受欢迎，机器人内容侧投入应"够用即可"',
    ],
    landings: ['content.STOP_PROACTIVE', 'evidence.INCUMBENT_CONCLUSION'],
    limit: '权威行业调查，非用户对自己一手使用的陈述；机构形态下内容资产整体失效',
  },
  {
    id: 'I6', label: '温州老年体育调研',
    method: '3271 份老年居民有效问卷 + 58 份四级管理层问卷',
    level: 'academic', substituteSelfInterview: false,
    quotes: [
      '健步走 66.78%（2141 人）领先',
      '每周 3 次以上合计 65.18%',
      '场所高度依赖公园广场，家中锻炼为补充',
    ],
    gists: [
      '广场舞/太极主场景在公园，65% 在公共空间结伴',
      '跟练类内容在公园已被充分供给，机器人不是主场景',
    ],
    landings: ['content.STOP_PROACTIVE'],
    limit: '温州单城，不做全国人口参数；是"主场景在公园"最硬的证据但仍非一手自家访谈',
    sourceUrl: 'https://www.66wz.com/wendu/system/2026/12/04/105884052.shtml',
  },
  {
    id: 'I7', label: '新华社"小鲸鱼"/89 岁学 DeepSeek',
    method: '媒体个案（新华社报道 + 虹口福利院 89 岁老人个案）',
    level: 'media-case', substituteSelfInterview: false,
    quotes: [
      '把 DeepSeek 按图标叫"小鲸鱼"',
      '几天学会基本操作',
    ],
    gists: [
      '障碍在术语命名而非概念理解能力',
      '用老人已有的生活词重新命名，不是降低信息密度',
    ],
    landings: ['translate.FIXED_TAIL', 'translate.translationFor'],
    limit: '个案，不推普及率；支撑术语映射方向，不支持概念能力画像断言',
  },
  {
    id: 'I8', label: '澎湃周慧兰家：被监视感与绕过行为',
    method: '媒体采访（单个家庭）',
    level: 'media-case', substituteSelfInterview: false,
    quotes: [
      '夜里翻身/起夜机器人上前打招呼、久坐反复推运动提醒→"时刻被监视的感觉"',
      '为省电费关路由器→女儿数日收不到数据',
    ],
    gists: [
      '反复推运动、夜间上前打招呼会被体验为"被监视"',
      '失联可能是老人主动绕过，联系状态要看得见但不能常态化展示',
    ],
    landings: ['scope.NIGHT_RULES', 'speech:stop-nagging', 'family.OFFLINE_VISIBILITY'],
    limit: '个案，不推普及率；是"被监视感/绕过行为"的承重质性线索',
  },
  {
    id: 'I9', label: '杭州陪护机"狼来了"',
    method: '评论文章引语（受访者未具名）',
    level: 'media-case', substituteSelfInterview: false,
    quotes: [
      '一天误报三四次……狼来了，到后来大家都不敢当真了',
      '设备大多只用来放戏曲、广播，有的进了储物间',
      '唤醒词差两字没反应、菜单套层',
    ],
    gists: [
      '误报会累积伤害信任，误报后必须补那句说明',
      '唤醒词容错、少套菜单是"点得动"的第一道门槛',
    ],
    landings: ['speech:false-alarm', 'hardrules.wakeWordMatch', 'metrics.CONTENT_INCIDENTS'],
    limit: '未具名、无型号规模，不推普及率；被规范"反对统一阈值"与个体化要求互证，可作设计第一原则',
  },
];

/**
 * 态度主旨：跨材料聚合出的"老人真正怎么想"，每条指向一个已有规则的落点。
 * 这是本模块的核心资产——把散落的原话变成可追溯的设计依据，而不是再写一套话术。
 */
export type AttitudeTheme = {
  id: string;
  /** 一句话主旨（思想而非原话，明确标注为提炼） */
  theme: string;
  from: string[];
  /** 最具代表性的一句真实原话 */
  quote: string;
  landing: string;
  /** 防误读纪律：这条主旨不能被用成什么 */
  discipline: string;
};

export const ATTITUDE_THEMES: AttitudeTheme[] = [
  {
    id: 'T1', theme: '低使用率含"不敢占用"，不是单纯"不好用"',
    from: ['I1'], quote: '手机是孩子给的，应该让孩子先用',
    landing: 'speech:not-for-me',
    discipline: '由此才有"这是给你用的，不是孩子让你帮忙看的"；不得反过来推论老人不需要设备',
  },
  {
    id: 'T2', theme: '老人自发拟人化，但系统不得主动冒充亲属',
    from: ['I1', 'I3', 'I4'], quote: '是宝盖头的它',
    landing: 'speech:identity',
    discipline: '老人把机器人当孩子养 ≠ 机器人可以自称儿子/老伴；身份触发式重申不可省',
  },
  {
    id: 'T3', theme: '意图覆盖不足=听不懂，说法收录优先于模型升级',
    from: ['I4', 'I9'], quote: '小丽你给我唱首歌（无反应），只认"小丽我想听歌"',
    landing: 'utterance.classifyMiss',
    discipline: '第一次原词复述、第二次换问法、第三次换手；不得连续三次"请再说一遍"',
  },
  {
    id: 'T4', theme: '反复主动会变成"被监视"，失联可能是主动绕过',
    from: ['I8'], quote: '时刻被监视的感觉',
    landing: 'scope.NIGHT_RULES',
    discipline: '运动提醒被动响应、联系状态仅失联阈值提示一次；不得常态化展示',
  },
  {
    id: 'T5', theme: '误报会累积伤害信任，误报后必须补那句话',
    from: ['I9'], quote: '狼来了，到后来大家都不敢当真了',
    landing: 'speech:false-alarm',
    discipline: '补说明但不承诺家里人回访；误报剂量—弃用拐点仍须自家测',
  },
  {
    id: 'T6', theme: '障碍在术语命名而非概念能力',
    from: ['I7'], quote: '把 DeepSeek 按图标叫"小鲸鱼"，几天学会基本操作',
    landing: 'translate.translationFor',
    discipline: '用生活词重新命名，不是降低信息密度；译文须带来源+valid_to，过期改口',
  },
  {
    id: 'T7', theme: '效果有时滞，不把"陪伴感受"当优化目标',
    from: ['I2', 'I3'], quote: '干预结束一个月后效果明显',
    landing: 'companion.NO_EFFICACY_CLAIMS',
    discipline: '只写"提供连接的机会"；不得写缓解孤独/改善抑郁、不得用时长或依恋 KPI',
  },
  {
    id: 'T8', theme: '社交与消遣是既有供给强项，内容侧够用即可',
    from: ['I5', 'I6'], quote: '学员提得最多的是"交朋友""学知识"',
    landing: 'content.STOP_PROACTIVE',
    discipline: '广场舞/太极跟练、约人、带孙辈等不主动推；不做达标考核与排名',
  },
];

/** 认知纠正：二手材料真正推翻的一条旧断言，单独登记以防回潮 */
export const INTERVIEW_CORRECTIONS = [
  {
    from: '低使用率 = 不好用',
    to: '低使用率含"不敢占用/不愿占用"成分',
    basis: 'I1 代际挤占效应',
    landing: 'speech:not-for-me',
    note: '把"不敢占用"误读成"不好用"会导致错的方向：换模型而不是先明确"这是给你用的"',
  },
  {
    from: '老人排斥拟人陪伴',
    to: '老人自发拟人化，禁的是依恋 KPI 不是依恋发生',
    basis: 'I1/I3/I4',
    landing: 'speech.FORBIDDEN_EMOTION',
    note: '支持删除"老人排斥拟人"旧断言，但不获得把机器人写成亲属的许可',
  },
] as const;

/**
 * 五项仍补不上、必须自家做的缺口（G2 §68）。登记为不可声称：
 * 二手质性材料已把"是什么"补厚，但"多少、多久、什么条件下"系统内不可代填。
 */
export const NOT_CLAIMABLE = [
  { id: 'N1', gap: '居家实体机器人（非 AI 聊天、非机构 LOVOT）真实使用—弃用—绕过纵向数据',
    reason: '九组材料无一是居家实体助理机器人的长期追踪' },
  { id: 'N2', gap: '方言/含糊表达的点动成功率基线',
    reason: '各材料只有"听不懂"定性，没有"一句话点得动"的比例',
    aligned: 'evidence.ONE_SHOT_BASELINE_GAP' },
  { id: 'N3', gap: '家属摘要里"情绪绕弯信号"老人是反感还是无所谓',
    reason: '耗材级缺口，现有质性材料完全没测',
    aligned: 'evidence.EMOTION_SIGNAL_GAP' },
  { id: 'N4', gap: '误报剂量—弃用拐点',
    reason: '只有"狼来了"引语，无剂量数据' },
  { id: 'N5', gap: '老人对"撤机/关系终止"的真实情绪反应',
    reason: '伦理指引要求评估"退出困难风险"，但无任何中国实证' },
] as const;

/** 把二手声音说成自家一手/已证实/普遍/基线/疗效，一律拒绝 */
const OVERCLAIM_WORDS = ['自家访谈', '自家一手', '已证实', '普遍如此', '大多数老人', '全国基线', '疗效', '治好', '缓解孤独', '改善抑郁'];

export type InterviewGuardResult = { ok: boolean; level: EvidenceLevel; assertedAs: string;
  reason: string; trace: string };

export function guardInterviewClaim(level: EvidenceLevel, assertedAs: string): InterviewGuardResult {
  const overclaim = OVERCLAIM_WORDS.some(w => assertedAs.includes(w));
  return {
    ok: !overclaim,
    level, assertedAs,
    reason: overclaim
      ? `拒绝：${level} 的质性/媒体声音不得表述为「${assertedAs}」；二手材料不冒充自家一手、不推普及率`
      : `允许：${level} 与表述「${assertedAs}」未抬高证据等级`,
    trace: `guardInterviewClaim(${level}, ${assertedAs})`,
  };
}

/** 按落点反查支撑它的真实老人声音，形成"话术为什么是硬规则"的证据链 */
export function voicesFor(landing: string): InterviewSource[] {
  return INTERVIEW_SOURCES.filter(s => s.landings.includes(landing));
}

/** 该落点是否同时被"不可声称缺口"约束（有话术但证据仍须自家补） */
export function guardedByGap(landing: string): typeof NOT_CLAIMABLE[number][] {
  const gapKeywords: Record<string, string[]> = {
    'speech:false-alarm': ['误报剂量'],
    'speech:repeat-1': ['点动成功率'],
    'utterance.classifyMiss': ['点动成功率'],
  };
  const keys = gapKeywords[landing] ?? [];
  return NOT_CLAIMABLE.filter(n => keys.some(k => n.gap.includes(k))) as unknown as typeof NOT_CLAIMABLE[number][];
}

export function interviewInsightDescriptor() {
  const claims = [
    guardInterviewClaim('media-case', '多数老人都这样（已证实疗效）'),
    guardInterviewClaim('academic', '有质性支撑，不敢占用'),
    guardInterviewClaim('authoritative', '行业调查报告'),
  ].map(c => ({ ...c }));
  return {
    kind: 'interview-insights',
    evidenceCutoff: EVIDENCE_CUTOFF,
    scope: '一手用户声音层：老人原话/行为 + 态度主旨，逐条指向已有规则落点；非新话术、非新功能',
    sources: INTERVIEW_SOURCES.map(s => ({ ...s,
      quotes: [...s.quotes], gists: [...s.gists], landings: [...s.landings] })),
    themes: ATTITUDE_THEMES.map(t => ({ ...t, from: [...t.from] })),
    corrections: INTERVIEW_CORRECTIONS.map(c => ({ ...c })),
    notClaimable: NOT_CLAIMABLE.map(n => ({ ...n })),
    guard: { claims, rejected: claims.filter(c => !c.ok).length },
    counts: {
      sources: INTERVIEW_SOURCES.length,
      themes: ATTITUDE_THEMES.length,
      corrections: INTERVIEW_CORRECTIONS.length,
      gaps: NOT_CLAIMABLE.length,
    },
    verdict: {
      allSourcesAreSecondhand: INTERVIEW_SOURCES.every(s => s.substituteSelfInterview === false),
      mediaCasesNotGeneralized: INTERVIEW_SOURCES
        .filter(s => s.level === 'media-case')
        .every(s => s.limit.includes('不推普及率')),
      gapsNotClaimable: NOT_CLAIMABLE.length === 5,
      guardRejectsOverclaim: claims.filter(c => !c.ok).length >= 1,
    },
  };
}
