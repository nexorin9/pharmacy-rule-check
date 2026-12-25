import { AppError } from '../../shared/errors.js';
import type { SourceRef } from '../../shared/types.js';

export type TriState = true | false | 'unknown';

export const CONDITION_FIELDS = new Set([
  'code', 'name', 'spec', 'dosage_form', 'unit', 'packaging_code', 'tier',
  'is_prescription', 'is_active', 'action', 'rule_id', 'drug_code', 'event_id',
  'department', 'occurred_at', 'days', 'split_allowed', 'min_days', 'max_days',
]);

export const OPERATORS = new Set(['eq', 'ne', 'contains', 'prefix', 'gte', 'lte', 'gt', 'lt', 'between', 'in']);
const FIELD_ALIASES: Record<string, { field: string; op: string }> = {
  packaging_code_prefix: { field: 'packaging_code', op: 'prefix' },
};

type Ctx = Record<string, unknown>;

function fail(message: string, ref?: SourceRef): never {
  throw new AppError('E2002', ref ? `${ref.file}:${ref.line} ${message}` : message, ref);
}

function isMissing(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function compare(actual: unknown, op: string, expected: unknown, ref?: SourceRef): TriState {
  if (!OPERATORS.has(op)) fail(`未知算子 ${op}`, ref);
  if (isMissing(actual)) return 'unknown';
  switch (op) {
    case 'eq':
      if (typeof actual === 'boolean' && typeof expected === 'string') {
        return actual === (expected.toLowerCase() === 'true');
      }
      return String(actual) === String(expected);
    case 'ne':
      return String(actual) !== String(expected);
    case 'contains':
      if (Array.isArray(actual)) return actual.some((v) => String(v) === String(expected));
      if (typeof actual !== 'string' && typeof actual !== 'number') fail(`类型不匹配：contains 不能作用于 ${typeof actual}`, ref);
      return String(actual).includes(String(expected));
    case 'prefix':
      if (typeof actual !== 'string' && typeof actual !== 'number') fail('类型不匹配：prefix 需要字符串', ref);
      return String(actual).startsWith(String(expected));
    case 'in':
      if (!Array.isArray(expected)) fail('类型不匹配：in 需要数组', ref);
      return expected.some((v) => String(v) === String(actual));
    case 'gte': case 'lte': case 'gt': case 'lt': {
      const a = typeof actual === 'number' ? actual : Date.parse(String(actual));
      const b = typeof expected === 'number' ? expected : Date.parse(String(expected));
      if (!Number.isFinite(a) || !Number.isFinite(b)) fail(`类型不匹配：${op} 需要数值或时间`, ref);
      if (op === 'gte') return a >= b;
      if (op === 'lte') return a <= b;
      if (op === 'gt') return a > b;
      return a < b;
    }
    case 'between': {
      if (!Array.isArray(expected) || expected.length !== 2) fail('类型不匹配：between 需要二元数组', ref);
      const first = compare(actual, 'gte', expected[0], ref);
      const second = compare(actual, 'lte', expected[1], ref);
      return and3(first, second);
    }
    default:
      return fail(`不支持的算子 ${op}`, ref);
  }
}

function and3(...values: TriState[]): TriState {
  if (values.some((v) => v === false)) return false;
  if (values.some((v) => v === 'unknown')) return 'unknown';
  return true;
}

function or3(...values: TriState[]): TriState {
  if (values.some((v) => v === true)) return true;
  if (values.some((v) => v === 'unknown')) return 'unknown';
  return false;
}

function not3(value: TriState): TriState {
  if (value === 'unknown') return 'unknown';
  return !value;
}

function evalNode(node: unknown, ctx: Ctx, ref?: SourceRef): TriState {
  if (!node || typeof node !== 'object' || Array.isArray(node)) fail('条件节点必须是对象', ref);
  const obj = node as Record<string, unknown>;

  if (Array.isArray(obj.all)) return and3(...obj.all.map((n) => evalNode(n, ctx, ref)));
  if (Array.isArray(obj.any)) return or3(...obj.any.map((n) => evalNode(n, ctx, ref)));
  if (obj.not !== undefined) return not3(evalNode(obj.not, ctx, ref));

  if (typeof obj.field === 'string') {
    const field = obj.field;
    if (!CONDITION_FIELDS.has(field)) fail(`未知字段名 ${field}`, ref);
    return compare(ctx[field], String(obj.op ?? 'eq'), obj.value, ref);
  }

  const results: TriState[] = [];
  for (const [rawKey, rawValue] of Object.entries(obj)) {
    const alias = FIELD_ALIASES[rawKey];
    const field = alias?.field ?? rawKey;
    if (!CONDITION_FIELDS.has(field)) fail(`未知字段名 ${rawKey}`, ref);
    if (rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)) {
      for (const [op, expected] of Object.entries(rawValue as Record<string, unknown>)) {
        results.push(compare(ctx[field], alias?.op ?? op, expected, ref));
      }
    } else {
      results.push(compare(ctx[field], alias?.op ?? 'eq', rawValue, ref));
    }
  }
  return results.length === 0 ? true : and3(...results);
}

/**
 * 确定性条件求值：true / false / unknown 三态。
 * 未知算子、未知字段、类型不匹配一律显式报错，绝不默认判真。
 */
export function evaluateCondition(condition: Record<string, unknown>, ctx: Ctx, ref?: SourceRef): TriState {
  return evalNode(condition, ctx, ref);
}
