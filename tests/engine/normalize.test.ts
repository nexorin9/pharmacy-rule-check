import { describe, expect, it } from 'vitest';
import { normalizeRule } from '../../src/engine/ruleset/normalize.js';
import { rule } from '../helpers.js';

describe('C5 字段写法归一', () => {
  it('归一前后对照正确且实体绑定不变', () => {
    const result = normalizeRule(rule({ condition: { split_allowed: ' YES ' } }));
    expect(result.rule.condition.split_allowed).toBe(true);
    expect(result.changes.some((c) => c.field === 'condition.split_allowed')).toBe(true);
    expect(result.rule.applies_to).toEqual(['YC001']);
  });
  it('nullable 折叠为单值', () => {
    const result = normalizeRule(rule({ condition: { tier: ['A', null] } }));
    expect(result.rule.condition.tier).toBe('A');
  });
  it('真多类型保留原值并 warning', () => {
    const value = ['A', 1];
    const result = normalizeRule(rule({ condition: { tier: value } }));
    expect(result.rule.condition.tier).toEqual(value);
    expect(result.warnings.some((f) => f.detail.includes('真多类型'))).toBe(true);
  });
  it('样例类字段不被误改', () => {
    const result = normalizeRule(rule({ condition: { example: { split_allowed: ' YES ' } } }));
    expect((result.rule.condition.example as Record<string, unknown>).split_allowed).toBe(' YES ');
  });
});
