import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runPublish } from '../../src/cli/actions.js';
import { setupE2e } from './support.js';

describe('端到端主路径', () => {
  it('规则 → 结论 → 勾选 → 生成包 → 下发 → applied → 对拍逐环节断言', async () => {
    const fx = setupE2e('applied');
    try {
      const findings = fx.repo.listFindings(fx.runId);
      expect(findings.length).toBeGreaterThan(10);
      const result = await runPublish(fx.ctx, { runId: fx.runId, rules: 'rules', catalog: 'catalog.csv', operator: '门诊药房主管' });
      expect(result.status).toBe('applied');
      expect(result.outcome?.receipt_id).toBe('RCP-1');
      expect(existsSync(join(fx.ctx.outDir!, 'bundle.json'))).toBe(true);
      expect(existsSync(join(fx.ctx.outDir!, 'bundle.json.sha256'))).toBe(true);
      expect(readFileSync(join(fx.ctx.outDir!, 'bundle.json.sha256'), 'utf8')).toContain(result.bundle.bundle_sha256);
      const stored = fx.repo.getBundleByKey(result.bundle.idempotency_key);
      expect(stored?.status).toBe('applied');
      expect(fx.repo.listAudit(fx.runId).some((a) => a.status === 'applied')).toBe(true);
      expect(fx.repo.listDecisions(fx.runId).some((d) => d.decision === 'adopt')).toBe(true);
      expect(fx.fetchStub.calls.some((url) => url.endsWith('/rule-bundles'))).toBe(true);
    } finally { fx.cleanup(); }
  });
});
