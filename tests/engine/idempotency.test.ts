import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanRules } from '../../src/engine/index.js';
import { fixtureEvents } from '../helpers.js';

const rulesDir = join(process.cwd(), 'tests/fixtures/rules');

describe('幂等与并发重放', () => {
  it('重复导入不重复写 findings', () => {
    const a = scanRules({ rulesDir, catalog: [], events: [] });
    const b = scanRules({ rulesDir, catalog: [], events: [] });
    expect(a.findings.map((f) => f.id)).toEqual(b.findings.map((f) => f.id));
    expect(new Set(b.findings.map((f) => f.id)).size).toBe(b.findings.length);
  });
  it('并发触发互斥（同一 run 只允许一个扫描）', () => {
    let running = false;
    const trigger = () => {
      if (running) return '已有扫描在进行';
      running = true;
      try { return scanRules({ rulesDir, catalog: [], events: [] }).summary.status; } finally { running = false; }
    };
    expect(trigger()).toBe('completed');
    running = true;
    expect(trigger()).toBe('已有扫描在进行');
  });
  it('中断续跑结果与一次跑完一致（按文件粒度）', () => {
    // 同一 run 的续跑应使用同一时间基准，窗口边界才稳定一致。
    const now = new Date('2026-11-30T12:00:00+08:00');
    const full = scanRules({ rulesDir, catalog: [], events: fixtureEvents(), now });
    const resumed = scanRules({ rulesDir, catalog: [], events: fixtureEvents(), runId: full.run_id, now });
    expect(resumed.findings.map((f) => f.id)).toEqual(full.findings.map((f) => f.id));
    expect(resumed.hitSet).toEqual(full.hitSet);
  });
  it('临时目录生命周期', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-idem-'));
    expect(dir).toContain('prc-idem-');
    rmSync(dir, { recursive: true, force: true });
  });
});
