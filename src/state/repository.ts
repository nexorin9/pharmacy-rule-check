import { randomUUID } from 'node:crypto';
import { AppError } from '../shared/errors.js';
import { canonicalJson } from '../shared/hash.js';
import type {
  AuditEntry,
  DecisionRecord,
  Finding,
  FindingCode,
  FindingSource,
  ModelCallMeta,
  RuleBundle,
  RunStatus,
  RunSummary,
  Severity,
} from '../shared/types.js';
import { StateDatabase, type StateDatabaseOptions } from './db.js';

type Row = Record<string, unknown>;

/** allRows 只允许扫描本地状态表，表名不可参数化，故走白名单。 */
export const STATE_TABLES = [
  'runs',
  'findings',
  'decisions',
  'model_calls',
  'bundles',
  'audit',
  'ruleset_baselines',
] as const;

const RUN_STATUSES: readonly RunStatus[] = [
  'triggered', 'running', 'completed', 'degraded', 'error', 'terminated', 'pending_writeback',
];

/**
 * 扫描状态机：running 是可派发出口；下发阶段失败时 completed / degraded 也可转入
 * pending_writeback 等待续跑，续跑后回到 completed / degraded。
 */
const LEGAL_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  triggered: ['running'],
  running: ['completed', 'degraded', 'error', 'terminated', 'pending_writeback'],
  pending_writeback: ['completed', 'degraded'],
  completed: ['pending_writeback'],
  degraded: ['pending_writeback'],
  error: [],
  terminated: [],
};

/** 非法状态迁移复用 E7002：拒绝在状态未就绪时推进/回退。 */
const INVALID_TRANSITION = 'E7002';

export interface StoredBundle {
  id: number;
  runId: string;
  ruleSetId: string;
  bundleId: string;
  version: string;
  bundleSha256: string;
  idempotencyKey: string;
  receiptId?: string;
  status: string;
  sourceHash: string;
  generatedAt: string;
  createdAt: string;
  appliedAt?: string;
  bundle: RuleBundle;
}

function now(): string {
  return new Date().toISOString();
}

function str(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return String(value);
  return '';
}

function optStr(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function intOf(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  return 0;
}

function optNum(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  return undefined;
}

function statusOf(value: unknown): RunStatus {
  const candidate = str(value);
  return RUN_STATUSES.includes(candidate as RunStatus) ? (candidate as RunStatus) : 'error';
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** 把 node:sqlite 的非 JSON 原生值收敛成可安全序列化/扫描的标量。 */
function safeValue(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('base64');
  return value;
}

function runFromRow(row: Row): RunSummary {
  const summary: RunSummary = {
    run_id: str(row.run_id),
    rule_set_id: str(row.rule_set_id),
    rule_count: intOf(row.rule_count),
    findings: parseJson<Record<string, number>>(row.findings_json, {}),
    bundled_count: intOf(row.bundled_count),
    elapsed_ms: intOf(row.elapsed_ms),
    status: statusOf(row.status),
  };
  summary.degraded_reason = optStr(row.degraded_reason);
  summary.window_days = optNum(row.window_days);
  return summary;
}

function findingFromRow(row: Row): Finding {
  const finding: Finding = {
    id: str(row.id),
    rule_id: str(row.rule_id),
    code: str(row.code) as FindingCode,
    severity: str(row.severity) as Severity,
    title: str(row.title),
    detail: str(row.detail),
    source_ref: parseJson(row.source_ref_json, { file: '', line: 0 }),
    source: str(row.source) as FindingSource,
  };
  if (typeof row.evidence_json === 'string') {
    finding.evidence = parseJson(row.evidence_json, [] as NonNullable<Finding['evidence']>);
  }
  finding.confidence = optNum(row.confidence);
  if (row.collapsed !== null && row.collapsed !== undefined) finding.collapsed = intOf(row.collapsed) !== 0;
  const decision = optStr(row.decision);
  if (decision === 'adopted' || decision === 'ignored' || decision === 'withdrawn') finding.decision = decision;
  if (typeof row.before_after_json === 'string') {
    finding.before_after = parseJson(row.before_after_json, [] as NonNullable<Finding['before_after']>);
  }
  finding.advice = optStr(row.advice);
  return finding;
}

function decisionFromRow(row: Row): DecisionRecord {
  const decision = optStr(row.decision);
  return {
    id: str(row.id),
    run_id: str(row.run_id),
    finding_id: str(row.finding_id),
    operator: str(row.operator),
    at: str(row.at),
    decision: decision === 'adopt' || decision === 'ignore' || decision === 'withdraw' ? decision : 'ignore',
    finding_hash: str(row.finding_hash),
  };
}

function auditFromRow(row: Row): AuditEntry {
  const entry: AuditEntry = {
    id: str(row.id),
    run_id: str(row.run_id),
    rule_set_id: str(row.rule_set_id),
    source_hash: str(row.source_hash),
    rule_count: intOf(row.rule_count),
    status: str(row.status),
    at: str(row.at),
  };
  entry.bundle_sha256 = optStr(row.bundle_sha256);
  entry.receipt_id = optStr(row.receipt_id);
  entry.detail = optStr(row.detail);
  return entry;
}

function storedBundleFromRow(row: Row): StoredBundle {
  const bundle: StoredBundle = {
    id: intOf(row.id),
    runId: str(row.run_id),
    ruleSetId: str(row.rule_set_id),
    bundleId: str(row.bundle_id),
    version: str(row.version),
    bundleSha256: str(row.bundle_sha256),
    idempotencyKey: str(row.idempotency_key),
    status: str(row.status),
    sourceHash: str(row.source_hash),
    generatedAt: str(row.generated_at),
    createdAt: str(row.created_at),
    bundle: parseJson<RuleBundle>(row.payload_json, {
      bundle_id: '', rule_set_id: '', version: '', generated_at: '', source_hash: '',
      rules: [], catalog_refs: [], bundle_sha256: '', idempotency_key: '',
    }),
  };
  bundle.receiptId = optStr(row.receipt_id);
  bundle.appliedAt = optStr(row.applied_at);
  return bundle;
}

/** 本地状态仓储：所有写入均只取白名单字段，绝不落凭据 / prompt 全文 / 患者字段。 */
export class Repository {
  readonly database: StateDatabase;

  constructor(source: StateDatabase | StateDatabaseOptions | string = {}) {
    if (source instanceof StateDatabase) {
      this.database = source;
    } else if (typeof source === 'string') {
      this.database = new StateDatabase({ path: source });
    } else {
      this.database = new StateDatabase(source);
    }
  }

  get db(): StateDatabase['db'] {
    return this.database.db;
  }

  close(): void {
    this.database.close();
  }

  createRun(runId: string, ruleSetId: string): void {
    const at = now();
    this.db.prepare(`
      INSERT OR IGNORE INTO runs
        (run_id, rule_set_id, rule_count, findings_json, bundled_count, elapsed_ms, status, degraded_reason, window_days, created_at, updated_at)
      VALUES (?, ?, 0, '{}', 0, 0, 'triggered', NULL, NULL, ?, ?)
    `).run(runId, ruleSetId, at, at);
  }

  transitionRun(runId: string, status: RunStatus): void {
    const row = this.db.prepare('SELECT status FROM runs WHERE run_id = ?').get(runId);
    if (!row) throw new AppError(INVALID_TRANSITION, `run ${runId} 不存在`);
    const from = statusOf(row['status']);
    if (!LEGAL_TRANSITIONS[from].includes(status)) {
      throw new AppError(INVALID_TRANSITION, `run ${runId} 非法状态迁移 ${from} → ${status}`);
    }
    this.db.prepare('UPDATE runs SET status = ?, updated_at = ? WHERE run_id = ?').run(status, now(), runId);
  }

  getRun(runId: string): RunSummary | undefined {
    const row = this.db.prepare('SELECT * FROM runs WHERE run_id = ?').get(runId);
    return row ? runFromRow(row) : undefined;
  }

  saveFindings(runId: string, findings: Finding[]): void {
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO findings
        (id, run_id, rule_id, code, severity, title, detail, source_ref_json, evidence_json,
         confidence, collapsed, source, decision, before_after_json, advice)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const finding of findings) {
      insert.run(
        finding.id,
        runId,
        finding.rule_id,
        finding.code,
        finding.severity,
        finding.title,
        finding.detail,
        canonicalJson(finding.source_ref),
        finding.evidence ? canonicalJson(finding.evidence) : null,
        finding.confidence ?? null,
        finding.collapsed === undefined ? null : (finding.collapsed ? 1 : 0),
        finding.source,
        finding.decision ?? null,
        finding.before_after ? canonicalJson(finding.before_after) : null,
        finding.advice ?? null,
      );
    }
  }

  listFindings(runId: string): Finding[] {
    const rows = this.db.prepare('SELECT * FROM findings WHERE run_id = ? ORDER BY id').all(runId);
    return rows.map(findingFromRow);
  }

  /** 决策只增不改：INSERT 后不再 UPDATE / DELETE。 */
  recordDecision(record: DecisionRecord): void {
    this.db.prepare(`
      INSERT INTO decisions (id, run_id, finding_id, operator, at, decision, finding_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(record.id, record.run_id, record.finding_id, record.operator, record.at, record.decision, record.finding_hash);
  }

  listDecisions(runId: string): DecisionRecord[] {
    // 只增表按 rowid 即插入顺序，避免同一毫秒内时间戳相同导致撤回被误判为旧记录。
    const rows = this.db.prepare('SELECT * FROM decisions WHERE run_id = ? ORDER BY rowid').all(runId);
    return rows.map(decisionFromRow);
  }

  /** 撤回 = 追加一条反向决策，原采纳记录保持原样。 */
  withdrawDecision(decisionId: string, operator: string, at: string): DecisionRecord {
    const row = this.db.prepare('SELECT * FROM decisions WHERE id = ?').get(decisionId);
    if (!row) throw new AppError(INVALID_TRANSITION, `决策 ${decisionId} 不存在`);
    const original = decisionFromRow(row);
    const withdrawal: DecisionRecord = {
      id: `dec-${randomUUID()}`,
      run_id: original.run_id,
      finding_id: original.finding_id,
      operator,
      at,
      decision: 'withdraw',
      finding_hash: original.finding_hash,
    };
    this.recordDecision(withdrawal);
    return withdrawal;
  }

  recordModelCall(meta: ModelCallMeta): void {
    // 字段白名单：即便调用方额外塞入 token / prompt，也不会进入库。
    this.db.prepare(`
      INSERT INTO model_calls
        (request_id, rule_set_id, model, base_url_host, prompt_hash, latency_ms, status, attempt, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      meta.request_id, meta.rule_set_id, meta.model, meta.base_url_host, meta.prompt_hash,
      meta.latency_ms, meta.status, meta.attempt, now(),
    );
  }

  /** 审计只增不改：INSERT 后不再 UPDATE / DELETE。 */
  recordAudit(entry: AuditEntry): void {
    this.db.prepare(`
      INSERT INTO audit
        (id, run_id, rule_set_id, source_hash, rule_count, bundle_sha256, receipt_id, status, detail, at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id, entry.run_id, entry.rule_set_id, entry.source_hash, entry.rule_count,
      entry.bundle_sha256 ?? null, entry.receipt_id ?? null, entry.status, entry.detail ?? null, entry.at,
    );
  }

  listAudit(runId?: string): AuditEntry[] {
    const rows = runId === undefined
      ? this.db.prepare('SELECT * FROM audit ORDER BY at, id').all()
      : this.db.prepare('SELECT * FROM audit WHERE run_id = ? ORDER BY at, id').all(runId);
    return rows.map(auditFromRow);
  }

  /**
   * 同一幂等键只保留一行：重复下发仅更新回执状态，不写第二份生效版本、
   * 也不改动原始包体（已下发包不回滚）。
   */
  saveBundle(runId: string, bundle: RuleBundle, status = 'built', receiptId?: string): void {
    const existing = this.getBundleByKey(bundle.idempotency_key);
    if (existing) {
      const appliedAt = status === 'applied' ? (existing.appliedAt ?? now()) : existing.appliedAt;
      this.db.prepare(`
        UPDATE bundles SET status = ?, receipt_id = ?, applied_at = ? WHERE idempotency_key = ?
      `).run(status, receiptId ?? existing.receiptId ?? null, appliedAt ?? null, bundle.idempotency_key);
      return;
    }
    this.db.prepare(`
      INSERT INTO bundles
        (run_id, rule_set_id, bundle_id, version, bundle_sha256, idempotency_key,
         receipt_id, status, source_hash, generated_at, created_at, applied_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      runId, bundle.rule_set_id, bundle.bundle_id, bundle.version, bundle.bundle_sha256,
      bundle.idempotency_key, receiptId ?? null, status, bundle.source_hash, bundle.generated_at,
      now(), status === 'applied' ? now() : null, canonicalJson(bundle),
    );
  }

  getBundleByKey(idempotencyKey: string): StoredBundle | undefined {
    const row = this.db.prepare('SELECT * FROM bundles WHERE idempotency_key = ?').get(idempotencyKey);
    return row ? storedBundleFromRow(row) : undefined;
  }

  getLatestAppliedBundle(ruleSetId: string): StoredBundle | undefined {
    const row = this.db.prepare(`
      SELECT * FROM bundles WHERE rule_set_id = ? AND status = 'applied'
      ORDER BY applied_at DESC, id DESC LIMIT 1
    `).get(ruleSetId);
    return row ? storedBundleFromRow(row) : undefined;
  }

  listPendingWriteback(): RunSummary[] {
    const rows = this.db.prepare(`
      SELECT * FROM runs WHERE status = 'pending_writeback' ORDER BY updated_at DESC
    `).all();
    return rows.map(runFromRow);
  }

  replaceRulesetBaseline(ruleSetId: string, rulesJson: string): void {
    this.db.prepare(`
      INSERT INTO ruleset_baselines (rule_set_id, rules_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(rule_set_id) DO UPDATE SET rules_json = excluded.rules_json, updated_at = excluded.updated_at
    `).run(ruleSetId, rulesJson, now());
  }

  getRulesetBaseline(ruleSetId: string): string | undefined {
    const row = this.db.prepare('SELECT rules_json FROM ruleset_baselines WHERE rule_set_id = ?').get(ruleSetId);
    return optStr(row?.['rules_json']);
  }

  /** 安全扫描入口：白名单表全量读取，值已归一为可 JSON 序列化的标量。 */
  allRows(table: string): Row[] {
    if (!(STATE_TABLES as readonly string[]).includes(table)) {
      throw new AppError('E7001', `表 ${table} 不在本地状态白名单`);
    }
    const rows = this.db.prepare(`SELECT * FROM ${table}`).all() as Row[];
    return rows.map((row) => Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key, safeValue(value)]),
    ));
  }

  listTables(): readonly string[] {
    return STATE_TABLES;
  }
}
