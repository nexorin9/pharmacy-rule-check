import { describe, expect, it, vi } from 'vitest';
import { publishWithRetry, replayPending, retryOperation, type PendingWriteback } from '../../src/adapters/retry.js';
import type { PublishOutcome } from '../../src/adapters/pharmacyClient.js';
import { AppError } from '../../src/shared/errors.js';
import type { RuleBundle } from '../../src/shared/types.js';

function bundle(version = 'v1'): RuleBundle {
  return {
    bundle_id: 'B-1',
    rule_set_id: 'RS-1',
    version,
    generated_at: '2026-11-30T00:00:00Z',
    source_hash: 'sha-1',
    rules: [],
    catalog_refs: ['YC001'],
    bundle_sha256: 'bundle-sha',
    idempotency_key: 'idem-original',
  };
}

function outcome(overrides: Partial<PublishOutcome> = {}): PublishOutcome {
  return {
    status: 'applied',
    existing: false,
    bundle_id: 'B-1',
    bundle_sha256: 'bundle-sha',
    idempotency_key: 'idem-original',
    receipt_id: 'RCP-1',
    version: 'v1',
    polls: 1,
    ...overrides,
  };
}

describe('退避重试与待回写恢复', () => {
  it('E4003 按指数退避最多重试 2 次（共 3 次尝试）', async () => {
    const sleeps: number[] = [];
    const operation = vi.fn(async () => { throw new AppError('E4003', 'down'); });

    const result = await retryOperation(operation, {
      maxAttempts: 3,
      delayMs: (attempt) => 10 * 2 ** (attempt - 1),
      sleep: async (ms) => { sleeps.push(ms); },
    });

    expect(operation).toHaveBeenCalledTimes(3);
    expect(result.attempts).toBe(3);
    expect(result.delays).toEqual([10, 20]);
    expect(sleeps).toEqual([10, 20]);
    expect(result.status).toBe('pending_writeback');
  });

  it('delayMs 可注入 0，不退避等待', async () => {
    const sleeps: number[] = [];
    const operation = vi.fn(async () => { throw new AppError('E4003', 'timeout'); });

    const result = await retryOperation(operation, {
      maxAttempts: 3,
      delayMs: 0,
      sleep: async (ms) => { sleeps.push(ms); },
    });

    expect(result.delays).toEqual([0, 0]);
    expect(sleeps).toEqual([0, 0]);
  });

  it('非重试错误（E4001）只尝试一次', async () => {
    const operation = vi.fn(async () => { throw new AppError('E4001', 'bad token'); });
    const result = await retryOperation(operation, { delayMs: 0 });
    expect(operation).toHaveBeenCalledTimes(1);
    expect(result.code).toBe('E4001');
  });

  it('超过重试上限返回 pending_writeback，不推进生效状态', async () => {
    const original = bundle();
    const client = {
      publishBundle: vi.fn(async () => { throw new AppError('E4003', 'still down'); }),
    };

    const result = await publishWithRetry(client, original, { maxAttempts: 3, delayMs: 0 });

    expect(client.publishBundle).toHaveBeenCalledTimes(3);
    expect(result.status).toBe('pending_writeback');
    expect(result.outcome).toBeUndefined();
    expect(result.pending?.bundle).toBe(original);
    expect(result.pending?.idempotency_key).toBe('idem-original');
    expect(original.version).toBe('v1');
  });

  it('409 重放查回执确认既有版本，不产生第二份生效版本', async () => {
    const original = bundle('v2');
    const receiptFetcher = vi.fn(async (_receiptId: string) => ({ status: 'applied', version: 'v1' }));
    const publish = vi.fn(async (_bundle: RuleBundle) => outcome({ existing: true, version: 'v1', receipt_id: 'RCP-OLD' }));

    const result = await replayPending(original, receiptFetcher, { publish, delayMs: 0 });

    expect(publish).toHaveBeenCalledWith(original);
    expect(result.status).toBe('completed');
    expect(result.outcome?.existing).toBe(true);
    expect(result.outcome?.version).toBe('v1');
    expect(result.receipt).toEqual({ status: 'applied', version: 'v1' });
    expect(receiptFetcher).toHaveBeenCalledWith('RCP-OLD');
  });

  it('进程重启后续跑沿用原幂等键与原包，不重新生成', async () => {
    const original = bundle();
    const pending: PendingWriteback = {
      bundle: original,
      idempotency_key: original.idempotency_key,
      attempts: 3,
      last_error: 'E4003: down',
      at: '2026-11-30T00:00:00Z',
    };
    const publish = vi.fn(async (_bundle: RuleBundle) => outcome());
    const receiptFetcher = vi.fn(async (_receiptId: string) => ({ status: 'applied' }));

    const result = await replayPending(original, receiptFetcher, { publish, pending, delayMs: 0 });

    expect(publish.mock.calls[0]?.[0]).toBe(original);
    expect((publish.mock.calls[0]?.[0] as RuleBundle).idempotency_key).toBe('idem-original');
    expect(result.idempotency_key).toBe('idem-original');
    expect(result.status).toBe('completed');
  });

  it('回执查询失败时保持 pending_writeback', async () => {
    const original = bundle();
    const publish = vi.fn(async () => { throw new AppError('E6004', '409 无回执号'); });
    const receiptFetcher = vi.fn(async (_receiptId: string) => { throw new AppError('E4003', 'receipt down'); });

    const result = await replayPending(original, receiptFetcher, {
      publish,
      delayMs: 0,
      pending: { bundle: original, idempotency_key: original.idempotency_key, attempts: 3, last_error: 'x', at: 'x', receipt_id: 'RCP-1' },
    });

    await expect(receiptFetcher('RCP-1')).rejects.toMatchObject({ code: 'E4003' });
    expect(result.status).toBe('pending_writeback');
    expect(result.pending?.idempotency_key).toBe('idem-original');
  });
});
