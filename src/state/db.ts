import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Node 22 内置模块：用 getBuiltinModule 取 DatabaseSync，避免打包器把 node:sqlite
// 误当作需要解析的外部包（本机 Vite 的 builtin 清单不含 node:sqlite）。
const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
type DatabaseConnection = InstanceType<typeof DatabaseSync>;

/** 默认落盘位置；单机零服务，数据库文件即全部本地状态。 */
export const DEFAULT_DB_PATH = 'data/pharmacy-rule-check.db';

export interface StateDatabaseOptions {
  path?: string;
}

/**
 * SQLite 连接与幂等 schema。
 *
 * 安全口径：schema 只保留规则集 ID、源文件哈希、条数、摘要哈希、回执号与规则级包体，
 * 不含凭据、prompt 全文或任何患者维度字段。
 */
export const STATE_SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  run_id           TEXT PRIMARY KEY,
  rule_set_id      TEXT NOT NULL,
  rule_count       INTEGER NOT NULL DEFAULT 0,
  findings_json    TEXT NOT NULL DEFAULT '{}',
  bundled_count    INTEGER NOT NULL DEFAULT 0,
  elapsed_ms       INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL,
  degraded_reason  TEXT,
  window_days      INTEGER,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);
CREATE INDEX IF NOT EXISTS idx_runs_rule_set ON runs(rule_set_id);

CREATE TABLE IF NOT EXISTS findings (
  id                TEXT PRIMARY KEY,
  run_id            TEXT NOT NULL,
  rule_id           TEXT NOT NULL,
  code              TEXT NOT NULL,
  severity          TEXT NOT NULL,
  title             TEXT NOT NULL,
  detail            TEXT NOT NULL,
  source_ref_json   TEXT NOT NULL,
  evidence_json     TEXT,
  confidence        REAL,
  collapsed         INTEGER,
  source            TEXT NOT NULL,
  decision          TEXT,
  before_after_json TEXT,
  advice            TEXT
);
CREATE INDEX IF NOT EXISTS idx_findings_run ON findings(run_id);
CREATE INDEX IF NOT EXISTS idx_findings_rule ON findings(rule_id);

CREATE TABLE IF NOT EXISTS decisions (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL,
  finding_id   TEXT NOT NULL,
  operator     TEXT NOT NULL,
  at           TEXT NOT NULL,
  decision     TEXT NOT NULL,
  finding_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_decisions_run ON decisions(run_id);
CREATE INDEX IF NOT EXISTS idx_decisions_finding ON decisions(run_id, finding_id);

CREATE TABLE IF NOT EXISTS model_calls (
  request_id     TEXT PRIMARY KEY,
  rule_set_id    TEXT NOT NULL,
  model          TEXT NOT NULL,
  base_url_host  TEXT NOT NULL,
  prompt_hash    TEXT NOT NULL,
  latency_ms     INTEGER NOT NULL,
  status         TEXT NOT NULL,
  attempt        INTEGER NOT NULL,
  at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_calls_rule_set ON model_calls(rule_set_id);

CREATE TABLE IF NOT EXISTS bundles (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id           TEXT NOT NULL,
  rule_set_id      TEXT NOT NULL,
  bundle_id        TEXT NOT NULL,
  version          TEXT NOT NULL,
  bundle_sha256    TEXT NOT NULL,
  idempotency_key  TEXT NOT NULL UNIQUE,
  receipt_id       TEXT,
  status           TEXT NOT NULL,
  source_hash      TEXT NOT NULL,
  generated_at     TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  applied_at       TEXT,
  payload_json     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bundles_run ON bundles(run_id);
CREATE INDEX IF NOT EXISTS idx_bundles_rule_set ON bundles(rule_set_id, status);
CREATE INDEX IF NOT EXISTS idx_bundles_key ON bundles(idempotency_key);

CREATE TABLE IF NOT EXISTS audit (
  id             TEXT PRIMARY KEY,
  run_id         TEXT NOT NULL,
  rule_set_id    TEXT NOT NULL,
  source_hash    TEXT NOT NULL,
  rule_count     INTEGER NOT NULL,
  bundle_sha256  TEXT,
  receipt_id     TEXT,
  status         TEXT NOT NULL,
  detail         TEXT,
  at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_run ON audit(run_id);
CREATE INDEX IF NOT EXISTS idx_audit_rule_set ON audit(rule_set_id);

CREATE TABLE IF NOT EXISTS ruleset_baselines (
  rule_set_id  TEXT PRIMARY KEY,
  rules_json   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
`;

export class StateDatabase {
  readonly path: string;
  readonly db: DatabaseConnection;

  constructor(options: StateDatabaseOptions | string = {}) {
    const path = typeof options === 'string' ? options : (options.path ?? DEFAULT_DB_PATH);
    this.path = path;
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(STATE_SCHEMA);
  }

  /** 重新执行 schema 是安全的：全部 DDL 均为 IF NOT EXISTS。 */
  migrate(): void {
    this.db.exec(STATE_SCHEMA);
  }

  close(): void {
    this.db.close();
  }
}
