import { describe, expect, it } from 'vitest';
import { checkCodec, checkCoverage } from '../../src/engine/checks/coverage.js';
import { fixtureCatalog, fixtureRules, rule } from '../helpers.js';

const catalog = fixtureCatalog();

describe('C4 双向覆盖与编码口径', () => {
  it('未覆盖清单正确且不阻断进包', () => {
    const findings = checkCoverage(fixtureRules(), catalog);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.code === 'C4' && f.severity === 'info')).toBe(true);
    expect(findings.map((f) => f.rule_id)).toEqual([...findings.map((f) => f.rule_id)].sort());
  });
  it('别名相同不误报未覆盖', () => {
    const rules = fixtureRules().map((r) => ({ ...r, condition: { name: '阿莫西林胶囊' } }));
    expect(checkCoverage(rules, catalog).some((f) => f.rule_id === 'YC001')).toBe(false);
  });
  it('医保码混用记提示且不自动换码', () => {
    const mixed = rule({ applies_to: ['12345678901234567890123'] });
    const findings = checkCodec(mixed);
    expect(findings[0]?.code).toBe('CODEC');
    expect(mixed.applies_to).toEqual(['12345678901234567890123']);
  });
});
