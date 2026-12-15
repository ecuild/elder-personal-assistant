-- codex-opencode-native schema v0.2.0 / SQLite + FTS5
-- 对齐：OpenCode V2 `packages/core/src/session/sql.ts` 形态（路径与导出符号由读源码方一致转述）
--       Codex `[features.code_index]` 的 `.codex/index.sqlite`（FTS5 + trigram + 精确符号）
-- 成熟轮子：SQLite、FTS5、JSON 列、cascade、复合索引。无向量库、无图、无时序表。
-- 备注：字段名属【逆向】级，落地前对锁定的 commit 用 rg 复核一次，把 commit hash 写进实现注释。

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- ── 会话库（工作区/项目目录下，位置可配置；不是 ~/.config 单文件） ──────────
CREATE TABLE IF NOT EXISTS project (
  id          TEXT PRIMARY KEY,
  worktree    TEXT NOT NULL,
  vcs         TEXT,
  name        TEXT,
  icon        TEXT,
  time_created INTEGER NOT NULL,
  time_updated INTEGER NOT NULL,
  time_initialized INTEGER
);

CREATE TABLE IF NOT EXISTS session (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  workspace_id  TEXT,
  parent_id     TEXT REFERENCES session(id) ON DELETE CASCADE,
  slug          TEXT NOT NULL,
  directory     TEXT NOT NULL,
  path          TEXT,
  title         TEXT NOT NULL,
  version       TEXT NOT NULL,
  share_url     TEXT,
  summary_additions INTEGER,
  summary_deletions INTEGER,
  summary_files     INTEGER,
  summary_diffs     TEXT,          -- JSON
  metadata      TEXT NOT NULL DEFAULT '{}',  -- JSON
  cost          REAL NOT NULL DEFAULT 0,
  tokens_input  INTEGER NOT NULL DEFAULT 0,
  tokens_output INTEGER NOT NULL DEFAULT 0,
  tokens_reasoning INTEGER NOT NULL DEFAULT 0,
  tokens_cache_read  INTEGER NOT NULL DEFAULT 0,
  tokens_cache_write INTEGER NOT NULL DEFAULT 0,
  revert        TEXT,              -- JSON
  permission    TEXT,             -- JSON
  agent         TEXT,
  model         TEXT,             -- JSON
  time_compacting INTEGER,
  time_archived  INTEGER,
  time_created   INTEGER NOT NULL,
  time_updated   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS session_project_idx ON session(project_id);
CREATE INDEX IF NOT EXISTS session_workspace_idx ON session(workspace_id);
CREATE INDEX IF NOT EXISTS session_parent_idx ON session(parent_id);

-- 消息主体塞单个 JSON data 列：加新 part 类型不需要 migration
CREATE TABLE IF NOT EXISTS message (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  data        TEXT NOT NULL,       -- JSON：User{role,time,summary?} / Assistant{role,finish,error,parentID,summary,tokens,cost}
  time_created INTEGER NOT NULL,
  time_updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS message_session_time_created_id_idx
  ON message(session_id, time_created, id);

CREATE TABLE IF NOT EXISTS part (
  id          TEXT PRIMARY KEY,
  message_id  TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  session_id  TEXT NOT NULL,
  data        TEXT NOT NULL,       -- JSON：text|tool|reasoning|compaction|snapshot|agent|retry|step-start|step-finish
  time_created INTEGER NOT NULL,
  time_updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS part_message_id_id_idx ON part(message_id, id);
CREATE INDEX IF NOT EXISTS part_session_idx ON part(session_id);

CREATE TABLE IF NOT EXISTS todo (
  session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  status     TEXT NOT NULL,
  priority   TEXT NOT NULL,
  position   INTEGER NOT NULL,
  PRIMARY KEY (session_id, position)
);

-- 有序事件流：(session_id, seq) 唯一，保证重放顺序
CREATE TABLE IF NOT EXISTS session_message (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  seq        INTEGER NOT NULL,
  data       TEXT NOT NULL,        -- JSON
  UNIQUE (session_id, seq)
);
CREATE INDEX IF NOT EXISTS session_message_type_seq_idx
  ON session_message(session_id, type, seq);

-- ── 代码索引库：.codex/index.sqlite（每仓库一份，与 CODEX_HOME 状态库分开） ──
-- 官方键：enabled=true / token_budget=1200 / max_results=8 / index_path=".codex/index.sqlite"
--        / embedding=false / debug=false
CREATE TABLE IF NOT EXISTS chunk (
  chunk_id   TEXT PRIMARY KEY,
  path       TEXT NOT NULL,
  lang       TEXT,
  start_line INTEGER NOT NULL,
  end_line   INTEGER NOT NULL,
  content    TEXT NOT NULL,
  content_hash TEXT NOT NULL,       -- 增量更新按内容哈希识别变化文件
  symbol     TEXT,                  -- tree-sitter 节点名，精确符号路
  node_type  TEXT
);
CREATE INDEX IF NOT EXISTS chunk_path_idx ON chunk(path);
CREATE INDEX IF NOT EXISTS chunk_symbol_idx ON chunk(symbol);
CREATE INDEX IF NOT EXISTS chunk_hash_idx ON chunk(content_hash);

-- 自持内容 FTS5 表：rowid 与 chunk.rowid 对齐，三路并行读取时按 rowid 回查 chunk
-- （不用 content= 外部内容表，避免 contentless/external-content 的手动一致性维护坑）
CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(
  content, path, symbol, tokenize='unicode61'
);
-- trigram：仅在存在 selective term 时启用（官方）；用普通表存 3-gram 倒排而非 FTS5 trigram tokenizer，
-- 便于与 FTS5 / 精确符号三路在独立 read connection 上并行读取后 weighted RRF 融合
CREATE TABLE IF NOT EXISTS chunk_trigram (
  gram  TEXT NOT NULL,
  chunk_id TEXT NOT NULL,
  PRIMARY KEY (gram, chunk_id)
);
CREATE INDEX IF NOT EXISTS chunk_trigram_gram_idx ON chunk_trigram(gram);

CREATE TABLE IF NOT EXISTS index_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 运维命令（不在此文件执行，供 runbook 引用）：
--   codex index init [PATH] [--db PATH] [--background] [--jobs N]
--   codex index update / watch [--debounce-ms N] / status
--   codex index search "QUERY" [--path PATH] [--budget N] [--limit N]
--   索引缺失或不可读 → 回退 ignore-aware 文件搜索，绝不使本轮失败

-- 模型调用可观测（P4）：不落任何 API key 明文；回答"这次是哪个 profile/模型、多少 token、是否文本兜底"
CREATE TABLE IF NOT EXISTS llm_call (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile TEXT NOT NULL,
  model TEXT NOT NULL,
  latency_ms INTEGER NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  stop_reason TEXT,
  degraded INTEGER NOT NULL DEFAULT 0,
  warnings TEXT NOT NULL DEFAULT '[]',
  transport TEXT NOT NULL,
  session_fallback TEXT,
  time_created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS llm_call_profile_idx ON llm_call(profile, time_created);
