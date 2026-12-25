import { describe, expect, it } from 'vitest';
import { checkBasis } from '../../src/engine/checks/basis.js';
import { buildBundle } from '../../src/engine/bundle/build.js';
import { rule } from '../helpers.js';

describe('C6 依据来源必填', () => {
  it('缺 source 阻断', () => {
    const findings = checkBasis(rule({ basis: { clause: '第7条' } }));
    expect(findings[0]?.code).toBe('C6');
    expect(findings[0]?.detail).toContain('basis.source');
  });
  it('缺 clause 阻断', () => {
    expect(checkBasis(rule({ basis: { source: '制度' } }))[0]?.detail).toContain('basis.clause');
  });
  it('两者齐全放行', () => {
    expect(checkBasis(rule())).toEqual([]);
  });
  it('依据原样进入规则包', () => {
    const basis = { source: '门诊药房发药规则制度', clause: '第3条' };
    const { bundle } = buildBundle({ ruleSetId: 'RS', version: 'v1', sourceHash: 'h', adoptedRules: [rule({ basis })] });
    expect(bundle.rules[0]?.basis).toEqual(basis);
  });
});
