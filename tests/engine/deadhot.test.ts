import { describe, expect, it } from 'vitest';
import { checkDeadHot } from '../../src/engine/checks/deadhot.js';
import { computeHitSet } from '../../src/engine/reconcile/hitset.js';
import { fixtureCatalog, fixtureEvents, fixtureRules, rule } from '../helpers.js';

const now = new Date('2026-11-30T12:00:00+08:00');
const catalog = fixtureCatalog();
const events = fixtureEvents();

describe('C7 / C8 死规则与热冲突', () => {
  it('窗口内零命中识别并给出窗口值', () => {
    const rules = [rule({ rule_id: 'R-DEAD', applies_to: ['YC019'] })];
    const hits = computeHitSet(rules, events, { now, catalog });
    const findings = checkDeadHot(rules, events, hits);
    expect(findings[0]?.code).toBe('C7');
    expect(findings[0]?.detail).toContain(hits.window_days.toString());
  });
  it('窗口变化后结论随之变化', () => {
    const rules = [rule({ rule_id: 'R-DEAD', applies_to: ['YC019'] })];
    const wide = checkDeadHot(rules, events, computeHitSet(rules, events, { now, catalog, windowDays: 30 }));
    const narrow = checkDeadHot(rules, events, computeHitSet(rules, events, { now, catalog, windowDays: 1 }));
    expect(wide.length).toBe(narrow.length);
    expect(narrow[0]?.detail).toContain('1 日');
  });
  it('同事件双规则命中识别', () => {
    const a = rule({ rule_id: 'R-A', applies_to: ['YC001'], condition: { tier: 'A' } });
    const b = rule({ rule_id: 'R-B', applies_to: ['YC001'], condition: { tier: 'B' } });
    const hits = computeHitSet([a, b], events, { now, catalog });
    hits.hits.push({ event_id: 'EV001', rule_id: 'R-B', drug_code: 'YC001', action: 'dispensing' });
    const findings = checkDeadHot([a, b], events, hits);
    expect(findings.some((f) => f.code === 'C8' && f.detail.includes('EV001'))).toBe(true);
  });
  it('非互斥规则不误报', () => {
    const a = rule({ rule_id: 'R-A', applies_to: ['YC001'], condition: { tier: 'A' } });
    const b = rule({ rule_id: 'R-B', applies_to: ['YC001'], action: 'splitting', condition: { tier: 'B' } });
    const hits = computeHitSet([a, b], events, { now, catalog });
    hits.hits.push({ event_id: 'EV001', rule_id: 'R-B', drug_code: 'YC001', action: 'splitting' });
    expect(checkDeadHot([a, b], events, hits).some((f) => f.code === 'C8')).toBe(false);
  });
  void fixtureRules;
});
