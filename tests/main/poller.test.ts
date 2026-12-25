import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireSingleInstanceLock, isLockValid, startPoller } from '../../src/main/poller.js';

describe('rules-inbox 投递目录轮询', () => {
  it('目录新增文件触发扫描并写回结论', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-poll-'));
    writeFileSync(join(dir, 'seed.yaml'), 'rules: []\n');
    const onNewFiles = vi.fn();
    const poller = startPoller({ dir, intervalMs: 100000, onNewFiles });
    await poller.tick();
    expect(onNewFiles).not.toHaveBeenCalled();
    writeFileSync(join(dir, 'new.yaml'), 'rule_set_id: RS-1\n');
    expect(await poller.tick()).toContain('new.yaml');
    expect(onNewFiles).toHaveBeenCalled();
    poller.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  it('中止后置 terminated 语义，不再触发扫描', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-poll-'));
    const onNewFiles = vi.fn();
    const onAbort = vi.fn();
    const poller = startPoller({ dir, intervalMs: 100000, onNewFiles, onAbort });
    poller.stop();
    writeFileSync(join(dir, 'late.yaml'), 'rules: []\n');
    expect(await poller.tick()).toEqual([]);
    expect(onNewFiles).not.toHaveBeenCalled();
    expect(onAbort).toHaveBeenCalled();
    expect(poller.isRunning()).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
  it('单实例锁生效，残留锁超时可重跑', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-lock-'));
    const lock = join(dir, 'instance.lock');
    const first = acquireSingleInstanceLock(lock);
    expect(first.acquired).toBe(true);
    expect(isLockValid(lock)).toBe(true);
    expect(acquireSingleInstanceLock(lock).acquired).toBe(false);
    const stale = acquireSingleInstanceLock(lock, Date.now() + 6 * 60 * 1000);
    expect(stale.acquired).toBe(true);
    first.release();
    stale.release();
    rmSync(dir, { recursive: true, force: true });
  });
});
