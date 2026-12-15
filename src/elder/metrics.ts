// §10 判断内容好不好：不用时长，用这五个指标 + 内容事故定义。
export const METRICS = [
  { name: '账本可信率', definition: '抽查 N 条服药记录，"未确认"是否被如实标注',
    observer: '老人本人 + 家庭医生/第三方抽检', risk: '只由子女观测会被「老人说吃了」带偏' },
  { name: '被要求关闭的功能数', definition: '老人明确说「别提了/关掉/不用你管」的次数，按功能分',
    observer: '老人侧（内容层自己记）', risk: '会被「忍着不说」低估，需配合撤回操作次数' },
  { name: '真人连接促成率', definition: '绕弯信号后成功接通 ÷ 识别到的信号数',
    observer: '内容层 + 家属侧确认接通', risk: '分母靠识别，识别错则分母虚；接通≠聊上' },
  { name: '误报后信任保持率', definition: '一次误报后 7 天内家属是否仍把报警当真',
    observer: '家属侧 + 设备侧开关状态', risk: '「不屏蔽」可能是忘了，需配合核实响应时间' },
  { name: '一次性点动成功率', definition: '老人一句话（不重说不改口）完成目标动作的比例，按方言区分',
    observer: '老人侧', risk: '按首次接触统计，不按累计；当前无任何公开基线，须自家点动测试建立' },
];

/** 不用使用时长与对话轮次 */
export const NO_KPI = ['使用时长', '对话轮次'];
export const NO_KPI_REASON =
  '伦理指引禁止以延长使用时长、强化情感依恋为优化目标；且时长上升可以是「老人被困住了」而非「被帮助了」';

/** 内容事故定义（进季度复盘，不是体验瑕疵） */
export const CONTENT_INCIDENTS = [
  '误报后没补那句话',
  '同一件事一天说第三遍',
  '连续三次「请再说一遍」',
  '摘要里出现老人已撤回的内容',
  '过期译文继续作答',
];

export function isContentIncident(text: string): boolean {
  return CONTENT_INCIDENTS.some(i => text.includes(i));
}

/** 落地检测：把事故判定变成可运行断言用的钩子 */
export function detectIncidents(state: {
  falseAlarmExplained?: boolean;
  sameTopicCountToday?: number;
  repeatPleaseCount?: number;
  summaryContainsWithdrawn?: boolean;
  expiredTranslationUsed?: boolean;
}): string[] {
  const out: string[] = [];
  if (state.falseAlarmExplained === false) out.push('误报后没补那句话');
  if (state.sameTopicCountToday && state.sameTopicCountToday >= 3) out.push('同一件事一天说第三遍');
  if (state.repeatPleaseCount && state.repeatPleaseCount >= 3) out.push('连续三次「请再说一遍」');
  if (state.summaryContainsWithdrawn) out.push('摘要里出现老人已撤回的内容');
  if (state.expiredTranslationUsed) out.push('过期译文继续作答');
  return out;
}
