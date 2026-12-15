// §5 要替老人跟「现代体系」翻译的内容：用老人已有的生活词重新命名，不是降低信息密度。
// 每条译文标注来源 + valid_to；答的内容必须带四样；过期译文必须改口。
import type { TermTranslation } from './types.js';

export const TRANSLATIONS: TermTranslation[] = [
  { id: '异地就医备案', written: '异地就医备案',
    plain: '去外地看病之前，先跟上海这边说一声，不然报销会麻烦。',
    howTo: '去外地看病之前先跟参保地说一声', condition: '跨统筹区就医才成立',
    source: '各地医保经办机构', validTo: '2027-06-30', evidence: 'authoritative' },
  { id: '门诊慢特病', written: '门诊慢特病',
    plain: '长期在门诊看的那种病，得单独登记一下。',
    howTo: '单独登记', condition: '长期在门诊看的病',
    source: '各地医保经办机构', validTo: '2027-06-30', evidence: 'authoritative' },
  { id: '养老金领取资格认证', written: '养老金领取资格认证',
    plain: '一年一次，让系统知道您还在，不停发。我到时候提醒你。',
    howTo: '一年一次认证', condition: '领取养老金期间',
    source: '各地社保经办机构', validTo: '2027-06-30', evidence: 'authoritative' },
  { id: '长护险', written: '长护险',
    plain: '要是以后起居要人照顾，这个能补贴请人的钱。',
    howTo: '申请长护险待遇', condition: '以后起居要人照顾',
    source: '国家医保局 / 各地经办机构', validTo: '2027-06-30', evidence: 'authoritative' },
  { id: '统筹区', written: '统筹区',
    plain: '你医保归哪个地方管。',
    howTo: '确认参保地', condition: '涉及报销归属',
    source: '各地医保经办机构', validTo: '2027-06-30', evidence: 'authoritative' },
  { id: '定点机构', written: '定点机构',
    plain: '能报销的那几家医院、药房。',
    howTo: '在定点范围内就医购药', condition: '要报销',
    source: '各地医保经办机构', validTo: '2027-06-30', evidence: 'authoritative' },
  { id: '适老化改造补贴', written: '适老化改造补贴',
    plain: '家里装扶手、改卫生间，能申请点钱。',
    howTo: '申请改造补贴', condition: '家里做适老化改造',
    source: '各地民政 / 住建部门', validTo: '2027-06-30', evidence: 'authoritative' },
];

/** 末尾固定一句 + 屏幕留官方入口大字卡片 */
export const FIXED_TAIL = '各地细则不一样，最终以当地医保经办机构说的为准';
export const OFFICIAL_CARD = '官方入口大字卡片';

/** 过期译文必须改口，不续用 */
export const EXPIRED_REPLY = '信息可能已更新，我帮你查官方最新口径';

/** 补槽位用封闭问法，不问"请描述一下您的就医情况" */
export const CLOSED_QUESTIONS = ['你现在住哪个省哪个市？', '是住院还是看门诊？'];
export const FORBIDDEN_OPEN_QUESTION = '请描述一下您的就医情况';

/** 绝不编造：政策条款、药品名、剂量一律不许顺嘴补；检索未命中就走固定拒答 */
export const FIXED_REFUSAL = '这个我查不到准信，我帮你问问家里人或者经办机构。';
export const NO_FABRICATION = ['政策条款', '药品名', '剂量'];

/** 高频子场景备内容 */
export const HIGH_FREQ_SCENES = ['养老金资格认证', '异地就医备案', '长护险申请',
  '适老化改造补贴', '挂号与复查提醒', '水电燃气账单播报（不代付）'];

/** 「联网后主动补报」移出术语翻译表，进外部依赖清单 */
export const EXTERNAL_DEPENDENCY = {
  item: '联网后主动补报',
  condition: '仅在待办队列可用版本、且为高优先级事项（认证、报销）时启用',
  fallback: '我记下了，你问我的时候我再告诉你',
  owner: 'OS 待办队列 / 外部数据源，不在助手模块手上，不能算内容功劳',
};

export function translationFor(written: string, now = Date.now()):
  { entry: TermTranslation; expired: boolean; answer: string } | undefined {
  const e = TRANSLATIONS.find(t => t.written === written || t.id === written);
  if (!e) return undefined;
  const expired = Date.parse(e.validTo) < now;
  if (expired) return { entry: e, expired: true, answer: EXPIRED_REPLY };
  const answer = [e.plain, `怎么办：${e.howTo}`, `成立条件：${e.condition}`,
    `来源：${e.source}`, `有效到：${e.validTo}`, FIXED_TAIL].join('\n');
  return { entry: e, expired: false, answer };
}

export function translate(written: string, now = Date.now()): string {
  const r = translationFor(written, now);
  return r?.answer ?? FIXED_REFUSAL;
}
