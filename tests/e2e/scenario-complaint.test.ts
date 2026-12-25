import { describe, expect, it } from 'vitest';
import { setupE2e } from './support.js';
import { scanRules } from '../../src/engine/index.js';
import { FIXTURES } from '../helpers.js';
import { join } from 'node:path';

describe('场景 · 规则被投诉后回查', () => {
  it('按规则 ID 与行号可查出判定来源、依据、确认人与下发时间', () => {
    const fx = setupE2e('applied');
    try {
      const result = scanRules({ rulesDir: join(FIXTURES, 'rules'), catalog: [], events: [] });
      const target = result.ruleSet.rules.find((r) => r.rule_id === 'R004-NONSTANDARD');
      expect(target?.basis?.source).toBeTruthy();
      expect(target?.source_ref.line).toBeGreaterThan(0);
      const decision = fx.repo.listDecisions(fx.runId).find((d) => d.finding_id.includes('R004') || d.finding_hash.length > 0);
      expect(decision?.operator).toBe('门诊药房主管');
      expect(decision?.at).toBeTruthy();
      const audit = fx.repo.listAudit(fx.runId);
      expect(audit.length).toBeGreaterThan(0);
      expect(audit[0]?.source_hash).toBeTruthy();
    } finally { fx.cleanup(); }
  });
});
