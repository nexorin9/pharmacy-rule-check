import { ACTION_ALIASES } from '../../shared/types.js';
import type { BundleRule, Finding, Rule, RuleBundle } from '../../shared/types.js';
import { AppError } from '../../shared/errors.js';
import { canonicalJson, sha256, shortHash } from '../../shared/hash.js';
import { BLOCKING_CODES } from '../../shared/types.js';

export interface BuildBundleOptions {
  ruleSetId: string;
  version: string;
  sourceHash: string;
  adoptedRules: Rule[];
  generatedAt?: string;
  scope?: string;
  rejectedCount?: number;
  catalogSize?: number;
  logger?: (line: string) => void;
}

export interface BuildResult {
  bundle: RuleBundle;
  counts: { included: number; trimmed: number; skipped: number };
}

/**
 * 规范化包体：哈希不包含 generated_at / bundle_id / sha / key 这类生成期字段，
 * 因此同一逻辑包两次构建的 bundle_sha256 与幂等键完全一致。
 */
export function canonicalBundleBody(bundle: RuleBundle): Record<string, unknown> {
  return {
    rule_set_id: bundle.rule_set_id,
    version: bundle.version,
    source_hash: bundle.source_hash,
    rules: bundle.rules,
    catalog_refs: bundle.catalog_refs,
  };
}

export function computeBundleHash(bundle: RuleBundle): string {
  return sha256(canonicalJson(canonicalBundleBody(bundle)));
}

export function computeIdempotencyKey(ruleSetId: string, bundleSha: string): string {
  return sha256(`${ruleSetId}|${bundleSha}`);
}

export function buildBundle(options: BuildBundleOptions): BuildResult {
  const rules: BundleRule[] = options.adoptedRules.map((rule) => ({
    rule_id: rule.rule_id,
    scope: options.scope ?? 'outpatient_pharmacy',
    action: ACTION_ALIASES[String(Array.isArray(rule.action) ? rule.action[0] : rule.action)] ?? String(rule.action),
    applies_to: [...rule.applies_to],
    condition: rule.condition,
    effect: rule.effect,
    basis: rule.basis ?? {},
    source_ref: { ...rule.source_ref },
  }));
  const refs = [...new Set(rules.flatMap((rule) => rule.applies_to))].sort();
  const adoptedRefs = [...new Set(options.adoptedRules.flatMap((rule) => rule.applies_to))].sort();
  if (canonicalJson(refs) !== canonicalJson(adoptedRefs)) {
    throw new AppError('E6002', 'catalog_refs 与采纳规则引用集合差集不为空');
  }

  const draft: RuleBundle = {
    bundle_id: `bundle-${shortHash(`${options.ruleSetId}|${options.version}`)}`,
    rule_set_id: options.ruleSetId,
    version: options.version,
    generated_at: options.generatedAt ?? new Date().toISOString(),
    source_hash: options.sourceHash,
    rules,
    catalog_refs: refs,
    bundle_sha256: '',
    idempotency_key: '',
  };
  const bundleSha = computeBundleHash(draft);
  draft.bundle_sha256 = bundleSha;
  draft.idempotency_key = computeIdempotencyKey(options.ruleSetId, bundleSha);

  const counts = {
    included: rules.length,
    trimmed: Math.max(0, (options.catalogSize ?? refs.length) - refs.length),
    skipped: options.rejectedCount ?? 0,
  };
  options.logger?.(`纳入 ${counts.included} 条 / 裁剪 ${counts.trimmed} 条 / 跳过 ${counts.skipped} 条`);
  return { bundle: draft, counts };
}

/** 发布前闸门：无勾选 / 阻断项 / 未采纳模型结论一律不得进包。 */
export function assertPublishable(adopted: Rule[], allFindings: Finding[], adoptedFindingIds: Set<string>): void {
  if (adopted.length === 0) throw new AppError('E6001');
  const blocking = allFindings.find(
    (f) => BLOCKING_CODES.includes(f.code) && (adoptedFindingIds.has(f.id) || adopted.some((r) => r.rule_id === f.rule_id)),
  );
  if (blocking) throw new AppError('E6002', `${blocking.code} ${blocking.title}`);
  const unadoptedModel = allFindings.find((f) => f.source === 'model' && f.decision !== 'adopted' && adoptedFindingIds.has(f.id));
  if (unadoptedModel) throw new AppError('E6002', '存在未采纳的模型结论');
}
