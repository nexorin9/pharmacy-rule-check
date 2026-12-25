import type { Finding, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';

export interface NormalizeResult {
  rule: Rule;
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  warnings: Finding[];
}

/** 样例类字段不递归改写（对齐源产品 DATA_KEYS 白名单的可观察行为）。 */
export const SAMPLE_KEYS = new Set(['example', 'default', 'enum', 'examples']);

const BOOLEAN_LITERALS: Record<string, boolean> = {
  yes: true, no: false, true: true, false: false, '是': true, '否': false, '1': true, '0': false,
};

function normalizeScalar(value: unknown, key: string): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (/^(is_|has_|allow|split_allowed|_allowed)/.test(key) && Object.hasOwn(BOOLEAN_LITERALS, trimmed.toLowerCase())) {
    return BOOLEAN_LITERALS[trimmed.toLowerCase()]!;
  }
  return trimmed;
}

function normalizeTree(value: unknown, key: string, changes: Array<{ field: string; before: unknown; after: unknown }>, warnings: Finding[], rule: Rule, path: string): unknown {
  if (SAMPLE_KEYS.has(key)) return value;
  if (typeof value === 'string') {
    const next = normalizeScalar(value, key);
    if (next !== value) changes.push({ field: path, before: value, after: next });
    return next;
  }
  if (Array.isArray(value)) {
    const nonNull = value.filter((v) => v !== null && v !== undefined);
    if (nonNull.length !== value.length && nonNull.length <= 1) {
      const next = nonNull.length === 1 ? normalizeTree(nonNull[0], key, changes, warnings, rule, path) : null;
      changes.push({ field: path, before: value, after: next });
      return next;
    }
    if (new Set(value.map((v) => typeof v)).size > 1) {
      warnings.push(makeFinding({
        rule_id: rule.rule_id, code: 'C5', severity: 'warning', title: '字段出现真多类型',
        detail: `${path} 出现真多类型（多种类型），保留原值不静默改写`,
        source_ref: rule.source_ref,
      }));
      return value;
    }
    return value.map((v, i) => normalizeTree(v, key, changes, warnings, rule, `${path}[${i}]`));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k, normalizeTree(v, k, changes, warnings, rule, path ? `${path}.${k}` : k),
      ]),
    );
  }
  return value;
}

/** C5：归一字段写法，不改实体绑定（applies_to 中的院内码原样保留）。 */
export function normalizeRule(rule: Rule): NormalizeResult {
  const changes: Array<{ field: string; before: unknown; after: unknown }> = [];
  const warnings: Finding[] = [];
  const condition = normalizeTree(rule.condition, 'condition', changes, warnings, rule, 'condition') as Record<string, unknown>;
  const effect = normalizeTree(rule.effect, 'effect', changes, warnings, rule, 'effect') as Record<string, unknown>;
  return {
    rule: { ...rule, condition, effect, normalized: true },
    changes,
    warnings,
  };
}
