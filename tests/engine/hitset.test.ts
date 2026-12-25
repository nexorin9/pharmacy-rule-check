import { describe, expect, it } from 'vitest';
import { computeHitSet } from '../../src/engine/reconcile/hitset.js';
import { fixtureCatalog, fixtureEvents, fixtureRules } from '../helpers.js';

const now = new Date('2026-11-30T12:00:00+08:00');
const rules = fixtureRules();
const catalog = fixtureCatalog();
const events = fixtureEvents();

describe('命中集重算（窗口可配）', () => {
  it('命中集与期望一致', () => {
    const hits = computeHitSet(rules, events, { now, catalog, windowDays: 30 });
    expect(hits.hits.some((h) => h.event_id === 'EV001' && h.rule_id === 'R001-NORMAL')).toBe(true);
    expect(hits.window_days).toBe(30);
  });
  it('窗口收窄后命中集变小', () => {
    const wide = computeHitSet(rules, events, { now, catalog, windowDays: 30 });
    const narrow = computeHitSet(rules, events, { now, catalog, windowDays: 1 });
    expect(narrow.hits.length).toBeLessThan(wide.hits.length);
    expect(Date.parse(narrow.window_start)).toBeGreaterThan(Date.parse(wide.window_start));
  });
  it('跨零点事件按本地时区归日', () => {
    const hits = computeHitSet(rules, events, { now, catalog, windowDays: 30 });
    expect(hits.hits.some((h) => h.event_id === 'EV003')).toBe(true); // 00:10 事件在窗口内
    expect(hits.window_start).toBe(new Date('2026-10-31T04:00:00.000Z').toISOString());
  });
  it('同一输入两次运行结果完全一致', () => {
    const a = computeHitSet(rules, events, { now, catalog, windowDays: 30 });
    const b = computeHitSet(rules, events, { now, catalog, windowDays: 30 });
    expect(a).toEqual(b);
  });
});
