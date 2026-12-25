/** 门诊药房发药规则校验 · 全局数据契约（与 spec.md §2 逐字对齐） */

export const ACTIONS = ['dispensing', 'preparing', 'splitting', 'stock_deduct', 'returning'] as const;
export type Action = (typeof ACTIONS)[number];

export const ACTION_LABELS: Record<Action, string> = {
  dispensing: '发药',
  preparing: '摆药',
  splitting: '拆零',
  stock_deduct: '库存扣减',
  returning: '退药',
};

export const ACTION_ALIASES: Record<string, Action> = {
  发药: 'dispensing', dispensing: 'dispensing',
  摆药: 'preparing', preparing: 'preparing',
  拆零: 'splitting', splitting: 'splitting',
  库存扣减: 'stock_deduct', stock_deduct: 'stock_deduct', stockdeduct: 'stock_deduct',
  退药: 'returning', returning: 'returning',
};

export interface SourceRef {
  file: string;
  line: number;
  quote?: string;
}

export interface Basis {
  source?: string;
  clause?: string;
}

export interface Rule {
  rule_id: string;
  action: string | string[];
  applies_to: string[];
  condition: Record<string, unknown>;
  effect: Record<string, unknown>;
  basis?: Basis;
  source_ref: SourceRef;
  /** 归一后的字段（归一前后对照见 finding.detail） */
  normalized?: boolean;
}

export interface RuleSet {
  rule_set_id: string;
  scope: string;
  rules: Rule[];
  sourceFiles: string[];
  /** 源文件 sha256：rule_set_id + 文件内容 */
  source_hash?: string;
}

export interface CatalogItem {
  code: string;
  name: string;
  spec: string;
  dosage_form: string;
  unit: string;
  packaging_code?: string;
  tier?: string;
  is_prescription?: boolean;
  is_active?: boolean;
  updated_at?: string;
}

export interface DispenseEvent {
  event_id: string;
  drug_code: string;
  action: string;
  rule_id?: string;
  department?: string;
  occurred_at: string;
}

export type FindingCode =
  | 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7' | 'C8' | 'C9'
  | 'CODEC' | 'UNAVAILABLE' | 'DIFF' | 'E1XXX' | 'E2XXX' | 'E3XXX';

export const BLOCKING_CODES: FindingCode[] = ['C1', 'C2', 'C3', 'C6', 'E1XXX', 'E2XXX', 'E3XXX'];
export type Severity = 'block' | 'warning' | 'info';
export type FindingSource = 'deterministic' | 'model';

export interface Finding {
  id: string;
  rule_id: string;
  code: FindingCode;
  severity: Severity;
  title: string;
  detail: string;
  source_ref: SourceRef;
  evidence?: Array<{ file: string; line: number; quote: string }>;
  confidence?: number;
  collapsed?: boolean;
  source: FindingSource;
  /** 模型结论默认未采纳；确定性结论默认进人工确认清单，采纳后才进包 */
  decision?: 'adopted' | 'ignored' | 'withdrawn';
  before_after?: Array<{ field: string; before: unknown; after: unknown }>;
  advice?: string;
}

export interface BundleRule {
  rule_id: string;
  scope: string;
  action: string;
  applies_to: string[];
  condition: Record<string, unknown>;
  effect: Record<string, unknown>;
  basis: Basis;
  source_ref: SourceRef;
}

export interface RuleBundle {
  bundle_id: string;
  rule_set_id: string;
  version: string;
  generated_at: string;
  source_hash: string;
  rules: BundleRule[];
  catalog_refs: string[];
  bundle_sha256: string;
  idempotency_key: string;
}

export type RunStatus = 'triggered' | 'running' | 'completed' | 'degraded' | 'error' | 'terminated' | 'pending_writeback';

export interface RunSummary {
  run_id: string;
  rule_set_id: string;
  rule_count: number;
  findings: Record<string, number>;
  bundled_count: number;
  elapsed_ms: number;
  status: RunStatus;
  degraded_reason?: string;
  window_days?: number;
}

export interface HitSet {
  window_start: string;
  window_end: string;
  window_days: number;
  hits: Array<{ rule_id: string; event_id: string; drug_code: string; action: string }>;
  undetermined: number;
}

export interface CompareDiff {
  kind: 'recomputed_extra' | 'events_extra' | 'action_mismatch';
  rule_id: string;
  event_id: string;
  reason: string;
}

export interface DecisionRecord {
  id: string;
  run_id: string;
  finding_id: string;
  operator: string;
  at: string;
  decision: 'adopt' | 'ignore' | 'withdraw';
  finding_hash: string;
}

export interface AuditEntry {
  id: string;
  run_id: string;
  rule_set_id: string;
  source_hash: string;
  rule_count: number;
  bundle_sha256?: string;
  receipt_id?: string;
  status: string;
  detail?: string;
  at: string;
}

export interface ModelCallMeta {
  request_id: string;
  rule_set_id: string;
  model: string;
  base_url_host: string;
  prompt_hash: string;
  latency_ms: number;
  status: string;
  attempt: number;
}

export interface AttributionPair {
  rule_a: string;
  rule_b: string;
  conflict_type: string;
  reason: string;
  evidence: Array<{ file: string; line: number; quote: string }>;
  confidence: number;
}

export interface AttributionResult {
  pairs: AttributionPair[];
  merges: Array<{ left: string; right: string; reason: string }>;
}
