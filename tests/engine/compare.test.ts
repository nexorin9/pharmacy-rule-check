import { describe, expect, it } from 'vitest';
import { compareWithEvents } from '../../src/engine/reconcile/compare.js';
import { fixtureCatalog, fixtureEvents, fixtureRules } from '../helpers.js';
import { computeHitSet } from '../../src/engine/reconcile/hitset.js';

const now = new Date('2026-11-30T12:00:00+08:00');
const hits = computeHitSet(fixtureRules(), fixtureEvents(), { now, catalog: fixtureCatalog() });
const events = fixtureEvents();

describe('命中集对拍', () => {
  it('三类差异各自可复现', () => {
    const diffs = compareWithEvents(hits, events);
    expect(diffs.some((d) => d.kind === 'recomputed_extra')).toBe(true);
    expect(diffs.some((d) => d.kind === 'events_extra')).toBe(true);
    const mismatch = compareWithEvents(hits, events.map((e) => e.event_id === 'EV001' ? { ...e, action: 'returning' } : e));
    expect(mismatch.some((d) => d.kind === 'action_mismatch')).toBe(true);
  });
  it('同输入两次对拍结果一致', () => {
    expect(compareWithEvents(hits, events)).toEqual(compareWithEvents(hits, events));
  });
  it('差异不改变结论状态，归因不越界', () => {
    for (const diff of compareWithEvents(hits, events)) {
      expect(diff.reason).not.toMatch(/诊断|治疗建议|剂量建议/);
      expect(Object.keys(diff).sort()).toEqual(['event_id', 'kind', 'reason', 'rule_id']);
    }
  });
});
