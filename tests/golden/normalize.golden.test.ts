import { describe, expect, it } from 'vitest';
import { normalizeRule } from '../../src/engine/ruleset/normalize.js';
import { rule } from '../helpers.js';

/** 对照源行为（split-spec.mjs:20/177/183/187）：nullable 折叠、样例键白名单、真多类型 warning。 */
describe('golden · 字段归一源行为对照', () => {
  it('nullable 折叠为单值', () => {
    expect(normalizeRule(rule({ condition: { tier: ['A', null] } })).rule.condition.tier).toBe('A');
  });
  it('样例类字段白名单不误伤', () => {
    const result = normalizeRule(rule({ condition: { enum: [' YES '] } }));
    expect(result.rule.condition.enum).toEqual([' YES ']);
  });
  it('真多类型只 warning 不静默改', () => {
    const value = [1, 'A'];
    const result = normalizeRule(rule({ condition: { tier: value } }));
    expect(result.rule.condition.tier).toEqual(value);
    expect(result.warnings[0]?.code).toBe('C5');
  });
});
