import { describe, expect, it } from 'vitest';
import { checkReference } from '../../src/engine/checks/reference.js';
import { fixtureCatalog, rule } from '../helpers.js';

/** 对照源行为（split-spec.mjs:126/145）：引用解析不到即拒收。 */
describe('golden · 未解析即拒收', () => {
  it('源行为：依赖未解析整批拒收 → 本产品孤儿引用逐条阻断且不入包', () => {
    const findings = checkReference(rule({ applies_to: ['YC999'] }), fixtureCatalog());
    expect(findings[0]?.code).toBe('C3');
    expect(findings[0]?.severity).toBe('block');
  });
  it('刻意差异：目录未拉到时标无法判定而非孤儿引用', () => {
    expect(checkReference(rule({ applies_to: ['YC999'] }), null)[0]?.code).toBe('UNAVAILABLE');
  });
});
