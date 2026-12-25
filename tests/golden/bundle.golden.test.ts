import { describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeBundleAtomically } from '../../src/engine/bundle/atomic.js';
import { buildBundle } from '../../src/engine/bundle/build.js';
import { rule } from '../helpers.js';

/** 对照源行为（split-spec.mjs:38-52 内存先构建再写；:103/116/119 只保留引用 + 逐条计数）。 */
describe('golden · 整包原子写与计数日志', () => {
  it('源行为文件级原子 → 本产品整包原子：校验失败目录无文件', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-golden-'));
    expect(() => writeBundleAtomically(dir, {
      ruleSetId: 'RS', version: 'v1', sourceHash: 'h', adoptedRules: [rule()],
      validate: () => { throw new Error('invalid'); },
    })).toThrow();
    expect(readdirSync(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
  it('源行为逐条计数日志 → 本产品纳入/裁剪/跳过计数与包内一致', () => {
    const logs: string[] = [];
    const { bundle, counts } = buildBundle({
      ruleSetId: 'RS', version: 'v1', sourceHash: 'h', adoptedRules: [rule()],
      catalogSize: 20, logger: (line) => logs.push(line),
    });
    expect(logs[0]).toMatch(/纳入 1 条 \/ 裁剪 19 条 \/ 跳过 0 条/);
    expect(bundle.rules).toHaveLength(counts.included);
  });
});
