import { describe, expect, it } from 'vitest';
import { runScan } from '../../src/cli/actions.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupE2e } from './support.js';

describe('场景 · 新药进院改目录', () => {
  it('目录增量只产出与新增药品相关的 C4 结论，既有结论不被污染', () => {
    const fx = setupE2e('applied');
    try {
      const dir = mkdtempSync(join(tmpdir(), 'prc-newdrug-'));
      // 增量目录 = 既有且已被规则覆盖的 YC001 + 新增但尚无规则覆盖的 YC020。
      // C4 只应针对新增未覆盖药品产出，既有的 YC001 不产生 C4（既有结论不被污染）。
      const original = [
        'code,name,spec,dosage_form,unit,packaging_code,tier,is_prescription,is_active,updated_at',
        'YC001,阿莫西林胶囊,0.25g,胶囊,粒,P-001,A,true,true,2026-11-30T00:00:00Z',
        'YC020,外用碘酊,20ml,酊剂,瓶,,C,false,true,2026-11-30T00:00:00Z',
      ].join('\n') + '\n';
      const catalogPath = join(dir, 'catalog-delta.csv');
      writeFileSync(catalogPath, original);
      const before = runScan(fx.ctx, { rules: 'rules', catalog: 'catalog.csv', runId: 'run-before' });
      const after = runScan(fx.ctx, { rules: 'rules', catalog: catalogPath, runId: 'run-after' });
      expect(after.findings.some((f) => f.code === 'C4' && f.rule_id === 'YC020')).toBe(true);
      expect(after.findings.some((f) => f.code === 'C4' && f.rule_id === 'YC001')).toBe(false);
      expect(after.findings.filter((f) => f.code === 'C4').length).toBeLessThan(before.findings.filter((f) => f.code === 'C4').length);
      expect(after.findings.some((f) => f.rule_id === 'R002-OWNER-CONFLICT' && f.code === 'C1')).toBe(true);
      rmSync(dir, { recursive: true, force: true });
    } finally { fx.cleanup(); }
  });
});
