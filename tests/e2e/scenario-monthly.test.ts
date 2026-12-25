import { describe, expect, it } from 'vitest';
import { runPublish } from '../../src/cli/actions.js';
import { setupE2e } from './support.js';
import { compareWithEvents } from '../../src/engine/reconcile/compare.js';
import { computeHitSet } from '../../src/engine/reconcile/hitset.js';
import { fixtureCatalog, fixtureEvents, fixtureRules } from '../helpers.js';

describe('场景 · 门诊药房主管月末维护发药规则', () => {
  it('拿清单 → 勾选 → 下发 applied → 次日对拍可复现', async () => {
    const fx = setupE2e('applied');
    try {
      const published = await runPublish(fx.ctx, { runId: fx.runId, rules: 'rules', catalog: 'catalog.csv' });
      expect(published.status).toBe('applied');
      const events = fixtureEvents();
      const hitSet = computeHitSet(fixtureRules(), events, { now: new Date('2026-11-30T12:00:00+08:00'), catalog: fixtureCatalog() });
      expect(compareWithEvents(hitSet, events)).toEqual(compareWithEvents(hitSet, events));
      expect(fx.repo.getLatestAppliedBundle('RS-2026-11-DEMO')?.version).toBe(published.bundle.version);
    } finally { fx.cleanup(); }
  });
});
