import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportLedgerCsv, exportLedgerHtml } from '../../src/engine/export/ledger.js';
import { exportBundlePack } from '../../src/engine/export/pack.js';
import { exportNotes } from '../../src/engine/export/notes.js';
import { buildBundle } from '../../src/engine/bundle/build.js';
import { fixtureCatalog, fixtureRules, rule } from '../helpers.js';
import { checkBasis } from '../../src/engine/checks/basis.js';

const findings = fixtureRules().flatMap((r) => checkBasis(r));
const meta = { generatedAt: '2026-11-30T12:00:00Z', ruleSetId: 'RS-DEMO', sourceFiles: ['fixture.yaml'] };

describe('交付产物导出', () => {
  it('CSV 与 HTML 内容行数与结论数一致', () => {
    expect(exportLedgerCsv(findings, meta).split('\n').filter((l) => l && !l.startsWith('#')).length).toBe(findings.length + 1);
    expect((exportLedgerHtml(findings, meta).match(/<tr>/g) ?? []).length).toBe(findings.length + 1);
  });
  it('规则包文件 schema 与下发请求体一致且有 sha256', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-export-'));
    const { bundle } = buildBundle({
      ruleSetId: 'RS-DEMO', version: 'v1', sourceHash: 'h',
      adoptedRules: [rule()], catalogSize: fixtureCatalog().length,
    });
    const { shaPath } = exportBundlePack(join(dir, 'bundle.json'), bundle);
    expect(JSON.parse(readFileSync(join(dir, 'bundle.json'), 'utf8'))).toEqual(bundle);
    expect(readFileSync(shaPath, 'utf8')).toContain(bundle.bundle_sha256);
    rmSync(dir, { recursive: true, force: true });
  });
  it('说明四段齐全且无患者维度字段', () => {
    const notes = exportNotes(findings, fixtureRules(), meta);
    for (const segment of ['依据', '双方原文', '归因', '建议改法方向']) expect(notes).toContain(segment);
    for (const output of [notes, exportLedgerCsv(findings, meta), exportLedgerHtml(findings, meta)]) {
      expect(output).not.toMatch(/住院号|处方号|患者姓名|patient_id/);
    }
  });
});
