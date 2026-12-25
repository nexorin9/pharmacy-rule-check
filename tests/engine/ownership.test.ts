import { describe, expect, it } from 'vitest';
import { checkActionGroups, checkOwnership } from '../../src/engine/checks/ownership.js';
import { rule } from '../helpers.js';

describe('C1/C2 归属唯一性', () => {
  it('唯一归属放行', () => {
    expect(checkOwnership(rule())).toEqual([]);
  });
  it('重复归属 → C1 含两个动作与 source_ref', () => {
    const findings = checkOwnership(rule({ action: ['splitting', 'dispensing'] }));
    expect(findings[0]?.code).toBe('C1');
    expect(findings[0]?.detail).toContain('拆零');
    expect(findings[0]?.detail).toContain('发药');
    expect(findings[0]?.source_ref.line).toBe(4);
  });
  it('无归属 → C2', () => {
    expect(checkOwnership(rule({ action: '' }))[0]?.code).toBe('C2');
  });
  it('catch-all 兜底不报漏管', () => {
    expect(checkOwnership(rule({ action: '', catch_all: true } as never))).toEqual([]);
  });
  it('组名重复与多个 catch-all 显式报错', () => {
    const rules = [rule(), rule({ rule_id: 'R-2' })];
    expect(checkActionGroups(rules).findings.some((f) => f.detail.includes('组名'))).toBe(true);
    const cascades = [rule({ catch_all: true } as never), rule({ rule_id: 'R-2', catch_all: true } as never)];
    expect(checkActionGroups(cascades).catchAllCount).toBe(2);
    expect(checkActionGroups(cascades).findings.some((f) => f.title.includes('兜底组'))).toBe(true);
  });
});
