# Agent 运行原理

这份文档讲清楚一件事：**这个项目里的 agent 到底是怎么跑起来的**。不谈业务话术，只谈工程机制——从一条任务进来，到模型被调用、工具被执行、上下文被压缩、会话被落盘，最后到"老人助理"这一层是怎么插进去的。

所有机制都对应 `src/` 下的真实代码，尽量标出文件名和函数名，方便对照源码核对。

---

## 0. 一张总图

整个系统是两个 loop 叠在一起：

```
                       ┌─────────────────── 底座 agent loop（src/loop.ts）───────────────────┐
                       │                                                                      │
  任务 ──▶ 六层指令 prefix ──▶ [ 每步 ] ──▶ 组装 messages ──▶ driver.chat() ──▶ DriverReply     │
            + 记忆索引          │                                      (content + toolCalls)    │
            + 代码索引候选       │                                                 │            │
            + MCP 工具定义       │                        ┌────────────────────────┴────┐       │
                       │        │                        │ 无 toolCalls → 落盘 stop → 结束 │       │
                       │        │                        │ 有 toolCalls → 逐个执行 ↓       │       │
                       │        │                        └────────────────────────┬────┘       │
                       │        │                    权限 evaluate → runTool → 落盘 tool 消息   │
                       │        │                    ←──────────── 结果拼回 messages ──────── │
                       │        │                                                             │
                       │        └── 每步都判 token 是否溢出 → 溢出则压缩（只改发送集合，不改库） │
                       └──────────────────────────────────────────────────────────────────────┘
                                              ▲
                                              │ implements LLMDriver
                                  ┌───────────┴────────────┐
                                  │ ElderRoleDriver        │  ← 老人助理层（src/elder/bridge.ts）
                                  │ 确定性角色分派 + 可选模型分类 │
                                  └───────────┬────────────┘
                                              │ 产出动作码 + 待播报文案
                                              ▼
                                  OS 播报队列 S0>S1>S2>S3>S4 仲裁
```

关键设计：**底座 loop 完全不知道自己接的是老人助理还是通用 agent**。它只认 `LLMDriver.chat(messages, tools)` 一个接口。老人助理把这个接口换成了自己的实现（`ElderRoleDriver`），底座的 `loop.ts` / `tools.ts` 业务逻辑一行没改。

---

## 1. 驱动抽象：一个接口撑起整个可插拔性

`src/loop.ts:20-22` 定义了核心接口：

```ts
interface ToolCall  { name: string; input: Record<string, unknown>; }
interface DriverReply { content: string; toolCalls: ToolCall[]; }
interface LLMDriver {
  chat(messages: Array<{role, content}>, tools: string[]): Promise<DriverReply>;
}
```

模型对 loop 来说就是一个"给消息、回消息 + 可能的工具调用"的黑盒。实现这个接口的有三种：

| 驱动 | 文件 | 用途 |
|---|---|---|
| `DeterministicDriver` | `loop.ts:25` | 离线驱动，按规则产出工具序列，用于 CI 和端到端自测 |
| `OpenAICompatibleDriver` | `loop.ts:42` | 直接打 `/v1/chat/completions` 的简化版 |
| `LLMDriverImpl` | `llm/driver.ts:19` | 完整 V2 驱动，profile / 双读 / 重试 / SSE / 落库 |
| `ElderRoleDriver` | `elder/bridge.ts:24` | 老人助理层，把角色契约伪装成模型 |

这就是整套系统的第一个支点：**换模型不改循环，换角色也不改循环**。

---

## 2. 主循环 `runLoop`（src/loop.ts:98）

每一步做六件事，最多 `maxSteps`（默认 32）步：

### 2.1 组装系统指令 prefix

六层按顺序**合并**（不是覆盖），见 `INIT_ORDER`（instructions.ts:94）：

1. `agent_or_provider_system_prompt` — 驱动名
2. `code_mode_tool_guidance` — 工具清单
3. `mcp_reference_skill_guidance` — MCP 服务器概况
4. `agents_md_then_instructions_config` — AGENTS.md 指令链
5. `date_and_environment_context` — cwd / gitRoot / 日期
6. `session_level_instruction_items` — 会话标识

再往上追加三样动态内容（`loop.ts:160-163`）：auto memory 索引、代码索引候选、超预算延后的 MCP 工具定义。

### 2.2 AGENTS.md 指令链（`instructions.ts`）

- **查找顺序**：每层目录只选一个文件，`AGENTS.override.md → AGENTS.md → TEAM_GUIDE.md → .agents.md`（`DEFAULT_FALLBACK_NAMES`）。
- **层序**：全局层（`$CODEX_HOME`）→ 项目层（从 git 根逐级到 cwd，越近越靠后、可覆盖前者）→ `instructions` 配置项。
- **两个保护**：symlink 用 `realKey()` 归一，同一文件只加载一次（`instructions.ts:14-17`）；总字节超过 `project_doc_max_bytes`（默认 32 KiB）**硬截断、静默不进上下文**（`buildChain` 的 `add`）。
- **热更新**：`InstructionState.flushBeforeNextPrompt()` 在下一次模型请求前 flush 变更，且**只注入"来源变了"的信号，不泄露内容**（`loop.ts:181-185`）。
- **惰性嵌套发现**：执行 `read`/`glob`/`grep` 后，`NestedDiscovery.discover()` 加载目标路径与工作区之间的 AGENTS.md，nearest-first 去重（`loop.ts:251-260`）。

### 2.3 组装 messages 并调用模型

`loop.ts:186-194`：从 SQLite 倒序分页取 50 条历史（见 §4），拼成 `[{role:'system', content:prefix}, ...history]`，调用 `driver.chat()`。

### 2.4 处理回复

- **无 toolCalls** → 落一条 `finish:'stop'` 的 assistant 消息，结束循环（`loop.ts:225-234`）。
- **有 toolCalls** → 逐个走 §3。

### 2.5 压缩判定（`loop.ts:197-223`）

每步算一次 token（粗估：`字符数/4 + 库里已记账的 token`，`tokenCounts` at `:283`），满足两个条件就压缩：

1. `shouldPrecheck(lastFinishedSeq, compactedSeq)` — 上一条完成消息比最后一次压缩新；
2. `isOverflow(compaction, model, tokens)` — 超过可用上下文。

压缩的关键纪律：

- 摘要生成挂 background（`HeldSummary`），先挂起不重复触发；等不及就 `awaitPending`。
- 压缩产物 `writeCompaction()` 写一条 `type:'compaction'` 消息，**不删库**，只影响下次发送的 messages 集合。
- 保留点 `keepId` 取自倒数第二条历史，保证上下文连续。
- provider 以 too long 拒收时 `RetryOnce` **只重试一次**，第二次直接停（`:222`、`:127-134`）。

### 2.6 有界

`maxSteps` 兜底，防止工具调用死循环。

---

## 3. 工具执行（src/tools.ts）

`runTool(ctx, name, input)` 分派 14 个工具：

| 类别 | 工具 |
|---|---|
| 文件 | `read` / `write` / `edit` / `patch` |
| 检索 | `grep` / `glob` / `filesearch_fallback` / `webfetch` / `websearch` |
| 执行 | `shell` |
| 交互 | `question` / `skill` / `task` / `verify` |

几个工程细节：

- **沙盒短路**：`read-only` 模式下 `edit/write/patch/shell` 直接拒（`tools.ts:45`）；`workspace-write` 下 `shell` 且 `network=false` 时拒绝联网命令（`:170`）。
- **ignore 归一**：`rg` 输出路径统一转成正斜杠、去掉 `./` 前缀（`normalizeRgPath`），避免 Windows 反斜杠路径破坏 `ignore` 匹配。
- **agentic search**：`grep`/`glob` 用 ripgrep 二进制（随 `@vscode/ripgrep` 分发，回退系统 PATH），大 buffer 16 MiB。
- **verify**：`verify` 工具运行外部校验命令，`loop.ts:250` 记录 `verifyRun`。

执行结果立即落盘为 `type:'tool'` 消息（`loop.ts:261-266`），下次循环拼回 messages 时以 `[tool result] ...` 形式出现。

---

## 4. 会话与记忆（src/session.ts, memory_files.ts）

### 4.1 SQLite 会话落盘

- `openSessionDb()`：`better-sqlite3`，foreign_keys ON；WAL 优先，不支持则逐级降级 PERSIST → MEMORY → DELETE（`session.ts:9-35`）。
- `appendMessage()`：一条消息 = `message` 行 + 若干 `part` 行 + 一条 `session_message` 事件，**事务写入**（`:62-80`）。用户消息、工具调用、工具结果、压缩点、最终回复都走这里。
- `loadHistory()`：倒序分页 50 条再 reverse，**遇 compaction 点停止前溯**（`:82`）。这是"压缩只改发送集合、不改库"的实现基础。
- `addSessionUsage()`：把 provider 返回的 `usage` 增量回写 `session.cost` + 5 个 `tokens_*` 字段（统计/计费口径）；压缩判断仍用 `estimateTokens()` 估算当前发送集合（CJK 按 1 字≈1 token，避免 chars/4 低估 4 倍；累计 usage 不能当上下文长度，否则每步都会触发压缩）。

### 4.2 四类记忆文件（`memory_files.ts`）

`MemoryType = 'user' | 'feedback' | 'project' | reference`。要点：

- 索引有上限（`INDEX_LIMIT`：200 行 / 25 KiB），`CLAUDE_MD_MAX` = 4 MiB，超限直接跳过。
- `shouldRemember()` 判断候选内容是否值得落盘，避免把噪声写进记忆。
- `verifyGenerated()` + `GENERATED_MARKER`：生成文件带标记，防止被人手改后还当生成物。
- `shareCheck()` / `redact()`：分享前脱敏检查。
- `mergeIndexLines()`：按 `- [name](...)` 去重，重复候选不会刷出重复索引行。
- `cleanupSessionLogs(home, days)`：显式运维动作，`cleanup --days N` 才触发，不自动删。

### 4.3 记忆派生与接线

`memories_worker.ts` 的 `runMemoriesWorker()` 在 idle 线程里做门控（`mayGenerate` / `shouldRemember`）、写主题文件与索引；`deriveFeedbackCandidates()` 从真实会话的用户消息中收纠正/确认句作候选（零额外 LLM）。`loop.ts` 在会话结束时自动派生候选并调用 worker，结果写进 `report.memories`；CLI `memories --session <id>` 也可从指定会话派生。生成侧仍是"调用方给候选"（无模型自动生成），这是 ◐ 边界。

### 4.4 代码索引与中文检索（`code_index.ts`, `tokens.ts`）

- 三路并行：FTS5（仅拉丁词）+ trigram / CJK n-gram（拉丁 3-gram，中文连续串 2-gram + 3-gram，存 `chunk_trigram`）+ 精确符号（`COLLATE NOCASE` 精确匹配，再以前缀 `LIKE` 后备）。
- `queryTerms()` 保留 CJK 连续串作为术语；`selectTerms()` 仍取最多 3 个 selective term；`rrfFuse()` 按名次融合。
- `applyTokenBudget()` 按 `max_results` 与 `token_budget` 裁剪候选（至少保留最高分一条）；搜索响应走每库一份 `BoundedLRU`，索引写入后清缓存。
- 降级：索引禁用/无命中时 `fallback_file_search`，不使本轮失败。同义改写无词面重叠仍不召回（已声明边界）。

### 4.5 老人层 ↔ 底座记忆桥（`src/elder/memory_bridge.ts`）

- `appendElderEvent()`：结构化事件（turn/consent/withdraw）落底座 SQLite，白名单字段，**不存对话/回复原文**（零采集）；`ElderSession` 通过 `sink` 回写，失败不阻断说话。
- `writeConsentTopic()` / `writeElderStateTopic()`：同意元数据（不写联系方式）与结构化状态摘要写 auto memory 目录，生成态标记 + 脱敏 + 索引去重。
- `withdrawConsentCascade()`：撤回时同时删同意主题文件、索引行、SQLite 里带 `consentKey` 的事件行，并清 `ConsentRegistry.history`；`ElderAssistant` 的 `onWithdraw` 钩子可接到这里（失败会抛出，不冒充成功）。
- CLI：`assistant --memory-home <dir> [--memory-db 路径] [--state-file 路径]` 启用接线；`memory-eval` 运行 20 例记忆质量评测（服药 6 / 同意 5 / 撤回 4 / 检索 5）。

---

## 5. 权限：规则表 + 沙盒正交（src/permissions.ts）

### 5.1 规则求值

- `Rule = {action, resource, effect}`，effect ∈ `allow | deny | ask`。
- **last-match-wins**：从后往前找第一条匹配的规则（`evaluate()` at `:30`）；无匹配时 `external_directory` 默认 allow，其余默认 ask。
- `evaluateMany()`：多资源操作，任一 deny 则整体 deny，否则任一 ask 则 ask（`any-deny-wins`）。
- 与 Claude Code 的 deny→ask→allow 首匹配方向**相反**（文件头注释明确）：这里是 V2 语义，宽规则在前、具体例外在后。
- `wildcard()`：`*` 可跨 `/`、`?` 匹配单字符、路径反斜杠归一、Windows 大小写不敏感。
- `AskSession` 三态：`once` / `always`（会话内加白名单）/ `reject`（`permissions.ts:64-75`）。

### 5.2 沙盒与审批正交

`PRESETS`（`permissions.ts:100`）：

| 档位 | sandbox | approval | network |
|---|---|---|---|
| `untrusted` | read-only | untrusted | 关 |
| `auto` | workspace-write | on-request | 关 |
| `full_access` | danger-full-access | never | 开 |
| `ci_readonly` | read-only | never | 关 |

沙盒管"能碰什么"，审批管"要不要问"，两者独立组合。

### 5.3 子 agent 权限收敛

`childScopeAllowed()`：子 agent 的规则动作必须是父规则的子集，不能扩大 scope（`loop.ts:107-109`）。

---

## 6. 模型驱动层（src/llm/）

这一层是完整的 OpenAI 兼容驱动，12 个模块各管一件事：

| 模块 | 职责 |
|---|---|
| `config.ts` | 多层配置加载 |
| `registry.ts` / `profiles.ts` | profile 注册、选择、凭据解析 |
| `catalog.ts` | 能力目录 |
| `transform.ts` | 请求体构建、响应解析、元数据抽取 |
| `codec.ts` | function calling：tool schema、SSE delta→事件、文本恢复 tool calls |
| `transport.ts` | HTTP / SSE 传输 |
| `retry.ts` | 双层重试 + 会话级 sticky 降级 |
| `sse.ts` | SSE 流解析 |
| `errors.ts` | 错误分类（retryable 判定） |
| `driver.ts` | `LLMDriverImpl`，装配上面所有件 |

几个关键机制：

- **profile 双读**：`[model_providers.ID]`（Codex 键）与 `providers.ID`（OpenCode V2 键）都认；`wire_api` 必须显式声明，禁止运行时自动探测。
- **凭据纪律**：`resolveCredential(p, env)` 用工厂注入的 env，不用全局 `process.env`（避免嵌入场景静默拿不到 key）；`env_key` 只写变量名；`llm_call` 表**无密钥明文字段**（`driver.ts:36-51`）。
- **双层重试**：HTTP 层（5xx / 传输错误）+ 采样循环层，共享 `maxCap` 全局预算，防止嵌套重试相乘突破上限（`:54-61`）。传输层重试仍失败即 sticky 降级，整个会话不再抖动（`:77-81`）。
- **可观测落库**：`chat` / `stream` 共用 `record()`，把 profile、model、延迟、token、stopReason、degraded、transport 写进 `llm_call` 表；可观测失败不阻断主流程。

---

## 7. 老人助理怎么插进去（src/elder/bridge.ts）

这是整个设计的点睛之笔。

### 7.1 角色伪装成模型

`ElderRoleDriver implements LLMDriver`，把 `RoleAssistant.unified()`（角色契约 + 内容实例的统一入口）包进 `chat()`：

```
底座 loop 以为在调模型
   └─ driver.chat(messages, tools)
        └─ ElderRoleDriver.chat()
             ├─ ① assistant.respond(input)   确定性护栏：拦截/身份/边界/已收录说法
             ├─ ② 只有 "unknown 且非边界且非拦截" 才调模型分类器
             │     ├─ 模型只回有限的意图类别 + matcherId
             │     ├─ 白名单校验，非法/编造类别一律丢弃
             │     └─ supplyFromClassification() 从话术库逐字取词
             ├─ ③ moduleOutput(d.say) → 动作码 + 待播报文案
             ├─ ④ queue.submit() → OS 播报队列仲裁
             └─ ⑤ 返回 {content: d.say, toolCalls: []}
```

三个硬约束（`bridge.ts:48-71`）：

1. **硬拦截在模型之前**：shield 命中时 `modelCalls = 0`，根本不调模型。
2. **模型只做理解不做生成**：即便用了模型，回复仍是话术库逐字条目，模型编不出药名剂量。
3. **toolCalls 恒空**：内容层不执行动作，需要执行能力时由外部按 §9 归属接线，角色层不偷偷获得。

### 7.2 两种模式，一个诚实的区别

- `serve(input)` — **护栏自检**：不接模型、不接端点，只覆盖已收录说法和拦截。CI / 内容资产验收用。
- `assist(input)` — **助手模式**：必须注入分类器，走"模型分类 → 话术库供给"。没收录的说法靠它听懂。

`descriptor()` 把 `modelCalls` / `modelFallbacks` / `mode` 暴露出来，可审计"这一轮到底有没有真的用到模型"——防止把护栏自检冒充助手。

### 7.3 两级级联（`elder/orchestra.ts`）

`TwoTierClassifier`：本地小模型先分类，给出合法非 unknown 意图就直接用；unknown/非法/失败才升云端一次；两侧都不接住回固定拒答。`routes` / `localCalls` / `cloudCalls` / `escalations` 留痕。

刻意不做：并发 fan-out、投票、成本选路、三级链式升级、置信度打分。

### 7.4 模块 ≠ 整机：`elder/os_queue.ts`

最容易被误解的一点：**内容层产出的话不一定会播出来**。

- 模块输出的是"动作码 + 待播报文案"（如 `S3_CONTENT`）。
- OS 队列按 `S0 > S1 > S2 > S3 > S4` 抢占；一条 S0 急呼事件可以完全旁路模型（`osS0Event()` 不经过 `chat()`，`driverCalls = 0`），并抢占掉排队中的普通话。
- `bridge.ts` 的 `descriptor().moduleContractNote` 明确写着："content 是模块内契约；整机播报由 OS 队列按 S0>S4 抢占"。

---

## 8. 一次完整调用时序

把上面所有机制串起来（`assistant "..."` 带模型的路径）：

```
1. CLI 解析参数（parseContext / stripFlags）
2. elder_cli.mjs → ElderRoleDriver.assist(input)
3. assistant.respond(input) 确定性分派
   ├─ evaluateShield(signals) 命中 → 拦截，modelCalls=0
   ├─ 已知说法 → 内容实例逐字供给
   └─ unknown 且非边界 → 需要模型
4. classifier.classify() → 意图类别（单模型 or 两级级联）
5. validateClassification() 白名单校验，非法丢弃
6. supplyFromClassification() → 话术库逐字取词
7. checkInvariants() 10 条不变量，违反 → 降级固定拒答
8. moduleOutput() → 动作码 + 待播报文案
9. queue.submit() → S0>S4 仲裁，产出 broadcast 决策
10. 返回 content（可审计轨迹）+ toolCalls 恒空
```

若走底座 `runLoop`，则在第 3 步之前还要经过六层指令组装、记忆/代码索引注入、SQLite 历史装载，之后每步都有压缩判定和落盘——见 §2。

---

## 9. 设计取舍与边界

这些是代码里体现、但不是"功能"的取舍：

- **不用 embedding / 向量库**：代码检索走 SQLite FTS5 + ripgrep，指令走文件系统，简单可核查。
- **成熟轮子优先**：文件系统、Markdown、路径解析、SQLite、ripgrep——不自己造索引和沙盒内核。
- **平台沙盒是适配器**：`sandbox_adapter.ts` 生成 darwin Seatbelt / linux bwrap+Landlock 命令，带探测和回退；**尚未挂进 tools.ts 的执行路径**，只到策略层。
- **压缩不删库**：只改发送给模型的集合，历史完整保留，可回溯。
- **工具面与内容层分离**：底座 14 个工具是 agent 工程能力；老人内容层 `toolCalls` 恒空，不共用。

---

## 10. 想深入时看哪些文件

按阅读顺序：

1. `src/loop.ts` — 主循环，303 行，全部机制的总入口
2. `src/instructions.ts` — 指令链与热更新
3. `src/session.ts` — 会话落盘与历史装载
4. `src/tools.ts` — 工具分派与沙盒短路
5. `src/permissions.ts` — 规则求值与 PRESETS
6. `src/llm/driver.ts` — 完整驱动、重试、落库
7. `src/elder/bridge.ts` — 角色层如何接进底座
8. `src/elder/os_queue.ts` — 模块输出与播报仲裁

底座命令面用 `npm run start -- help` 看；elder 命令面用 `npm run elder -- help` 看。
