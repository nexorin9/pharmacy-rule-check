import { describe, expect, it } from 'vitest';
import { validateRule } from '../../src/engine/ruleset/validate.js';
import { rule } from '../helpers.js';

describe('三层校验分层', () => {
  it('结构层：缺字段阻断并带行号', () => {
    const findings = validateRule(rule({ applies_to: [] })).errors;
    expect(findings.some((f) => f.code === 'E1XXX' && f.detail.includes('E1002'))).toBe(true);
    expect(findings[0]?.source_ref.line).toBe(4);
  });
  it('字典层：动作越界与未知条件键阻断', () => {
    const badAction = validateRule(rule({ action: '未知动作' })).errors;
    expect(badAction.some((f) => f.code === 'E2XXX' && f.detail.includes('E2001'))).toBe(true);
    const badCondition = validateRule(rule({ condition: { unknown_key: 1 } })).errors;
    expect(badCondition.some((f) => f.detail.includes('E2002'))).toBe(true);
  });
  it('业务层：缺依据返回 E3XXX', () => {
    const findings = validateRule(rule({ basis: { clause: '第7条' } })).errors;
    expect(findings.some((f) => f.code === 'E3XXX' && f.detail.includes('E3001'))).toBe(true);
  });
  it('未知字段只记提示，不阻断', () => {
    const result = validateRule(rule({ extra_field: 'x' } as never));
    expect(result.errors).toEqual([]);
    expect(result.hints.some((f) => f.title.includes('未知字段'))).toBe(true);
  });
  it('枚举越界阻断该条', () => {
    expect(validateRule(rule({ condition: { tier: 'Z' } })).errors.some((f) => f.detail.includes('E2003'))).toBe(true);
  });
});
