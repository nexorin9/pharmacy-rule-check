/** 降级编排：语义项整批未判定，下发包只含确定性子集，状态绝不误推进。 */
import { AppError } from '../shared/errors.js';
import type { AttributionPair, BundleRule, RunSummary } from '../shared/types.js';
import type { AttributionOutcome, MergePair } from './attribution.js';

export type DegradeStage = 'connect' | 'timeout' | 'protocol' | 'schema';

export interface DegradeCause {
  stage: DegradeStage;
  code: string;
  reason: string;
  at: string;
}

export interface SemanticSlot {
  key: string;
  kind: 'C9' | 'M2' | 'M3';
  status: 'undetermined';
}

export function classifyFailure(error: unknown): DegradeStage {
  if (!(error instanceof AppError)) return 'protocol';
  if (error.code === 'E5003') return /timeout|超时/i.test(error.detail ?? '') ? 'timeout' : 'connect';
  if (error.code === 'E5002') return /schema|校验/i.test(error.detail ?? '') ? 'schema' : 'protocol';
  return 'protocol';
}

export function makeDegradeCause(error: unknown, now: () => number = () => Date.now()): DegradeCause {
  const code = error instanceof AppError ? error.code : 'E5002';
  const reason = error instanceof Error ? error.message : String(error);
  return { stage: classifyFailure(error), code, reason, at: new Date(now()).toISOString() };
}

export function buildDeterministicBundle(
  rules: BundleRule[],
  options: { catalog_refs?: string[]; semantic_rule_ids?: string[] } = {},
): { rules: BundleRule[]; catalog_refs: string[]; semantic_included: false } {
  const semanticIds = new Set(options.semantic_rule_ids ?? []);
  const deterministic = rules.filter((rule) => !semanticIds.has(rule.rule_id));
  const catalogRefs = options.catalog_refs ?? [...new Set(deterministic.flatMap((rule) => rule.applies_to))];
  return { rules: deterministic, catalog_refs: catalogRefs, semantic_included: false };
}

export interface DegradeInput {
  run_id: string;
  rule_set_id: string;
  /** C1–C8 确定性通过的子集；语义规则 id 会被再次剔除。 */
  deterministic_rules: BundleRule[];
  cause: DegradeCause;
  semantic_rule_ids?: string[];
  catalog_refs?: string[];
  deterministic_findings?: Record<string, number>;
  source_hash?: string;
  elapsed_ms?: number;
  semantic_slots?: Array<{ key: string; kind: SemanticSlot['kind'] }>;
}

export interface DegradeResult {
  run: RunSummary;
  semantic: {
    status: 'undetermined' | 'determined';
    pairs: AttributionPair[];
    merges: MergePair[];
    slots: SemanticSlot[];
    stage?: DegradeStage;
    reason?: string;
  };
  bundle: ReturnType<typeof buildDeterministicBundle>;
  decisions: { auto_adopted: false; adoptions: [] };
  audit: {
    at: string;
    run_id: string;
    rule_set_id: string;
    status: 'degraded';
    cause: DegradeCause;
    note: string;
  };
  rerun_scope: 'semantic_only' | 'none';
}

export function applyDegradation(input: DegradeInput): DegradeResult {
  const bundle = buildDeterministicBundle(input.deterministic_rules, {
    catalog_refs: input.catalog_refs,
    semantic_rule_ids: input.semantic_rule_ids,
  });
  const slots: SemanticSlot[] = (input.semantic_slots ?? [{ key: 'C9', kind: 'C9' }]).map((slot) => ({
    key: slot.key,
    kind: slot.kind,
    status: 'undetermined',
  }));
  const run: RunSummary = {
    run_id: input.run_id,
    rule_set_id: input.rule_set_id,
    rule_count: input.deterministic_rules.length,
    findings: input.deterministic_findings ?? {},
    bundled_count: bundle.rules.length,
    elapsed_ms: input.elapsed_ms ?? 0,
    status: 'degraded',
    degraded_reason: input.cause.reason,
  };
  return {
    run,
    semantic: {
      status: 'undetermined',
      pairs: [],
      merges: [],
      slots,
      stage: input.cause.stage,
      reason: input.cause.reason,
    },
    bundle,
    decisions: { auto_adopted: false, adoptions: [] },
    audit: {
      at: input.cause.at,
      run_id: input.run_id,
      rule_set_id: input.rule_set_id,
      status: 'degraded',
      cause: input.cause,
      note: `本次已降级：语义互斥项未判定（${input.cause.stage}）`,
    },
    rerun_scope: 'semantic_only',
  };
}

/** 模型恢复后重跑只补语义项；确定性下发包保持同一引用，不重复下发。 */
export function finalizeSemanticRerun(base: DegradeResult, semantic: AttributionOutcome | { pairs: AttributionPair[]; merges: MergePair[] }): DegradeResult {
  const run: RunSummary = { ...base.run, status: 'completed' };
  delete run.degraded_reason;
  return {
    ...base,
    run,
    semantic: {
      status: 'determined',
      pairs: semantic.pairs,
      merges: semantic.merges,
      slots: [],
    },
    // bundle 与 decisions 原样保留：确定性子集不重发，也不自动产生采纳记录。
    bundle: base.bundle,
    decisions: base.decisions,
    rerun_scope: 'none',
  };
}

export function needsSemanticRerun(result: DegradeResult): boolean {
  return result.run.status === 'degraded' && result.semantic.status === 'undetermined';
}
