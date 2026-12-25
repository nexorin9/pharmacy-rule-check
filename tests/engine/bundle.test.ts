import { describe, expect, it } from 'vitest';
import { assertPublishable, buildBundle, computeIdempotencyKey } from '../../src/engine/bundle/build.js';
import { fixtureCatalog, fixtureRules, rule } from '../helpers.js';
import { makeFinding } from '../../src/engine/findings.js';

const rules = fixtureRules().filter((r) => ['R001-NORMAL', 'R006-CATCHALL'].includes(r.rule_id));
const opts = { ruleSetId: 'RS-2026-11-DEMO', version: 'r-2026-11-10.1', sourceHash: 'abc', adoptedRules: rules, catalogSize: fixtureCatalog().length };

describe('规则包构建', () => {
  it('catalog_refs 与采纳规则引用集合完全相等', () => {
    const { bundle } = buildBundle(opts);
    const refs = [...new Set(rules.flatMap((r) => r.applies_to))].sort();
    expect(bundle.catalog_refs).toEqual(refs);
    expect(() => buildBundle({ ...opts, adoptedRules: [rule({ applies_to: [] })] })).not.toThrow();
  });
  it('同包两次构建 sha256 与幂等键相同', () => {
    const a = buildBundle(opts).bundle;
    const b = buildBundle({ ...opts, generatedAt: '2027-01-01T00:00:00Z' }).bundle;
    expect(a.bundle_sha256).toBe(b.bundle_sha256);
    expect(a.idempotency_key).toBe(b.idempotency_key);
    expect(computeIdempotencyKey(opts.ruleSetId, a.bundle_sha256)).toBe(a.idempotency_key);
  });
  it('改动任一规则后幂等键变化', () => {
    const changed = rules.map((r, i) => i === 0 ? { ...r, effect: { allow: false } } : r);
    expect(buildBundle({ ...opts, adoptedRules: changed }).bundle.idempotency_key).not.toBe(buildBundle(opts).bundle.idempotency_key);
  });
  it('计数日志条数与实际一致', () => {
    const lines: string[] = [];
    const result = buildBundle({ ...opts, logger: (line) => lines.push(line) });
    expect(lines[0]).toContain(`纳入 ${result.bundle.rules.length} 条`);
    expect(result.counts.included).toBe(result.bundle.rules.length);
    expect(result.counts.trimmed).toBe(20 - result.bundle.catalog_refs.length);
  });
  it('发布前闸门：无勾选、阻断项、未采纳模型结论被拒', () => {
    const finding = makeFinding({ rule_id: 'R001-NORMAL', code: 'C1', title: 'x', detail: 'y', source_ref: { file: 'f', line: 1 } });
    expect(() => assertPublishable([], [], new Set())).toThrow();
    expect(() => assertPublishable(rules, [finding], new Set([finding.id]))).toThrow();
    const model = { ...finding, id: 'model-1', source: 'model' as const, code: 'C9' as const };
    expect(() => assertPublishable(rules, [model], new Set([model.id]))).toThrow();
  });
});
