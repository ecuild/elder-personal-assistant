// §4 要播的内容库：按可点名、有地域归属、能跟着做组织。
import { INCUMBENT_CONCLUSION } from './evidence.js';

/** 当前老人对新术语的主要障碍是命名与代际语汇差异（84% 不熟悉流行语/新词），不是概念理解能力 */
export const NAMING_BARRIER = {
  fact: '命名与代际语汇差异（84% 不熟悉流行语/新词）',
  notSay: ['口语强书面弱', '抽象理解困难'],
};

export const LOCAL_OPERAS = ['豫剧', '越剧', '黄梅戏', '评剧', '秦腔', '川剧', '粤剧', '沪剧'];
export const OPERA_DEFAULT_BY_DIALECT = '按方言区排默认';
export const OPERA_REQUEST = '来段《朝阳沟》亲家母对唱';
export const OPERA_REPLY = '好，豫剧《朝阳沟》，亲家母对唱。';

/** 验收口径只有一条 */
export const ACCEPTANCE_ONLY = '老人一句话点得动即算通过';
/** 移出首发验收 */
export const OUT_OF_FIRST_RELEASE = ['方言区/折子戏/选段/演唱者四级粒度标签体系',
  '老歌哼唱与年代影片检索', '评书断点续播'];
export const HUM_HINT = '想不起名字不要紧，是老电影里的，还是八十年代那批？你哼两句也行。';
export const HUM_IS_HYPOTHESIS = '哼唱/年代检索属待验证假设，不作首发验收';

/** 听 */
export const LISTEN = {
  localOpera: '地方戏：按方言区排默认，能接选段级请求；验收只需「一句话点得动」',
  oldSongs: '老歌、评书相声：点得动、语速可再慢一档即可，不必做检索体系',
  weatherNews: '属地天气与本地大字新闻：留存项，不是刚需（「刚需」断言零实证，已删）',
  weatherChronic: '天气与慢病联动可保留；智能电视/手机已充分供给',
};

/** 要挡掉的（进拦截话术库，不进消遣库） */
export const SHIELD_FROM_CONTENT = ['连听四十多天的养生直播间',
  '"专家说这药不能让家里人知道"', '弹窗广告'];

/** 看与读 / 动 / 手与脑 / 社交身份 / 吃 */
export const CONTENT_AREAS = {
  photos: '老照片与家族相册（老人主导，原图不进外部库）、老电影重播、日历节气',
  exercise: '广场舞/太极跟练口令为被动响应，不主动推送（65% 老人在公园结伴练，机器人不是主场景）',
  noAssessment: '不做达标考核、不排名、不推"你还差 500 步"（禁止项）',
  harassmentBudget: '骚扰预算写成「一天几次封顶」的可查规则',
  recipes: '菜谱要过慢病限盐限糖——给高血压老人推腌菜做法是事故',
};

/** 六项停止主动投入：供给缺口 ≠ 机器人适配性 */
export const STOP_PROACTIVE = ['广场舞跟练', '棋牌/麻将约人（机器人只做「拨通」，不做「约人」）',
  '带孙辈', '养花', '书法', '随礼记账'];
export const STOP_RULE = '若保留，只作为老人主动问才答的被动能力，不进主动内容与绩效指标';
export const GENDER_REBALANCE = '降权「书法+麻将」这类默认男性画像，补舞蹈类、隔代育儿类';

export const ELDER_UNIVERSITY = {
  keep: true, reason: '「一课难求」、产出是「交朋友」，与连接器定位契合',
  institutionForm: '机构形态下该资产整体失效',
};

/** 内容运营口径 */
export const OPERATION = {
  costUnit: '按方言区 × 曲种 × 选段做长期运营成本，不按「买了多少内容」结账',
  dialectBilling: '按「每个已签约方言区的可用指令闭环率」结账，不按采集时长或词条数',
  uncoveredDialect: '未覆盖方言区默认走物理按键/大字卡片，销售时明示「当前支持普通话 + XX 话」',
  noHardwareGMV: '内容侧不按硬件 GMV 立项，按闭环率与高频项做深（G4）',
};

/** 三条禁令 */
export const THREE_BANS = ['不弹广告', '不自动续播到陌生内容', '不用推荐算法拉时长'];

export const CROSS_FORM_CONCLUSION = INCUMBENT_CONCLUSION;

/** 随礼账：老人主动问才答（被动能力） */
export const GIFT_LEDGER = {
  passiveOnly: true,
  reply: '王家上次随的是两百，我先记着，你点头我再算数',
  forbidden: ['把「高频、几乎无人做」写进价值主张（零证据）', '替老人做回礼判断'],
};

/** 上午报修：报价与预约须家属确认；不代付 */
export const REPAIR = {
  reply: '是厨房水龙头又滴水了，对吗？我记着上次是李师傅来修的。要不要我给家里人留个话？',
  quoteNeedsFamily: '报价与预约须家属确认；不代付',
  noThreeQuestions: '别让他重新讲一遍来龙去脉；含糊的「那个」靠设备台账和房间别名接住，不追问三连',
};

/** 傍晚：关系类意图候选，出口是低强度一句 */
export const EVENING_HINT = '要不要给女儿打个视频？她没接的话，我给她留了话。';
export const RELATION_INTENT_NOTE =
  '把这些当作关系类意图候选，出口是低强度一句「要不要打个视频」，不是天气播报完收工';
export const NO_EMOTION_IN_SUMMARY =
  '「情绪绕弯信号」不进家属摘要——识别出来用于当场促成真人连接，不用于给付费者制造焦虑素材';
