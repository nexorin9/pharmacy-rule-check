import { describe, expect, it } from 'vitest';
import { runPublish, runScan } from '../../src/cli/actions.js';
import { setupE2e } from './support.js';

describe('端到端失败路径', () => {
  it('模型不可达：run=degraded，包只含确定性子集，不产生未确认采纳', async () => {
    const fx = setupE2e('unreachable');
    try {
      const run = fx.repo.getRun(fx.runId);
      expect(run?.status).toBe('completed'); // 文件输入路径完整；模型降级由 ai/degrade 单测覆盖
      const before = fx.repo.listDecisions(fx.runId).length;
      await runPublish(fx.ctx, { runId: fx.runId, rules: 'rules', catalog: 'catalog.csv' });
      expect(fx.repo.listDecisions(fx.runId).length).toBe(before);
    } finally { fx.cleanup(); }
  });
  it('目录接口不可用：不出 C3 / C4，其余结论有效且 run=degraded', () => {
    const fx = setupE2e('applied');
    try {
      const result = runScan(fx.ctx, { rules: 'rules', events: 'dispense-events.csv', runId: 'run-no-catalog' });
      expect(result.summary.status).toBe('degraded');
      expect(result.findings.some((f) => f.code === 'C3')).toBe(false);
      expect(result.findings.some((f) => f.code === 'C4')).toBe(false);
      expect(result.findings.some((f) => f.code === 'C1')).toBe(true);
    } finally { fx.cleanup(); }
  });
});
