import { describe, expect, it } from 'vitest';
import { checkActionGroups, checkOwnership } from '../../src/engine/checks/ownership.js';
import { rule } from '../helpers.js';

/** 对照源行为（split-spec.mjs:56/82/90/96/99）：唯一归属、catch-all 兜底、组名重名。 */
describe('golden · 归属唯一性源行为对照', () => {
  it('源行为：一条操作只落一个分组 → 本产品唯一归属放行', () => {
    expect(checkOwnership(rule())).toEqual([]);
  });
  it('源行为：无组且无 catch-all 记问题 → 本产品 C2 逐条阻断', () => {
    expect(checkOwnership(rule({ action: '' }))[0]?.code).toBe('C2');
  });
  it('源行为：catch-all 兜底 → 本产品 catch_all 规则不报漏管', () => {
    expect(checkOwnership(rule({ action: '', catch_all: true } as never))).toEqual([]);
  });
  it('源行为：组名重名失败 → 本产品 C1 组名重复结论', () => {
    const findings = checkActionGroups([rule(), rule({ rule_id: 'R-2' })]).findings;
    expect(findings[0]?.code).toBe('C1');
    expect(findings[0]?.detail).toContain('组名不得重复');
  });
});
