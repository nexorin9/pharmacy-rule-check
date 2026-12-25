import { describe, expect, it } from 'vitest';
import { diffRuleSets } from '../../src/engine/ruleset/diff.js';
import { fixtureEvents, fixtureRules, rule } from '../helpers.js';

describe('规则集版本差异', () => {
  const current = fixtureRules();
  // 基线构造须同时覆盖四类差异中的三类（deleted 由下一个用例单独验证）：
  // R001 原样保留 → unchanged；R002 改 condition → modified；R003..R006 缺席基线 → added。
  const previous = [
    { ...current[0]! },
    { ...current[1]!, condition: { tier: 'Z' } },
  ];

  it('四类差异可复现并有字段级对照', () => {
    const result = diffRuleSets(current, previous, fixtureEvents());
    expect(result.diffs.some((d) => d.kind === 'added')).toBe(true);
    expect(result.diffs.some((d) => d.kind === 'modified' && d.changes?.some((c) => c.field === 'condition'))).toBe(true);
    expect(result.diffs.some((d) => d.kind === 'unchanged')).toBe(true);
    expect(result.diffs.some((d) => d.kind === 'deleted')).toBe(false);
  });
  it('删除但被引用给出影响提示', () => {
    const previousExtra = [...previous, rule({ rule_id: 'R-OLD' })];
    const result = diffRuleSets(current, previousExtra, [...fixtureEvents(), {
      event_id: 'EV-OLD', drug_code: 'YC001', action: 'dispensing', rule_id: 'R-OLD', occurred_at: '2026-11-28T00:00:00+08:00',
    }]);
    expect(result.diffs.find((d) => d.rule_id === 'R-OLD')?.impact).toContain('1 条流水事件引用');
  });
  it('首轮无基线不报错', () => {
    const result = diffRuleSets(current, null);
    expect(result.message).toBe('首轮扫描，无对比基线');
    expect(result.baseline).toBe(false);
  });
});
