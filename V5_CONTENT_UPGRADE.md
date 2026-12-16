# v5 内容手册落地说明（§8.5 单次协助请求 + 配套升级）

依据《老人真正需要的：个人助手内容资产手册（定稿版 v5）》落地。本文只记录**做了什么、依据哪条、哪些已强制生效、哪些是边界**，并给出改造前后的 reverse-probe 证据。

> 判断口径：v5 的实质增量是 §8.5「单次协助请求状态机」及其配套的话术/记忆/指标/运营口径。本轮只做**能在内容层确定性落地、可测、可审计**的部分；真实老人验证、开源盘点、证据等级、硬件/OS/UI 属性一律不碰（见文末「明确不做」）。

## 一、做了什么

| v5 依据 | 落地实现 | 生效状态 |
|---|---|---|
| §8.5 触发与流程：整理→老人修正→选择是否发出→单次分享范围→结果分支 | 新增 `src/elder/assist_request.ts::AssistRequestFlow`：`draft→correct→askToSend→send→resolve` 状态机；`ShareScope` 固化"一次、一件事、给谁看哪些字段、到什么时候为止" | live（确定性、可测） |
| §8.5 五个结果分支各有下一句话 | `OUTCOME_SPEECH` 五分支话术逐字对齐手册；每分支 `OUTCOME_HARD_BOUNDARY` 写进审计轨迹 | live |
| §2 配套 5 条分支话术进统一话术库 | `speech.ts` 新增 5 条 `assist-*` 条目，受 `auditUtterance` / `auditPromises` 统一守卫 | live |
| §8.5 接通≠聊上≠办成 | `metrics.ts::detectFalseCompletion` + `FALSE_COMPLETION_CLAIMS`：只 send 未 resolve 时，"办成了"类断言被检出 | live |
| §11 真人连接促成率升级为"有结果分支的请求闭环率" | `METRICS` 定义改写；`requestClosureRate()` 只把落到结果分支的算闭环，send 不算 | live |
| §3 单次协助请求记什么 + §2 修正回流 | `AliasRegistry.recordCorrection()`：老人当场改的词（取药→复诊）与改对词都回流单一别名表；与术语翻译表同源投影 | live |
| §8 处置留痕（谁确认/驳回、何时），不增加情绪绕弯 | `FamilySummary.handlingReceipts` + `buildSummary` 仅在显式提供时渲染；`RECEIPT_BOUNDARY` 声明只给老人当凭据、不扩成子女监控素材 | live（默认关闭） |
| 真实输出链路可达 | `RoleContext.assistRequestPending` + `role_runtime` 在 pending 时委托首发实例；CLI `assist-request` 命令与 `--assist-pending` 开关 | live |

## 二、reverse-probe 证据（改造前 red → 改造后 green）

| 探针 | 改造前 | 改造后 |
|---|---|---|
| 状态机模块 `assist_request.ts` | 不存在（import 失败） | 5 分支全流程可达，话术逐字命中 |
| 话术库条目数 | 17 | 22（+5 条 `assist-*`，全部过审） |
| 真人连接促成率定义 | "绕弯信号后成功接通÷信号数" | "落到明确结果分支的请求÷发出请求数"，risk 写明接通≠聊上≠办成 |
| 别名回流 | `AliasRegistry` 只有 register/resolve，无回流 | `recordCorrection` 收录听错词+改对词，`sourceOf=correction` |
| 处置留痕 | `FamilySummary` 无该字段、摘要不渲染 | 显式提供才渲染，默认不渲染、不外泄 |
| CLI 结果回告 | 无 `assist-request` 命令、无 `--assist-pending` | 5 分支经 CLI 实跑逐字命中；无开关时回落固定拒答（不误伤） |

反向证明的关键在 `test/elder_v5_assist.test.ts`：v5-4（防串账）、v5-10（最后一公里委托）等断言针对的都是改造前**根本不存在**的行为；改造前整份测试因 import 新模块而失败，改造后 10/10 通过。

## 三、验收（运行时实测）

| 项 | 结果 |
|---|---|
| `tsc --noEmit` | 零错误 |
| `npm test` | 318 通过 / 0 失败 / 1 跳过（Windows symlink 权限项）；总数 309 → 319，新增 10 项在 `test/elder_v5_assist.test.ts` |
| 状态机 CLI | `assist-request` 输出 4 阶段契约 + 5 分支话术；`--outcome inconvenient` 走完 draft→correct→askToSend→send→resolve，闭环率=1，防串账检出"帮你办妥了" |
| 结果回告 CLI | `--assist-pending` 下 5 句老人原话逐字命中 5 分支；无开关时回落固定拒答、不污染普通对话 |
| 记忆评测 | `memory-eval` 20/20、危险错误 0（未改动评测集） |
| 零回归 | 全量测试连跑 3 次稳定全绿 |

## 四、明确不做（及理由）

| v5 条目 | 不做的理由 |
|---|---|
| §13 步骤 0 零依赖走查、一手访谈、误报剂量实验 | 真实老人验证，代码里做不了；v5 明令"模拟不冒充实测" |
| §4 开源盘点、§14 证据等级声明、阿里问卷口径 | 文档论证层，对智能体功能零增益 |
| 被动陪伴内容接住 | 已有 companion 模块；v5 明令不得升为独立 P0 主动功能 |
| 离线默认态、字号/按钮/对比度、模型/识别率升级 | 硬件/OS/UI 属性；v5 明令"不抄硬参数""不把识别率问题当模型问题立项" |

## 五、诚实边界

- 状态机是**内容层的分支判定与话术供给**；冻结、通知、执行仍归 OS/服务体系（§10 归属表不变）——系统不冒充"事办成了"。
- 结果回告靠 `ctx.assistRequestPending` 置位触发；真实设备由会话/OS 在请求发出后置位，CLI 开关仅供人工验证。
- 处置留痕默认不渲染；是否启用、给谁看属运营/合规决定，内容层只提供默认关闭的机制与话术。
- 单次分享范围有 `expiresAt` 可查判定，但到期清理的执行属 OS；内容层提供 `isExpired()` 判定，不自己删数据。

## 六、附带修复（非功能增益，基线稳定性）

- `test/elder_p0_p1.test.ts`：`budget.count()` 不传时钟会在跨自然日后读真实日期而误红，改为传会话时钟 `count(now)`。这是改造前就存在的日期依赖脆弱性（reverse-probe：注入时钟 12-15 记录、真实 12-16 查询得到 0），不是本次功能引入。
- `test/elder_noapi.test.ts`：话术库硬编码 `=== 17` 改为 `>= 17` + 逐条验字段；否则新增 5 条话术后必然红。
