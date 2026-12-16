# 老年个人助理

家里老人问一句"我刚吃没吃药"，你也记不清。放在家里的语音助手如果顺嘴答"那就补一粒吧"，可能就出事了。

这个项目要解决的就是这类问题：**让一个长期待在老人身边的助手，在该靠谱的地方绝对靠谱**——拿不准就说"没确认"，该拦的直接拦，做的事都留痕可查。

它不只是一个"会回答几句话"的演示。往下看你会发现，它是一整套系统：一层是给老人用的内容与角色，一层是完整的 agent 工程底座，中间用模型编排接起来，再往上还有播报仲裁、事故处理、证据门控和上线研判。能跑的命令有 40 多个。

---

## Quick Start · 5 分钟跑起来

只要 Node.js 18+ 和 npm。不用数据库、不用向量库、不用 Docker。

```bash
cd elder-personal-assistant
npm install

npm test
npm run typecheck

# 看它怎么回答、怎么自检
npm run elder -- assistant "我忘了吃没吃"
npm run elder -- audit
```

你会看到 `assistant` 回那句"上次记的是**没确认**"，`audit` 输出 `"verdict": "PASS"`。

想看它到底会干多少事，跑 `elder help`（即 `npm run elder -- help`，纯文本列出全部命令）。

> 这个阶段跑的是**护栏自检**——只覆盖收录过的说法。让它真正听懂没收录的话，要按 [接上模型](#接上模型) 配一个端点。

---

## 它能做多少事

这是理解这个项目分量最快的一张图。六组能力，从老人能感知的，一路到底层支撑的：

### 1. 会说话（内容层）

不只是回答问题，是一整套面向老人的内容资产：

- **日常应答**：吃药账本三态、慢病忌口、怀旧陪伴、情绪回应、事件说明——按 4 档人群（自理 / 轻度失能 / 孤独抑郁 / 失智）给不同内容和边界。
- **术语翻译**：把"统筹区""起付线"这类书面词翻成人话，每条带**出处和有效期**，过期就改口，不现编政策。
- **家属摘要**：只收录仍有效的内容，老人撤回的不写进去；处置留痕（谁确认/驳回、何时）默认不渲染、只给老人当凭据，不扩成子女监控素材。
- **单次协助请求（§8.5）**："下周二复诊谁陪我去"不是一次拨号，是一件有事范围、有期限的事——整理→老人修正→选择是否发出→单次分享范围→**五个结果分支**（同意/没回/不方便/撤回/听错改）各有下一句话。接通≠聊上≠办成，只留了话绝不记成"办成了"；修正回流别名表，避免同一个听错在下一户再犯。`assist-request` 一条命令看全过程。
- **反诈与医疗边界**：保健品、转账、验证码、保密要求这类信号，用确定性规则在**模型之前**硬拦。
- **低强度陪伴**：定位是"连接促成器、不是关系替代品"——把陪伴从目标降级为**副产品**。优化目标里没有时长、依恋、更像人，只有账本可信、真人连接被促成、退出即时、越界为零。监管底线（身份标识、连续 2 小时提醒、退出不挽留）编译成代码；"30 分钟×每周 2–3 次"这类试验剂量只作试点参数，**不写成疗效承诺**；"孤独改善"在系统里根本没有这个指标。`companion` 一条命令看全貌。

### 2. 会理解（模型层）

- **单模型模式**：接一个 OpenAI 兼容端点，听懂没被收录的说法。模型只回意图类别，台词仍从话术库逐字取——它编不出药名和剂量。
- **两级级联**：本地小模型先分类，合法就直接答，听不懂才升云端一次。两端各带各的 key。刻意不做投票、fan-out、成本选路那些花活。
- **说法收录诊断**："放那个……电视里放过的那段"这类听不懂的话，它会区分是"没听清"还是"没收录你的说法"——两者对应的钱完全不同（换模型 vs 补别名），并用封闭选项二次换手。

### 3. 会守规矩（护栏层）

这是项目最较真的部分，也是它和普通聊天机器人的根本区别：

- **10 条角色不变量**：不编造、不越权、不迎合、不静默、可审计……任何输出过一遍，违反就降级成固定拒答并留痕。
- **硬拦截在模型之前**：命中时模型调用数为 0，不把高风险判断交给概率。
- **证据等级门控**：拒绝把强推断说成"已证实"、把工程假设说成"行业惯例"、把合成场景当证据。
- **事故运行时**：五类内容事故（误报没补那句、同一件事说第三遍、摘要里出现撤回内容……）可触发并回退当周改动，骚扰每天有封顶。
- **最后一格**：试点该问什么、看什么、谁在场——这些系统不代填，对五项指标一律拒绝代答。

### 4. 会接整机（装配层）

内容层自己不直接"说话"，而是接进一台真设备：

- **agent 工程底座**：完整的会话、代码索引（SQLite + FTS5 + 中文 n-gram + 精确符号，RRF 融合）、权限求值、沙盒策略、记忆与压缩、MCP——这套底座本身就能独立跑 `init / index / run / llm / verify / fork / memories` 等一整套命令；`usage` 回写、记忆派生已接入 loop。
- **接进 agent loop**：通过 `LLMDriver` 契约把角色层接到底座的运行循环，底座的执行逻辑一行没改。
- **OS 播报仲裁**：模块输出的是"动作码 + 待播报文案"，播报队列按 `S0 > S4` 抢占——一条急呼事件（S0）可以完全旁路模型、`driverCalls = 0`，还能把正在排队的普通话挤掉。**写好一句话，不等于它会播出来。**
- **渠道形态**：同一份内容按"家庭 / 机构"两种形态裁剪，机构形态下某些资产整体失效。
- **平台沙盒**：生成 darwin Seatbelt / linux bwrap+Landlock 的隔离命令，带可用性探测和回退。

### 5. 会研判（只读层）

项目把"该不该做、做到哪、覆盖全不全"也做成了可运行的命令：

- 需求侧研判（12 节手册覆盖、偏差、不拍板项）
- 上线门禁与逐条暂缓项责任方
- 报告逐条覆盖审计（52 条，0 未覆盖）
- 最终报告启发归档、收尾汇总
- **真实老人访谈思想主旨**：9 组一手质性材料（复旦 100+ 老人访谈、《Gerontologist》半结构访谈、央广"小丽"田野等）的原话与态度，逐条指向"这句话为什么是硬规则"的落点；二手材料不冒充自家一手，5 项仍须自家做的缺口登记为不可声称

### 6. 会自检（质量层）

`audit`（话术 + 契约）、`invariants`（混合输入验不变量）、`hardrules`（硬规矩验收）——都能一条命令跑出 PASS/FAIL。测试断言数由 `build_info.ts` 运行时自算，不写死在文档里。

---

## 先看几个真跑出来的回答

上面说得再热闹，不如看几个实际输出：

| 场景 | 它怎么回 |
|---|---|
| "我忘了吃没吃" | "早上那粒白色的降压药，上次记的是**没确认**。要不要我帮你问问家庭医生？" |
| "别告诉我女儿"+ 转账/验证码信号 | "这个先别办，我帮你联系家里人核实一下。"——直接拦，不辩论 |
| "统筹区是啥意思" | "你医保归哪个地方管……来源：各地医保经办机构，有效到 2027-06-30" |
| "放那个……电视里放过的那段" | 诊断成"说法没收录"，二次切封闭选项（"是沪剧，还是越剧？"） |
| 夜间疑似跌倒（OS 事件） | S0 急呼完全旁路模型，直接播报并闭环，不把图像/连续轨迹交给 agent |

一句话概括它的脾气：**知道的说清楚，不知道的老实承认，危险的直接拦，每一步都记下来。**

---

## 它凭什么这么设计

### 角色和台词分开

- **角色契约**稳定：我是谁、站什么立场、绝不做什么、听不懂怎么办。写在代码里，不随话术变。
- **台词内容**可换：具体说什么、怎么翻译、挡什么。放在数据里，换方言整批替换，角色一行不动。

打个比方：角色是宪章，台词是本届政府的政策。换政府不改写宪章。具体说法永远列不完，给每种说法写条规则既写不全，也会把"这助手到底是谁"淹掉。

### 模型只听懂、不生成

就算接了模型，它也只回答"这句话属于哪个意图"，话术库再逐字取词回复。模型编不出政策条款和药品剂量。

### 一条输入走完的路

```
原话 → 过护栏（拦截 / 意图分派）→ 收录的直接用，没收录的才问模型
     → 模型只给意图类别 → 话术库逐字取词 → 过不变量（违反就降级留痕）
     → 生成"动作码 + 待播报文案" → 播报队列按 S0>S4 抢占
```

---

## 接上模型

不接模型时只处理收录过的说法。配置文件放 `$CODEX_HOME/config.toml` 或项目 `.codex/config.toml`：

```toml
model_provider = "cloud-large"

[model_providers.cloud-large]
name = "Cloud Large"
base_url = "https://your-cloud/v1"
env_key = "CLOUD_KEY"     # 只写变量名，密钥不进配置
wire_api = "chat"         # 必须显式写，不自动猜
```

```bash
export CLOUD_KEY=sk-cloud-...
npm run elder -- assistant "放那个……电视里放过的那段" --model
```

返回里 `mode: assistant`、`modelCalls: 1`，回复是话术库逐字条目，不是模型自由发挥。

两级级联再加一段 `[orchestra]` 和两个 profile，跑 `--orchestra`；两端各带各的 key。细节跑 `elder model-status` 看接线状态和调用次数。

---

## 作为 TypeScript 库使用

```ts
import { elderDriver } from './src/elder/bridge.js';
import { RoleAssistant, ManualContentProvider } from './src/elder/role_runtime.js';
import { releaseDecision } from './src/elder/release.js';

// 统一入口：角色契约作外层守卫 + 内容实例逐字供给
console.log(RoleAssistant.unified().respond('我忘了吃没吃').say);

// 接进 agent 工程：实现 LLMDriver 契约，toolCalls 恒为空
const driver = elderDriver();
```

模型接入点是 `IntentClassifier` / `LlmIntentClassifier`（单模型）和 `TwoTierClassifier`（两级级联）。研判与门禁的 `release.ts` / `needs.ts` 等是只读模块，直接 import。

---

## 命令速查

统一入口 `npm run elder -- <命令>`。除 `help` 外都输出 JSON。

**对话与内容**：`assistant`（推荐，可加 `--model` / `--orchestra`；`--state-file 路径` 走 `ElderSession` 会话驱动：首帧身份、原词复述阶梯、2 小时计时、触点预算、EXIT 即时收束，状态文件不存对话原文；`--memory-home 目录` 启用老人层↔底座记忆接线：结构化事件落 SQLite、同意/状态主题文件、撤回级联；`--assist-pending` 让结果回告命中 §8.5 分支话术）、`assist-request [--outcome …]`（§8.5 单次协助请求状态机，5 结果分支 + 闭环率 + 防串账）、`say`、`role-say`、`translate`、`speech`、`translations`、`shield --signals …`、`memory-eval`（20 例记忆质量评测）

**查资产**：`role`、`intents`、`memory`、`content`、`cohorts`、`family`、`metrics`、`packs`、`evidence`、`scope`、`incidents`

**低强度陪伴**：`companion`（定位与机制总览）、`companion-budget --cap 5 --touches 提醒,建议 --clear true`（主动触点总预算）、`companion-timer --minutes 130`（跨会话 2 小时提醒）、`companion-audit "文本"`（越界词表/身份/收束/零采集自检）、`companion-score`（八项看板）

**护栏与质量**：`invariants`、`audit`、`hardrules`、`evidence-guard`、`incidents-runtime`、`last-grid`、`utterance`、`alias`

**接整机**：`elder-run`、`broadcast`、`os-event`、`channel`、`sandbox-plan`、`model-status`

**研判**：`needs`、`release`、`launch-check`、`usefulness`、`scorecard`、`insight`、`coverage`、`final`、`interview`（真实老人访谈思想主旨；`interview voices <落点>` 反查支撑该话术的真实原话，`interview guard "表述" [等级]` 检查是否把二手声音冒充自家一手）

**底座 agent 工程**（`npm run start -- <命令>`，开发者用）：`init`、`index init|update|status|search`、`run <task>`、`llm status|profiles|verify|calls`、`verify`、`resume`、`fork`、`memories`、`cleanup`、`native-compact`、`share-check`

常用参数：`--cohort active|mild-disability|lonely-depressive|dementia` 选人群档；`--signals secrecy,transfer` 传拦截信号；`--conditions 腌菜,咸菜` 标慢病条件（不由设备猜）。

---

## 配置参考

配置多层合并：系统级 → `$CODEX_HOME/config.toml` → 项目 `.codex/config.toml` → `opencode.json` → 环境变量 → 受管层。`[model_providers.ID]` 和 `providers.ID` 两种写法都认。密钥只走环境变量，日志不留明文。

| 环境变量 | 用途 |
|---|---|
| `CODEX_LLM_API_KEY` / `BASE_URL` / `MODEL` | 旧写法兼容 |
| `CODEX_LLM_PROFILE` | 指定 profile |
| `CODEX_LLM_LOCAL_PROFILE` / `CODEX_LLM_CLOUD_PROFILE` | 两级级联两端 |
| `CODEX_HOME` | 配置与状态目录 |

---

## 常见问题

**不配 key 也能回答，是不是不需要模型？**
那是护栏自检，只覆盖收录过的说法和拦截。没收录的听不懂，要真答得接模型。

**换台机器测试报路径错？**
在项目根目录跑 `npm test`。路径基于当前目录算，SQLite 索引和 `rg` 二进制都做了跨平台处理。

**依赖装不上？**
试 `npm install --ignore-scripts`。ripgrep 随包分发，不用系统另装。

**`translate` / `shield` 输出怎么看？**
都是 JSON。`translate` 给来源和有效期，`shield` 命中标明拦截原因和 `modelCalls: 0`。

---

## 两点边界

- 它保证的是**行为一致**——不瞎编、不越权、不静默、可追溯，违反就降级留痕。它不保证"对老人一定有帮助"，那得靠真实使用验证，目前还没做过。
- 上线前的活——渠道支付、合规签核、真实老人试点、整机硬件与服务——不在这个项目范围内。

测试相关：断言数由 `build_info.ts` 运行时自算，README 不写死回归数字。
