import { ACTION_ALIASES, ACTIONS } from '../../shared/types.js';
import type { Finding, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';
import { validateRuleShape } from './schema.js';

/** 规则 condition 允许的键名（字典层白名单，未知键显式报错）。 */
export const CONDITION_KEYS = new Set([
  'code', 'name', 'spec', 'dosage_form', 'unit', 'packaging_code', 'packaging_code_prefix',
  'tier', 'is_prescription', 'is_active', 'action', 'rule_id', 'applies_to',
  'split_allowed', 'min_days', 'max_days', 'all', 'any', 'not', 'field', 'op', 'value',
]);

export const ATTRIBUTE_ENUMS: Record<string, readonly string[]> = {
  tier: ['A', 'B', 'C'],
  dosage_form: ['片', '胶囊', '缓释片', '肠溶胶囊', '混悬液', '酊剂'],
  action: ACTIONS,
};

export interface ValidationResult {
  errors: Finding[];
  hints: Finding[];
  normalizedAction?: string;
}

/**
 * 三层校验：结构层 E1xxx → 字典映射层 E2xxx → 业务层 E3xxx。
 * 逐层短路：上一层有阻断错误时不再进入下一层。
 */
export function validateRule(rule: Rule, options: { business?: boolean } = {}): ValidationResult {
  const hints: Finding[] = [];
  const errors = validateRuleShape(rule);
  if (errors.length > 0) return { errors, hints };

  // 字典映射层
  const actions = Array.isArray(rule.action) ? rule.action : [rule.action];
  for (const raw of actions) {
    if (!ACTION_ALIASES[String(raw)]) {
      errors.push(makeFinding({
        rule_id: rule.rule_id, code: 'E2XXX', title: '动作类别无法映射',
        detail: `E2001 无法把 ${String(raw)} 映射到发药 / 摆药 / 拆零 / 库存扣减 / 退药`,
        source_ref: rule.source_ref,
      }));
    }
  }
  for (const key of Object.keys(rule.condition)) {
    if (!CONDITION_KEYS.has(key)) {
      errors.push(makeFinding({
        rule_id: rule.rule_id, code: 'E2XXX', title: '条件键名不在白名单',
        detail: `E2002 未知条件键 ${key}，不支持的条件显式报错而非忽略`,
        source_ref: rule.source_ref,
      }));
    }
  }
  for (const [field, allowed] of Object.entries(ATTRIBUTE_ENUMS)) {
    const value = rule.condition[field];
    if (typeof value === 'string' && !allowed.includes(value)) {
      errors.push(makeFinding({
        rule_id: rule.rule_id, code: 'E2XXX', title: '药品属性枚举越界',
        detail: `E2003 ${field}=${value} 不在字典允许值内`,
        source_ref: rule.source_ref,
      }));
    }
  }
  for (const key of Object.keys(rule as unknown as Record<string, unknown>)) {
    if (!['rule_id', 'action', 'applies_to', 'condition', 'effect', 'basis', 'source_ref', 'normalized'].includes(key)) {
      hints.push(makeFinding({
        rule_id: rule.rule_id, code: 'C5', severity: 'info', title: '未知字段只记提示',
        detail: `字段 ${key} 未在 schema 登记，不阻断该条`,
        source_ref: rule.source_ref,
      }));
    }
  }
  if (errors.length > 0) return { errors, hints };

  // 业务层（可选，避免与 C6 重复；独立调用 validate 时默认开启）
  if (options.business !== false) {
    for (const field of ['source', 'clause'] as const) {
      if (!rule.basis?.[field]) {
        errors.push(makeFinding({
          rule_id: rule.rule_id, code: 'E3XXX', title: '业务校验未通过',
          detail: field === 'source' ? 'E3001 依据来源缺失' : 'E3002 依据条款缺失',
          source_ref: rule.source_ref,
        }));
      }
    }
  }
  return { errors, hints, normalizedAction: ACTION_ALIASES[String(actions[0])] };
}
