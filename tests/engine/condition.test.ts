import { describe, expect, it } from 'vitest';
import { evaluateCondition } from '../../src/engine/ruleset/condition.js';
import { rule } from '../helpers.js';

const ref = rule().source_ref;
const ctx = { tier: 'A', is_prescription: true, packaging_code: 'P-001', spec: '0.25g×24粒', days: 10 };

describe('条件谓词求值器', () => {
  it('算子与组合逻辑正确', () => {
    expect(evaluateCondition({ tier: 'A' }, ctx, ref)).toBe(true);
    expect(evaluateCondition({ not: { tier: 'A' } }, ctx, ref)).toBe(false);
    expect(evaluateCondition({ any: [{ tier: 'B' }, { is_prescription: true }] }, ctx, ref)).toBe(true);
    expect(evaluateCondition({ all: [{ spec: { contains: '0.25g' } }, { packaging_code: { prefix: 'P-' } }] }, ctx, ref)).toBe(true);
    expect(evaluateCondition({ days: { between: [1, 30] } }, ctx, ref)).toBe(true);
  });
  it('未知算子与未知字段报错并带行号', () => {
    expect(() => evaluateCondition({ tier: { weird: 'A' } }, ctx, ref)).toThrow(/E2002/);
    expect(() => evaluateCondition({ unknown_field: 1 }, ctx, ref)).toThrow(/E2002/);
    try { evaluateCondition({ unknown_field: 1 }, ctx, ref); } catch (err) {
      expect(String((err as Error).message)).toContain('fixture.yaml:4');
    }
  });
  it('缺字段判不可判定，不计入命中集', () => {
    expect(evaluateCondition({ packaging_code: 'P-001' }, { tier: 'A' }, ref)).toBe('unknown');
  });
  it('同一条件两次求值结果一致', () => {
    expect(evaluateCondition({ tier: 'A' }, ctx, ref)).toBe(evaluateCondition({ tier: 'A' }, ctx, ref));
  });
});
