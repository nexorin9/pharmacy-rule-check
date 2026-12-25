import { describe, expect, it } from 'vitest';
import { runPublish, runReplay } from '../../src/cli/actions.js';
import { setupE2e } from './support.js';

describe('端到端幂等重放', () => {
  it('同幂等键重放命中 409 → 查回执 → 不产生第二份生效版本', async () => {
    const fx = setupE2e('applied');
    try {
      const first = await runPublish(fx.ctx, { runId: fx.runId, rules: 'rules', catalog: 'catalog.csv' });
      const replay = await runReplay(fx.ctx, first.bundle.idempotency_key);
      expect(replay.existing).toBe(true);
      expect(replay.bundle.bundle_sha256).toBe(first.bundle.bundle_sha256);
      expect(fx.fetchStub.calls.some((url) => url.includes('RCP-EXIST'))).toBe(true);
    } finally { fx.cleanup(); }
  });
  it('rejected 时保留原版本号', async () => {
    const fx = setupE2e('rejected');
    try {
      const result = await runPublish(fx.ctx, { runId: fx.runId, rules: 'rules', catalog: 'catalog.csv' });
      expect(result.status).toBe('rejected');
      const latest = fx.repo.getLatestAppliedBundle('RS-2026-11-DEMO');
      expect(latest?.version).not.toBe(result.bundle.version);
    } finally { fx.cleanup(); }
  });
});
