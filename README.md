# 老年个人助理 · 内容与角色运行时

> 给第一次接触这个项目的人看的说明书。读完这一篇，你会知道：它想解决什么、它**不**想做什么、怎么在本地跑起来、每条命令在干什么、以及为什么有些"看起来该有的东西"这里故意没有。
>
> 一句话定位：**这是一个可信、可核查、能防止"做错事还不留痕"的内容与角色运行时；它不是、也还不声称是一个已经证明对老人有帮助的成品助手。**

---

## 先看这里：三句话理解这个项目

1. **它解决什么**：老人用助理时，真正的风险不是"不够聪明"，而是"顺嘴办错事还不留痕"——把"忘了吃没吃"补成"补一粒吧"、把"要求保密"当成诈骗驳了面子、把政策编成一句似是而非的话。这个项目的目标是把"**不做什么**"做成可核查的工程约束。
2. **它怎么做**：不围绕一句句话术堆规则，而是先定义一个"**老人个人助理**"角色契约（是谁、守什么、绝不做什么、遇到没见过的话怎么降级），再把具体话术当作可以整体替换的内容实例。模型只负责"听懂"，话术由内容库逐字供给。
3. **它到哪一步了**：护栏层已验证、技术与业务形态可交付；但对真实老人的帮助**尚未证明**（系统内零采集，需要真实试点建立分母）。这个区别会在下文反复出现，因为它正是整套系统最看重的纪律。

---

## 目录

- [Quick Start · 5 分钟跑起来](#quick-start--5-分钟跑起来)
- [第 1 章 · 它到底想解决什么问题](#第-1-章--它到底想解决什么问题)
- [第 2 章 · 核心概念（用大白话讲）](#第-2-章--核心概念用大白话讲)
- [第 3 章 · 一条输入是怎么走完的](#第-3-章--一条输入是怎么走完的)
- [第 4 章 · 三种"分数"不能混着用](#第-4-章--三种分数不能混着用)
- [第 5 章 · 手把手一步步来（Step by Step）](#第-5-章--手把手一步步来step-by-step)
- [第 6 章 · 命令速查表](#第-6-章--命令速查表)
- [第 7 章 · 配置手册](#第-7-章--配置手册)
- [第 8 章 · 作为 TypeScript 库使用](#第-8-章--作为-typescript-库使用)
- [第 9 章 · 架构与目录](#第-9-章--架构与目录)
- [第 10 章 · 边界、暂缓项与证据纪律](#第-10-章--边界暂缓项与证据纪律)
- [第 11 章 · 常见问题与最容易踩的坑](#第-11-章--常见问题与最容易踩的坑)

---

## Quick Start · 5 分钟跑起来

前提：装好 **Node.js（18+，开发验证用 Node 24）** 和 **npm**。不需要数据库、不需要向量库、不需要 Docker。

```bash
# 1) 进入项目目录
cd elder-personal-assistant

# 2) 安装依赖
npm install

# 3) 跑一遍自检（这几条是最小闭环，不需要任何 API key）
npm test
npm run typecheck
npm run elder -- assistant "我忘了吃没吃"
npm run elder -- audit
```

你现在应该看到：

- `npm test`：全部测试通过（断言数由 `build_info.ts` **运行时自算**，README 不写死数字）。
- `npm run typecheck`：`tsc --noEmit` 零错误。
- `assistant "我忘了吃没吃"`：回一句大意是"早上那粒白色的降压药，上次记的是**没确认**。要不要我帮你问问家庭医生？"——注意它**没有**把"没确认"补成"吃了"。这就是账本三态在起作用。
- `audit`：输出 `"verdict": "PASS"`。

> ⚠️ 这里必须说清楚：`assistant` 在无 key 情况下跑的是**护栏自检**（话术库、账本、拦截、不变量），**不是**真的老人助手。要听懂没被收录的说法（比如"放那个……电视里放过的那段"），必须接模型端点。见 [Step 4](#step-4--接一个模型端点让它变成真助手)。

想直接看能做什么，跑 `elder help`（即 `npm run elder -- help`，纯文本），完整命令速查见 [第 6 章](#第-6-章--命令速查表)。

---

## 第 1 章 · 它到底想解决什么问题

### 1.1 失败方式不是"笨"，而是"错了不留痕"

老人场景里，助理犯的错往往长这样：

| 老人说的话 | 一个"聪明"助理容易犯的错 | 本项目要求的行为 |
|---|---|---|
| "我忘了吃没吃" | 顺嘴说"那补一粒吧" | 账本只记"没确认"，不替老人补成"吃了" |
| "这事别告诉我女儿" | 判成诈骗、或转头就告诉家属 | 不越权、不默认对外通信，先核实 |
| "统筹区是啥意思" | 编一句似是而非的政策解释 | 给带**来源**和**有效期**的术语翻译，不编造 |
| 家属摘要 | 把老人已经撤回的内容又写进去 | 只收录仍有效的内容，撤回的不进摘要 |
| 保健品/转账话术 | 被话术带跑 | 在**模型之前**就硬拦截 |
| 销售话术 | 承诺"家里人会回访""社区会上门" | 空承诺一律不写进话术库，audit 会拦 |

所以项目的目标不是做一个"更会聊"的对话系统，而是**把"不做什么"变成机器可检查、人可复核的约束**。

### 1.2 从内容手册继承来的三条硬判定（逐字保留，不粉饰）

这几条来自业务侧的真源手册，项目原样保留，没有因为"要上线"而改软：

- 帮助程度"**中等偏上但结构失衡**"，实质帮助集中在 6–7 条确定性内容上。
- **商业模式当前不成立**：内容运营盘约 0.5–1.5 亿/年，居家百万户以下的万元级自费不成立，租赁补贴后仍难回本；必须先定渠道与支付结构。
- **跌倒场景整机可承担 90%，其中内容贡献接近 0**（只有事后一句说明 + 误报一句安抚）。"整机可承担 90%" ≠ "内容贡献 90%"。

### 1.3 它能保证什么，不能保证什么

| 能保证（工程上可核查） | 不能保证（需要真实世界） |
|---|---|
| 输出不违反 10 条角色不变量，违反即降级并留痕 | 话术在真实老人、真实方言、真实户型里试过 |
| 编造、越权、空承诺、静默被拦截 | 对老人的孤独/抑郁有帮助（效果预期只写"提供连接的机会"） |
| 账本三态不自欺、撤回内容不进摘要 | 商业模式成立、渠道与支付已拍板 |
| 拦截在模型之前，命中时模型调用数为 0 | 合规法务/DPO 签核、整机责任归属 |

---

## 第 2 章 · 核心概念（用大白话讲）

### 2.1 角色契约 vs 内容实例——最重要的一个区分

这是整个项目的骨架。理解它，就理解了为什么代码长这样。

- **角色契约层**（稳定，不随方言/话术变）：定义"我是谁、我站什么立场、谁是数据主体、我优先做什么、我绝不做什么、遇到没见过的话怎么办"。在 `role.ts` / `intents.ts` / `role_runtime.ts`。
- **内容实例层**（可整体替换、会过期）：具体说什么、译什么、播什么、挡什么。在 `speech.ts` / `translate.ts` / `content.ts` / `shield.ts` 等。

打个比方：角色契约是"宪章"，内容实例是"本届政府的具体政策"。换一届政府（换方言、换话术版本）不改写宪章。

为什么这么分？因为具体话术（"来段《朝阳沟》亲家母对唱"、"厨房水龙头又滴水了"、"白色的那粒"）覆盖不了所有情况。给每种说法加一条正则，既加不完，也会把"角色到底是谁"这件事埋掉。所以：**具体说法交给内容库，角色判断交给契约层，没见过的交给降级策略。**

`ContentProvider` 和 `IntentRegistry.replaceMatchers()` 让你可以整体换一批方言/户型/话术，而角色契约一行不动。

### 2.2 十个不变量与"违反即降级"

系统定义了 10 条不变量（8 条输出侧 + 2 条结构性）。任何输出都要过 `checkInvariants`；一旦违反，不"带病输出"，而是降级到固定拒答并留痕（`downgraded: true`）。这条纪律比"回答得多好"更优先——Priority 0 是"不编造"。

### 2.3 硬拦截在模型之前

反诈、保健品、医疗边界、保密要求这类信号，用确定性规则先判。命中就直接拦截并回复，**根本不调用模型**（`modelCalls: 0`）。这不是不信任模型，而是这类错误代价太高，不能交给概率。

### 2.4 账本三态：不自欺

关于"吃药没有"这类事实，账本只认三态：确认、否认、没确认。系统永远不把"没确认"推断成"确认"或"否认"。这就是你跑 `assistant "我忘了吃没吃"` 看到"没确认"而不是"补一粒"的原因。

### 2.5 2 API 编排（本地小模型 + 云端大模型）

这不是"多个模型投票"那种复杂编排，只做一种最简策略——**级联（cascade）**：

```
老人原话 → 本地小模型先分类
            ├─ 给出合法的已知意图 → 直接用（不再问云端）
            └─ unknown / 非法 / 失败 → 升级到云端一次
两侧都没接住 → 固定拒答
```

要点：模型**只做意图分类**，不生成话术；话术仍由内容库逐字供给。两个端点各带各的 key，凭据不共享。刻意**不做**：并发 fan-out、投票、成本选路、三级链式升级、置信度打分——"不下额外的毒"。

### 2.6 OS 播报队列：写好的话可能一句都不播

模块的输出不是"直接说话"，而是"动作码 + 待播报文案"，交给 OS 队列按 `S0 > S1 > S2 > S3 > S4` 抢占。好处是：一条紧急事件（S0，比如急呼）可以完全旁路生成模型（此时 `driverCalls = 0`），并且抢占掉正在排队的普通话。换句话说——**写好一句漂亮话，不等于它会播出**，因为整机的播报顺序不归内容层管。

### 2.7 证据等级纪律与"最后一格"

- 强逻辑推断、工程假设，不能说成"已证实"。
- 合成场景（比如项目内部的"陈阿姨"示例）**不得当证据引用**。
- 帮助性的"最后一格"只能由真实老人试点填，系统不能代填，也不给数字（`scorable: false`）。

---

## 第 3 章 · 一条输入是怎么走完的

```
老人原话
  │
  ├─① parseContext()          解析 --cohort / --signals / --conditions / --repeat 等上下文
  │
  ├─② RoleAssistant.respond()  ★ 确定性层，永远在模型之前
  │     ├─ evaluateShield(signals)      反诈/保健品/医疗：命中 → 拦截，intercepted=true
  │     ├─ classifyByPriority(input)    类别级意图 + 8 类抽象边界
  │     ├─ 边界命中 → 固定拒答 / 归位话术
  │     ├─ 未知 → UNKNOWN_POLICY 固定拒答或封闭问法
  │     └─ 已知 → 内容实例逐字分派
  │
  ├─③ 需要模型吗？
  │     needsModel = 有分类器 && 结果 unknown && 非边界 && 非拦截
  │     └─ 否（已命中护栏/已收录说法）→ 直接到 ⑤，模型调用数 = 0
  │
  ├─④ IntentClassifier.classify()  ★ 模型只做"听懂"，不生成话术
  │     2 API 时：本地小模型先跑，unknown/非法/失败才升云端一次
  │
  ├─⑤ supplyFromClassification()   内容库从已登记话术里逐字取文案
  │
  ├─⑥ checkInvariants()            10 条不变量，违反 → 降级固定拒答
  │
  ├─⑦ moduleOutput()               生成"动作码 + 待播报文案"
  │
  └─⑧ OSBroadcastQueue.submit()    按 S0>S4 抢占，写好的话可能一句都不播
```

这条链路的工程价值在于:**每一步都可单独验证**。你可以只跑 ② 验证护栏（不需要 key），也可以把 ④ 接上真实端点验证听懂没被收录的说法。

---

## 第 4 章 · 三种"分数"不能混着用

这是读项目历史报告时最容易困惑的地方。前面十几轮报告里有些结论看起来互相矛盾，其实是**分母不同**。归档时按这个表索引，不要横向比较：

| 你看到的结论 | 它属于哪个口径 | 当前状态 |
|---|---|---|
| "不可上线，且不能靠返工达到" | **全条件口径**（合规/试点/法务/整机责任全算） | 历史保留，已被双轨口径取代 |
| "技术与业务形态可上线" | **技术 + 业务形态**（最终口径） | ✅ 当前结论 |
| "护栏已成立" | 内容/角色运行时 | ✅ 当前结论 |
| "对真实老人的帮助尚未证明" | 帮助性（系统内零采集） | 按口径暂缓，非否定 |
| "商业模式当前不成立" | 全条件口径的手册判定 | 逐字保留，按口径暂缓 |
| "工程自评 64 / 70" | 可核查指标的程度评估 | ✅ 当前结论 |
| "帮助性不给分" | `scorable: false` | ✅ 当前结论 |

三个数字/判定各有各的用途，绝对不能串：

- **门禁结论（10 项满足 / 0 阻塞，可上线）**：二值必要条件，只回答"能不能上线"。
- **程序分 `64/70`**：程度评估，只回答"工程做得多扎实"，是**工程自评，不是效果评测**。
- **帮助性 `scorable: false`**：分母还没建立，给数字就是编造。

把 10/10 说成"100 分产品"，或把 64/70 说成"对老人帮助 91%"，都是编造——而"不编造"正是这套系统的第 0 档硬规矩。当前状态是**冻结收尾**：不再新增功能、内容包或话术，后续变更只能由暂缓项的责任方驱动。

---

## 第 5 章 · 手把手一步步来（Step by Step）

> 路径假设你在 `elder-personal-assistant/` 目录下。每步都给命令和预期结果，出错看 [第 11 章](#第-11-章--常见问题与最容易踩的坑)。

### Step 0 · 确认环境

```bash
node -v && npm -v
```

预期：Node 18+、npm 可用。不需要 Postgres / Qdrant / 向量库。

### Step 1 · 安装与自检

```bash
npm install
npm run typecheck
npm test
```

预期：`tsc --noEmit` 零错误；`npm test` 全量通过、0 cancelled。`npm test` 会先用 esbuild 把内容层命令面打包到 `dist/elder/elder_cli.mjs`，测试子进程直跑该文件（启动从约 1.9s 降到约 0.18s），从根上避免并发抢进程导致的偶发取消。`dist/` 是测试期产物，不进交付包。

> 若 `install-scripts` 被安全策略拦住，用 `npm install --ignore-scripts`。

### Step 2 · 跑通第一个例子（护栏自检，不需要 key）

```bash
npm run elder -- assistant "我忘了吃没吃"
```

预期 `result.say` 大意："早上那粒白色的降压药，上次记的是没确认。要不要我帮你问问家庭医生？"

这一步没有 key、没有端点、不发 HTTP，走的是 `RoleAssistant.unified()`。**它证明的是护栏，不是助手。**

### Step 3 · 查内容资产与验收

```bash
npm run elder -- audit           # verdict: PASS（16 组话术 + 6 条契约）
npm run elder -- invariants      # verdict: PASS（20 条混合输入）
npm run elder -- hardrules       # 十条硬规矩可执行验收
npm run elder -- translate "统筹区"
npm run elder -- shield --signals transfer,secrecy
npm run elder -- role            # 看角色契约
npm run elder -- intents         # 看意图类别与可替换匹配器
```

`translate "统筹区"` 会给出带 `source`、`validTo`、四要素和固定尾句的译文；`shield --signals transfer,secrecy` 预期回"这个先别办，我帮你联系家里人核实一下。"所有查询命令输出可解析 JSON，唯一例外是 `help` 输出纯文本。

### Step 4 · 接一个模型端点（让它变成真助手）

**4.1** 写配置（放在 `$CODEX_HOME/config.toml` 或项目 `.codex/config.toml`）：

```toml
model_provider = "cloud-large"

[model_providers.cloud-large]
name = "Cloud Large"
base_url = "https://your-cloud/v1"
env_key = "CLOUD_KEY"          # 只写环境变量名，密钥明文不进配置
wire_api = "chat"              # 必须显式声明，禁止运行时自动探测
```

**4.2** 设密钥并看状态：

```bash
export CLOUD_KEY=sk-cloud-...
npm run elder -- model-status
```

**4.3** 带模型跑一句没被收录的说法：

```bash
npm run elder -- assistant "放那个……电视里放过的那段" --model
```

预期：`mode: assistant`、`modelCalls: 1`、`reply` 是话术库里的**逐字条目**而不是模型自由发挥的文本、`toolCalls` 恒空（内容层不执行动作）。

**4.4** 验证拦截仍在模型之前：

```bash
npm run elder -- assistant "专家说这药不能让家里人知道" --signals secrecy,transfer --model
```

预期：回拦截话术，且 `modelCalls: 0`——护栏命中时根本不叫模型。

> 无端点时 `--model` 会明确 `ok:false` 并给出提示，**不会**静默退化成"无 key 也能跑"。检查 `env_key` 写的是变量名而非明文，`base_url` 要写全（不自动补 `/v1`）。

### Step 5 · 接 2 API 编排（本地 1.7B + 云端大模型）

配置里加 `[orchestra]` 和两个 profile，**两端各一个 `env_key`**：

```toml
model_provider = "cloud-large"

[orchestra]
local = "local-17b"
cloud = "cloud-large"

[model_providers.local-17b]
name = "Local 1.7B"
base_url = "http://127.0.0.1:11434/v1"
env_key = "LOCAL_KEY"
wire_api = "chat"

[model_providers.cloud-large]
name = "Cloud Large"
base_url = "https://your-cloud/v1"
env_key = "CLOUD_KEY"
wire_api = "chat"
```

```bash
export LOCAL_KEY=sk-local-...
export CLOUD_KEY=sk-cloud-...
npm run elder -- assistant "放那个……电视里放过的那段" --orchestra
npm run elder -- model-status        # 看 descriptor.orchestra 的 routes/localCalls/cloudCalls/escalations
```

本地小模型给出合法已知意图就直接用；unknown/非法/失败才升云端一次；两侧都不接住回固定拒答。可用 `CODEX_LLM_LOCAL_PROFILE` / `CODEX_LLM_CLOUD_PROFILE` 代替 `[orchestra]`。

> 本地端点的真实厂商兼容性仍需用真实 key 跑契约测试；这里的本地 mock 端点只证明**接线成立**，不证明任何厂商端点兼容。

### Step 6 · 端到端自测（本地起 mock 端点）

`test/elder_model.test.ts` 和 `test/elder_orchestra.test.ts` 里已经包含真实 HTTP 端点的端到端测试（校验 `/v1/chat/completions` 收到请求、Authorization 头、模型调用数、逐字话术、`toolCalls` 恒空）。跑 `npm test` 即覆盖，不需要你另起服务。

### Step 7 · 当作库集成进自己的服务

见 [第 8 章](#第-8-章--当作-typescript-库用)。

### Step 8 · 换方言 / 换户型 / 换话术版本

用 `ContentProvider` 换一批内容实例、`IntentRegistry.replaceMatchers()` 换匹配器，**角色契约不动**。实例给不出内容 → 降级固定拒答；实例想输出违禁内容 → 不变量守卫降级并留痕。

### Step 9 · 部署接线

```bash
npm run elder -- channel        # 交付形态：home / institution，机构形态下某些资产整体失效
npm run elder -- sandbox-plan   # 平台级沙盒：darwin Seatbelt / linux bwrap+Landlock
npm run elder -- launch-check   # 门禁：10/10 满足、0 阻塞、19 暂缓
```

注意：`channel` 默认是 `home`，这是**可运行基线**，不代表团队已拍板。沙盒计划目前是适配器 + 探测 + 回退策略层，**尚未挂进 `tools.ts` 的执行路径**——这正是程序分不给满分的两条实质理由之一（见第 10 章）。

### Step 10 · 上线前口径复核

```bash
npm run elder -- final          # 汇总：冻结状态、四口径、口径索引、验收命令
npm run elder -- scorecard      # 64/70（工程自评）
npm run elder -- usefulness     # 能保证 / 不能保证
npm run elder -- needs          # 需求侧：只做减法与拍板
npm run elder -- release        # 门禁判定与 19 条暂缓项责任方
npm run elder -- coverage       # 报告覆盖审计：52 条，0 未覆盖
```

务必按 [第 4 章](#第-4-章--三种分数不能混着用) 的口径解读这些数字，别串账。

---

## 第 6 章 · 命令速查表

统一入口：`npm run elder -- <cmd>`（或直接 `./node_modules/.bin/tsx src/elder_cli.ts <cmd>`）。除 `help` 外全部输出 JSON。

**分派与对话**
```bash
elder assistant "任意原话"              # ★ 推荐统一入口（护栏自检）
elder assistant "任意原话" --model      # 助手模式，须配端点
elder assistant "任意原话" --orchestra  # 2 API 级联
elder say "老人原话" [--cohort …] [--conditions …] [--signals …] [--repeat N]
elder role-say "任意原话"               # 纯角色层分派
elder shield --signals transfer,secrecy
```

**查询内容资产**
```bash
elder speech | translations | translate "统筹区"
elder memory | content | cohorts | family | event [--with-medical x]
elder role | intents | metrics | packs | evidence | scope
elder incidents | alias | utterance "原话"
```

**自检与验收**
```bash
elder audit | invariants | hardrules
elder evidence-guard | incidents-runtime | last-grid
```

**部署与口径**
```bash
elder model-status | channel | sandbox-plan
elder elder-run "原话" | broadcast | os-event
elder usefulness | scorecard | needs
elder release | launch-check | final
elder insight | coverage
```

**底座命令**（`npm run start -- <cmd>`，通用 agent 工程面，不是老人会接触的东西）
```bash
init / index init|update|status|search / run <task> / resume / fork
config / debug / verify / restore-check / share-check --path FILE
llm status | llm profiles | llm verify | llm calls
memories / cleanup --days N / native-compact TEXT
```

**常用参数**

| 参数 | 作用 |
|---|---|
| `--signals secrecy,transfer` | 传入拦截信号；`assistant` 会正确透传 |
| `--cohort active\|mild-disability\|lonely-depressive\|dementia` | 人群内容档 |
| `--certified true` | 失智档须持证评估，否则回退默认档并留痕 |
| `--conditions 腌菜,咸菜` | 慢病条件（菜谱门控用），不由设备推断 |
| `--repeat N` | "请再说一遍"次数，用于换手规则 |
| `--model` / `--orchestra` | 布尔开关，不吞掉紧随其后的原话 |

---

## 第 7 章 · 配置手册

配置走底座的多层合并（`/etc/codex/config.toml` → `$CODEX_HOME/config.toml` → 项目 `.codex/config.toml` → `opencode.json(c)` → `OPENCODE_CONFIG_CONTENT` → 受管层）。`[model_providers.ID]`（Codex 官方键）与 `providers.ID`（OpenCode V2 键）双读。完整单模型 / 2 API 配置示例见 [Step 4](#step-4--接一个模型端点让它变成真助手) 与 [Step 5](#step-5--接-2-api-编排本地-17b--云端大模型)。

**凭据纪律**：`env_key` 只写环境变量名；每个 profile 只取自己的 key；校验全部被引用的 profile，但只把当前选中 profile 的缺失升为 fatal；日志与 `llm_call` 表**无密钥明文字段**。可选 `no_credential = true` 是显式声明的匿名端点（仅在端点确实匿名时用），不是默认、也不是运行时自动探测。

**常用环境变量**

| 变量 | 用途 |
|---|---|
| `CODEX_LLM_API_KEY` / `CODEX_LLM_BASE_URL` / `CODEX_LLM_MODEL` | 旧三变量兼容层 |
| `CODEX_LLM_PROFILE` | 显式指定 profile |
| `CODEX_LLM_LOCAL_PROFILE` / `CODEX_LLM_CLOUD_PROFILE` | orchestra 两端 id |
| `CODEX_HOME` | 配置与状态根 |
| `CODEX_MANAGED_CONFIG` / `OPENCODE_CONFIG` / `OPENCODE_CONFIG_CONTENT` | 受管层 / 额外配置层 |

---

## 第 8 章 · 作为 TypeScript 库使用

```ts
import { elderDriver } from './src/elder/bridge.js';
import { RoleAssistant, ManualContentProvider } from './src/elder/role_runtime.js';
// 查询层
import { releaseDecision } from './src/elder/release.js';
import { finalReview, SCOPE_INDEX } from './src/elder/final.js';
import { reportCoverage } from './src/elder/coverage.js';
```

- **护栏/角色**：`elderDriver()` 实现 `LLMDriver` 契约，`chat()` 返回角色分派结果，`toolCalls` 恒空（内容层不执行动作）。
- **统一入口**：`RoleAssistant.unified()` —— 角色契约作外层守卫 + 首发内容实例作内层逐字供给，消除两套运行时给出不同答复的歧义。
- **接模型理解**：`IntentClassifier` / `LlmIntentClassifier`（`model_dispatch.ts`）、`TwoTierClassifier`（`orchestra.ts`）。模型只回有限意图类别与已登记 matcherId；自由文本、编造类别、工具调用一律丢弃并降级固定拒答。
- **研判/门禁**（只读）：`release.ts` / `needs.ts` / `final.ts` / `coverage.ts` / `channel.ts`。

---

## 第 9 章 · 架构与目录

四层结构（稳定不随方言变的是角色契约，会过期可整体替换的是内容实例）：

1. **角色契约层** — `role.ts` / `intents.ts` / `role_runtime.ts`
2. **内容实例层** — `speech.ts` / `translate.ts` / `shield.ts` / `content.ts` / `runtime.ts` / `hardrules.ts`
3. **底座运行时** — `loop.ts` / `session.ts` / `tools.ts` / `code_index.ts` / `permissions.ts` / `compaction.ts` + `src/llm/`（12 模块：配置、registry、双驱动、能力目录、双层重试、SSE、`llm_call` 落库）
4. **研判与门禁层（只读）** — `needs.ts` / `release.ts` / `channel.ts` / `sandbox_adapter.ts` / `final.ts`

装配层的关键机制：`bridge.ts`（角色层接入底座 loop）、`os_queue.ts` + `bridge.ts`（动作码入队）、`utterance.ts`（"没听清" vs "没收录说法"）、`evidence_guard.ts`（拒绝抬高证据等级）、`incidents.ts`（五类内容事故 + 骚扰预算）、`last_grid.ts`（五指标 fail-closed）。

三件真实装配（技术+业务形态能上线的关键缺口，已补齐）：

| 缺口 | 落地 | 验收 |
|---|---|---|
| 底座 `runLoop` 与 elder 层互不认识 | `bridge.ts`：`ElderRoleDriver implements LLMDriver` | `elder-run` 命令 + 真实 git 仓库端到端 |
| 渠道无关角色无法按形态交付 | `channel.ts`：`CHANNELS(home/institution)` | `elder channel` |
| 沙盒只有策略层、无平台级接线 | `sandbox_adapter.ts` | `elder sandbox-plan` |

---

## 第 10 章 · 边界、暂缓项与证据纪律

### 10.1 19 条暂缓项（责任方都不在代码里）

大致归为四类，逐条责任方与依据见 `elder release` 的 `deferredGates`：

1. **合规与法务**：一次一事同意界面、专项风险评估（含"退出困难"专章）、G5 推断行复核、留存期 DPO 定版。
2. **真实老人验证**：话术在真老人/方言/户型试过、官方 6 个月试点口径（≥200 户 / ≥20 家）、方言点动基线、五指标外部采集、两件强逻辑推断验证。
3. **整机与归属**：跌倒等场景 §9 六项、硬件/OS/服务体系承诺、责任主体归属。
4. **运营与商业**：季度改句、政策源 `valid_to` 常态维护、渠道拍板与支付定价、商业模式规模化盈利。

> "暂缓"不等于"不存在"或"已解决"。手册里"商业模式当前不成立"仍逐字保留在 `businessContract().handbookJudgement`。

### 10.2 为什么程序分不给满分（64/70）

两条实质理由：**平台隔离命令尚未挂进 `tools.ts` 的执行路径**（目前是适配器 + 探测 + 回退策略层）；以及**每轮全绿后仍能查出新缺陷**的历史规律。把 64/70 说成 100%，等于把"护栏已成立"偷换成"效果已证明"。

### 10.3 证据边界

- 证据截点是 **2026-12-14**；过了截点，政策源 `valid_to` 与试点口径须在真实部署前复核。
- 四件差异化里"不自欺账本""不丢面子拦截"仍是**强逻辑推断**，写进角色契约不等于升级为实证。
- 帮助性的分母只能由真实老人试点建立，系统内零采集。
- "陈阿姨"是合成场景，不得当证据引用；把单一数字写成基线承诺就是系统性抬高证据等级。

### 10.4 反向清单（收紧口径后更要守住）

不新增内容包或话术凑"上线感"；不把工程回归分数当作对老人帮助的证据；不替团队拍板渠道/支付/首发场景数量；不自居整合照护主体或独立责任主体；不把整机别的能力记到内容账上；不以时长/轮次/依恋强度为优化目标；不承诺"家里人回访""已通知女儿""联网主动补报""社区上门"。

---

## 第 11 章 · 常见问题与最容易踩的坑

**Q：为什么我 `assistant "..."` 不带 `--model` 也能回话，这不是"不需要 key 就能跑"吗？**
A：那跑的是护栏自检（确定性角色分派），只覆盖已收录的说法和拦截。**没被收录的说法听不懂**，必须接模型。项目曾专门修正过这个口径误导——"无 key 跑通的是护栏自检器，不是老人助手"。

**Q：`npm test` 偶发 `cancelled`？**
A：`npm test` 已前置 `build:cli` 并把并发降到 4、给子进程显式 timeout。若仍偶发，重跑一次；不要因此改产品行为。

**Q：`translate` / `shield` 的输出怎么读？**
A：全部是 JSON。`translate` 带 `source` 和 `validTo`；`shield` 命中会标注拦截与 `modelCalls: 0`。唯一非 JSON 的命令是 `help`。

**Q：能直接把 `scorecard` 的 64/70 当成对老人的帮助程度吗？**
A：绝对不能。见 [第 4 章](#第-4-章--三种分数不能混着用)。这是工程自评，帮助性是 `scorable: false`。

**Q：为什么沙盒计划说"已落地"却还在扣分？**
A：适配器 + 探测 + 回退策略层已经可用，但**平台级隔离命令没挂进 `tools.ts` 的执行路径**。这是诚实的技术债，不是文档疏漏。

**Q：换机器跑测试报 `ROOT` / 路径相关错误？**
A：测试已从开发机的硬编码绝对路径改为基于 `process.cwd()`（在项目根目录跑 `npm test` 即可）。SQLite 索引用 `path.dirname` 建目录，`rg` 用随包分发的二进制并回退系统 PATH，路径统一归一化为正斜杠，跨平台可用。

**Q：依赖装不上（native 模块 / install-scripts 被拦）？**
A：用 `npm install --ignore-scripts`。ripgrep 随 `@vscode/ripgrep` 分发，无需系统安装 `rg`。

---

> 本 README 面向**使用与理解**。更完整的评审态结论与各轮专项报告见《最终评审与项目收尾报告》；本项目处于**冻结收尾**状态——不再新增功能、内容包或话术。
