import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listTemporaryFiles, verifyBundleOnDisk, writeBundleAtomically } from '../../src/engine/bundle/atomic.js';
import { assertPublishable } from '../../src/engine/bundle/build.js';
import { fixtureCatalog, fixtureRules, rule } from '../helpers.js';

const rules = fixtureRules().filter((r) => ['R001-NORMAL', 'R006-CATCHALL'].includes(r.rule_id));

describe('整包原子写与发布前校验', () => {
  it('整包原子性：非法包不落盘且无临时文件残留', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-atomic-'));
    expect(() => writeBundleAtomically(dir, {
      ruleSetId: 'RS', version: 'v1', sourceHash: 'h', adoptedRules: rules,
      validate: () => assertPublishable([], [], new Set()),
    })).toThrow();
    expect(readdirSync(dir)).toEqual([]);
    expect(listTemporaryFiles(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
  it('阻断项与未采纳项不入包，无勾选拒绝生成包', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-atomic-'));
    expect(() => assertPublishable([], [], new Set())).toThrow(/E6001/);
    const blocking = { ...rule({ rule_id: 'R001-NORMAL' }) };
    const finding = {
      id: 'f1', rule_id: 'R001-NORMAL', code: 'C3' as const, severity: 'block' as const,
      title: '阻断', detail: '孤儿引用', source_ref: { file: 'f', line: 1 }, source: 'deterministic' as const,
    };
    expect(() => assertPublishable([blocking], [finding], new Set(['f1']))).toThrow(/E6002/);
    rmSync(dir, { recursive: true, force: true });
  });
  it('落盘 bundle.json 与 .sha256 且哈希一致', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-atomic-'));
    const result = writeBundleAtomically(dir, {
      ruleSetId: 'RS', version: 'v1', sourceHash: 'h', adoptedRules: rules, catalogSize: fixtureCatalog().length,
    });
    expect(readFileSync(result.shaPath, 'utf8')).toContain(result.bundle.bundle_sha256);
    expect(verifyBundleOnDisk(dir)).toBe(true);
    expect(listTemporaryFiles(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});
