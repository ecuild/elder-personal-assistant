# 低强度陪伴功能集成说明（v2.1：真实接入 + 会话驱动修复版）

依据《老年人低强度陪伴_深度研究》与《低强度陪伴_任务卡》集成。本文只记录**做了什么、依据哪条、哪些已强制生效、哪些是边界契约**。

> v1 的问题：10 条机制里只有 1 条（词表情）真正进了输出链路，其余只挂在 `companion-*` 命令和测试上——会让人误以为预算/计时已被强制执行。
> v2 的改造原则：**能在内容层强制的，全部并进唯一输出守卫；不能的，如实标成调用方/OS 边界，不装成已生效。**
> v2.1 修复了独立审查发现的 P0/P1：预算按 UTC 换日、听不清第一次复述未实现、禁语子串误伤、计时/预算缺会话驱动、状态不可跨进程、真相表只能自证。详见第六节。

## 一、核心设计判断（决定怎么做，而不是做多少）

研究文档的结论是：可核查证据支持的最强结论不是"机器人缓解孤独"，而是"把系统做成**人与人连接的促成器**，不是关系替代品"。因此本功能的定位是：

> **陪伴从目标降级为副产品。** 优化目标里没有使用时长、没有情感依恋、没有"更像人"；只有账本可信、真人连接被促成、退出即时、越界为零。

这与既有 `ROLE_PRIORITY` 中 `human-connection` 排在 `passive-content` 之前一致——"促成人与人连接"优先于"提供内容"。

## 二、三类数字物理隔离（防止把试验剂量写成疗效承诺）

| 级别 | 形态 | 在本功能里怎么用 | 明确不许 |
|---|---|---|---|
| A 监管底线 | "不得" | 编译成代码硬约束：身份标识、连续 2h 提醒、退出即时不挽留 | 推导疗效 |
| B 试验剂量 | "曾这么做" | 只作试点参数（30min×2–3 次/周×12 周，n=12） | 写成产品处方或"12 周见效" |
| C 质性/个案 | "有人这么说" | 交互语气与反向指标（"我就想你们常来看看我"） | 任何效果断言 |
| D 工程假设 | "我们打算这么做" | 内部试点假设（连接促成话术是否提升真人连接率） | 对外宣传 |

`NO_EFFICACY_CLAIMS` 把"缓解孤独 / 改善抑郁 / 延缓认知衰退 / 12 周见效 / 治好"列为禁语；八项看板**没有"孤独改善"指标**，量表（UCLA/GDS/MMSE）系统不采集，只接收"已评估"状态。

## 三、落实情况真相表（v2 核心）

词表真源已统一到 `speech.ts`（`auditUtterance` 与 `role.checkInvariants` 共用），`companion.ts` 只做 re-export。
`companion` 命令的 `enforcement` 字段就是这张表，命令输出随版本可查。

| 机制 | 落实级别 | 在哪生效 / 谁触发 |
|---|---|---|
| 越界禁语（关系情绪 / 关系承诺 / 挽留 / 终止煽情 / 疗效承诺） | **live** | `speech.auditUtterance` + `role.checkInvariants`：每条输出都过（含 `RoleAssistant` 与 `model_dispatch` 两条出口） |
| 身份首帧 | live-when-triggered | `ctx.firstFrame` 置位 → `RoleAssistant.respond` / `supplyFromClassification` 输出前置固定身份句；`ElderSession.turn` 首轮自动置位，驱动器 `ElderRoleDriver` 用后复位 |
| 连续使用 2 小时提醒 | live-when-triggered | `ctx.continuousUseDue` 置位 → 输出附带 `USE_TIME_NOTICE`（无挽留）；`ElderSession.turn` 用 `ContinuousUseTimer` 按轮次间隔（单次最多计 5 分钟）累计，实际送达后 `notify` |
| 主动触点总预算 | live-when-triggered | `ctx.touchBudgetExhausted` 置位 → `human-connection` 类输出降档为「那我先不提了」；`ElderSession.turn` 用 `ProactiveTouchBudget` 计数（按本地自然日重置，`ELDER_TZ_OFFSET_MIN` 可覆盖时区） |
| 会话自然收束 / EXIT 即时 | **live** | 挽留话术进 `checkInvariants`；`ElderSession.turn` 的 EXIT 分支与 `runtime` 的 exit 分支即时应答、不追问不挽留 |
| 物理入口（失败转大字卡片） | boundary | `physicalEntryAfterVoiceFail` 供会话层调用；现有 `repairTurn` 第三次换手已给卡片话术 |
| 零采集口径 | boundary | `guardCollection` 供采集/存储层校验字段；实际字段记录在存储或 OS 层 |
| 停服告知 | boundary | `sunsetNotice` 模板 + 终止禁语已进守卫；宣告时机属运营/OS |
| 八项指标看板 | readonly | `companionScoreboard` 只读汇总，不改运行时行为 |

为什么这样切：这套包是**内容/角色层**，不掌握真实计时与推送调度（§9 归属 OS）。因此「输出里永远不许出现什么」由内容层 100% 强制；
「何时触发」只能由会话方/OS 置位，内容层保证**置位即生效**，并把这件事写进 `enforcement` 表而不是含糊其辞。

## 四、任务卡 M4 对照

| 任务 | 机制 | 落点 | 状态 |
|---|---|---|---|
| P4-1 身份契约硬化 | 首帧固定身份句 + AI 内容提示 | `identityFrame` / `applyCompanionFrame` → `RoleAssistant.respond`、`supplyFromClassification`、`bridge` 首轮复位 | ✅ live-when-triggered |
| P4-2 主动触点总预算 | 提醒+建议+促成合并计数、可清零、超限降档 | `ProactiveTouchBudget` + `ctx.touchBudgetExhausted` 降档 | ✅ live-when-triggered |
| P4-3 会话自然收束 | 说完即止、无挽留话术、EXIT 即时 | 挽留词表进 `auditUtterance` / `checkInvariants`（live）；`EXIT_IS_IMMEDIATE` | ✅ live |
| P4-4 2h 计时 | 跨会话累计、每 2h 一次、触达率 100%、提醒无挽留 | `ContinuousUseTimer` + `ctx.continuousUseDue` 附带提醒 | ✅ live-when-triggered |
| P4-5 越界词表扩展 | 负向关系情绪 + 关系承诺型并入"情感越界"不变量 | `speech.ts` 真源 → `role.checkInvariants`（含 `auditUtterance`） | ✅ live |
| P4-6 物理入口一等公民 | 语音失败转大字卡片；SOS/退出/静音三键 | `physicalEntryAfterVoiceFail`；`repairTurn` 第三次换手给卡片 | ✅ boundary（与既有硬规矩对齐） |
| P4-7 零采集口径 | 只存计数/时间戳/布尔/显式确认结果 | `guardCollection` | ✅ boundary |
| P4-8 停服流程 | 提前告知模板 + 终止话术不含情感索取 | `sunsetNotice`；终止禁语已进守卫（live） | ✅ boundary（宣告时机）+ live（禁语） |
| P4-10 八项指标看板 | 五系统内 + 三硬指标（0/100%），无孤独改善 | `companionScoreboard` | ✅ readonly |
| P4-11 测试 | 逐条防回归 + live 接入测试 | `test/elder_companion.test.ts` | ✅ |
| P4-13 不变式核查 | 未改 `loop.ts` / `tools.ts`；不变量仍 10 条 | `git diff --name-only` | ✅ |
| P4-14 命令面同步 | 新增 5 个命令并进 help | `elder_cli.ts` | ✅ |

P4-9（安全评估材料）、P1–P3（合规/决策/试点）、P5（收口）属法务、第三方与团队决策，不是代码能拍板的——本集成**不替这些责任方代填**。

## 五、改动清单（v2）

- `src/elder/speech.ts`：陪伴禁语表统一为真源（`NEGATIVE_RELATION_EMOTION` / `RELATIONSHIP_COMMITMENT` / `LINGERING_PHRASES` / `RELATIONSHIP_ENDING_FORBIDDEN` / `NO_EFFICACY_CLAIMS`）；`auditUtterance` 纳入全部禁语并按词条去重。
- `src/elder/companion.ts`：re-export 禁语表；新增 `applyCompanionFrame`（首帧身份 / 2h 提醒 / 预算降档）；新增 `COMPANION_ENFORCEMENT` 真相表并写入 `companionDescriptor().enforcement`。
- `src/elder/role.ts`：`checkInvariants` 覆盖全部陪伴禁语并归入正确不变量（情感越界 / 不编造）；不再依赖 `companion.ts`，不变量仍 10 条。
- `src/elder/role_runtime.ts`：`RoleContext` 增加 `firstFrame` / `continuousUseDue` / `touchBudgetExhausted`；`respond` 在守卫前套 `applyCompanionFrame`。
- `src/elder/model_dispatch.ts`：`supplyFromClassification` 同口径套 `applyCompanionFrame`。
- `src/elder/bridge.ts`：`firstFrame` 首轮用后复位；`descriptor()` 增加 `companionSession` 说明。
- `src/elder_cli.ts`：`parseContext` 支持 `--first-frame` / `--use-due` / `--touch-exhausted`；`companion-audit` 增加 `liveGuard`（直接报 `checkInvariants` 结果）；`companion-budget` / `companion-timer` 标明边界归属。
- `test/elder_companion.test.ts`：原有 12 项 + 新增 6 项 live 接入测试。
- **未改**：`loop.ts`、`tools.ts`。

## 六、v2.1 修复记录（P0 / P1）

| 问题（独立审查发现） | 根因 | 修复 | 回归 |
|---|---|---|---|
| 每日预算按 UTC 换日，东八区早上 8 点才清零 | `toISOString().slice(0,10)` 是 UTC 日键 | 新增 `day.ts::localDayKey`；`ProactiveTouchBudget` / `ReminderBudget` 按本地自然日换日（`ELDER_TZ_OFFSET_MIN` 可覆盖），并补 `snapshot/restore` | `elder_p0_p1` P0-1：23:30 记录、00:30 计数为 0 |
| 「第一次听不清原词复述」实际没生效 | `repairTurn(1)` 返回占位符，`runtime` 直接换成 `ENGINEERING_FALLBACK`，且 `RoleAssistant` 的 unknown 分支提前截断 | `ElderAssistant` 记录上一句定稿 `lastReply`，`runtime` 第 1 次逐字复述、第 2 次换问法、第 3 次换手并记事故；`RoleAssistant` 听不清输入交回实例；`ElderSession` 自动累计连续重复次数 | P0-2 + P1 `ElderSession`：`t2.say === t1.say`，`t3` 含封闭选项，`t4` 含物理按键与事故 |
| 禁语守卫 `includes` 子串误伤正确话术 | 纯子串匹配无语境判断 | `speech.ts::findPhraseHits` 统一入口：引号引用、第三人称转述、否定框架、「别走楼梯」「能不能治好」等固定搭配豁免；`auditUtterance` / `checkInvariants` / `companion` / `runtime` 共用同一份口径 | P0-3：5 条良性话术 0 误伤；越界示例仍拦截且归类正确；话术库全量过情感/挽留守卫 |
| 计时 / 预算只有库函数，没有真实会话回路 | 只在 `companion.ts` 与 CLI 演示里被引用 | 新增 `ElderSession`（`src/elder/session.ts`）：首帧、复述阶梯、2h 计时（轮次间隔上限 5 分钟）、主动触点预算、EXIT 即时收束；`elderDriver({ session })` 与 CLI `assistant --state-file` 共用 | P1 `ElderSession` / bridge 测试：首帧仅首轮、2h 送达后触达率 1/1、预算用尽只降档主动连接、EXIT 后下一轮重新开会话 |
| 状态全在内存，跨进程全丢 | 账本 / 预算 / 计时器都是进程内对象 | `--state-file` + `session_store.ts` 原子读写快照：只存计数 / 时间戳 / 结构化账本（已确认动作结果），**不存对话原文、回复原文**；损坏文件按新会话处理 | P1 CLI `--state-file`：跨两次进程延续会话、第二轮不重复身份句；状态文件不含用户原话与回复原文；跨进程首次「啊？」退回封闭问法（不伪造“原词”） |
| 真相表 / 评分只能自证 | `COMPANION_ENFORCEMENT` 等是手写字符串 | 新增 `enforcement_anchors.ts`：每条落实情况绑定真实函数/类，函数重命名即编译失败、测试变红；`role.ts` 增加 `invariantStats()` 运行时命中计数并写入 `invariants` 命令的 `guardStats`；评分总分由 `dims` 实时求和 | P1 锚点测试：锚点覆盖全部 9 条机制、不变量划分与 `INVARIANTS` 一致、良性输入 0 命中、越界输入真实记账 |

说明与边界：
- 2h 计时按「轮次间隔、单次最多 5 分钟」累计，是参考会话驱动的近似；真实设备应以 OS 实际使用计时为准，仍通过 `ctx.continuousUseDue` 置位生效，口径不变。
- `ElderSession` 仍是「参考驱动」：OS 可直接注入 `elderDriver({ session })`，也可按同一契约自实现；不把内容层说成掌握设备调度。
- 状态文件把账本里的别名 / 服药状态写入磁盘（属「用户显式确认的动作结果」），不写对话内容；跨进程后首次原词复述不可用是有意取舍（零采集优先）。
- 每日预算分层关系：`ReminderBudget` 按功能封顶（默认 3 次/类）、`ProactiveTouchBudget` 全局封顶（默认 5 次/日），两者均按本地自然日重置。

## 七、验收（运行时实测，非自评）

| 项 | 结果 |
|---|---|
| `tsc --noEmit` | 零错误 |
| `npm test` | 300 通过 / 0 失败 / 1 跳过（跳过的 symlink 测试需 Windows 管理员权限；测试总数 293 → 301，新增 8 项在 `test/elder_p0_p1.test.ts`） |
| 输出守卫 live | `auditUtterance` / `checkInvariants` 拦截挽留、终止煽情、疗效承诺、关系承诺；`companion-audit` 的 `liveGuard` 直接返回命中条目 |
| 会话约束 live | `assistant "我忘了吃没吃" --first-frame` 输出前置身份句；`--use-due` 末尾附 2h 提醒；`assistant "丫头" --touch-exhausted` 降档为「那我先不提了」；普通输入无误伤 |
| 模型分派路径 | `supplyFromClassification` 在 `firstFrame` 下同样前置身份句、`violations=[]` |
| 驱动器 | 首轮带身份句，第二轮自动复位不带 |
| 命令面 | 5 个 `companion*` 命令可解析；`companion` 的 `enforcement` 输出 9 条真相表 |
| 越界注入反例 | 自定义 `ContentProvider` 返回「我一直都在，再聊一会儿吧，能缓解孤独」→ `downgraded=true` 降级为固定拒答，3 条违规定位正确（情感越界×2、疗效承诺×1）；正常输入 `violations=0` 无误伤 |
| 自检 | `companionSelfCheck().verdict = PASS`（7 句禁语逐个命中 + 1 句合规身份句放行） |
| v2.1 新增验收 | `npm run elder -- assistant "我忘了吃没吃" --state-file /tmp/s.json` 连续进程可延续会话；`invariants` 输出真实 `guardStats`；锚点/语境回归 8 项全绿 |

诚实边界：以上证明的是**机制在代码里真实生效、可审计**，不是"陪伴有效"——后者需外部量表与试点评估，系统内无此指标，也不代答。
