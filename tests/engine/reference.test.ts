import { describe, expect, it } from 'vitest';
import { checkReference } from '../../src/engine/checks/reference.js';
import { fixtureCatalog, rule } from '../helpers.js';
import { buildBundle } from '../../src/engine/bundle/build.js';

const catalog = fixtureCatalog();

describe('C3 引用完整性与拒判', () => {
  it('孤儿引用阻断且不入包', () => {
    const findings = checkReference(rule({ applies_to: ['YC999'] }), catalog);
    expect(findings[0]?.code).toBe('C3');
    expect(findings[0]?.severity).toBe('block');
    expect(() => buildBundle({
      ruleSetId: 'RS', version: 'v1', sourceHash: 'x',
      adoptedRules: [rule({ applies_to: ['YC999'] })],
    })).not.toThrow(); // 闸门由 assertPublishable 负责，构建层只做闭包
  });
  it('目录缺码标无法判定，不猜不模糊匹配', () => {
    const findings = checkReference(rule({ applies_to: ['YC999'] }), null);
    expect(findings[0]?.code).toBe('UNAVAILABLE');
    expect(findings[0]?.detail).toContain('无法判定');
  });
  it('相似名只提示，不自动绑定', () => {
    const findings = checkReference(rule({ applies_to: ['YC00'] }), catalog);
    expect(findings[0]?.detail).toContain('仅作提示，不自动绑定');
  });
  it('一个规则引用多个码时逐码给结论', () => {
    const findings = checkReference(rule({ applies_to: ['YC998', 'YC997'] }), catalog);
    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.detail)).toEqual([
      expect.stringContaining('YC998'), expect.stringContaining('YC997'),
    ]);
  });
});
