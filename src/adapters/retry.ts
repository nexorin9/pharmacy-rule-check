/** 出站重试 / 待回写恢复：失败绝不推进生效状态，续跑沿用原幂等键。 */
import { AppError } from '../shared/errors.js';
import type { RuleBundle } from '../shared/types.js';
import { defaultSleep, isRetryableHttpError } from './http.js';
import type { PharmacyClient, PublishOutcome, Receipt } from './pharmacyClient.js';

export interface RetryOptions {
  /** 总尝试次数（含首次），默认 3。 */
  maxAttempts?: number;
  /** 固定退避时长，或按 attempt 返回时长的函数；注入 0 可关闭等待。 */
  delayMs?: number | ((attempt: number) => number);
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  isRetryable?: (error: unknown) => boolean;
  onAttempt?: (info: { attempt: number; delayMs: number; error?: unknown }) => void;
}

export interface RetryResult<T> {
  ok: boolean;
  value?: T;
  error?: unknown;
  code?: string;
  retryable: boolean;
  attempts: number;
  delays: number[];
  status: 'completed' | 'pending_writeback';
}

function defaultIsRetryable(error: unknown): boolean {
  if (isRetryableHttpError(error)) return true;
  if (error instanceof AppError) return false;
  return error instanceof Error && /network|fetch failed|econn|timeout|abort/i.test(error.message);
}

function delayFor(options: RetryOptions, attempt: number): number {
  const configured = options.delayMs;
  const value =
    typeof configured === 'function'
      ? configured(attempt)
      : configured ?? Math.max(0, options.baseDelayMs ?? 100) * 2 ** Math.max(0, attempt - 1);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** 仅对 E4003 / 网络错误退避重试；超过上限返回 pending_writeback。 */
export async function retryOperation<T>(operation: () => Promise<T>, options: RetryOptions = {}): Promise<RetryResult<T>> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const sleep = options.sleep ?? defaultSleep;
  const retryableOf = options.isRetryable ?? defaultIsRetryable;
  const delays: number[] = [];
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const value = await operation();
      return { ok: true, value, retryable: false, attempts: attempt, delays, status: 'completed' };
    } catch (error) {
      lastError = error;
      const retryable = retryableOf(error);
      const willRetry = retryable && attempt < maxAttempts;
      const delay = willRetry ? delayFor(options, attempt) : 0;
      if (willRetry) delays.push(delay);
      options.onAttempt?.({ attempt, delayMs: delay, error });
      if (!willRetry) break;
      await sleep(delay);
    }
  }

  const error = lastError instanceof Error ? lastError : new Error(String(lastError));
  return {
    ok: false,
    error: lastError,
    code: error instanceof AppError ? error.code : undefined,
    retryable: retryableOf(lastError),
    attempts: maxAttempts,
    delays,
    status: 'pending_writeback',
  };
}

export interface PendingWriteback {
  bundle: RuleBundle;
  /** 续跑沿用原幂等键与原包，绝不重新生成导致包体漂移。 */
  idempotency_key: string;
  attempts: number;
  code?: string;
  last_error: string;
  at: string;
  receipt_id?: string;
}

export interface PublishWithRetryResult {
  status: 'completed' | 'pending_writeback';
  outcome?: PublishOutcome;
  pending?: PendingWriteback;
  attempts: number;
  delays: number[];
}

function makePending(bundle: RuleBundle, retry: RetryResult<PublishOutcome>, options: RetryOptions): PendingWriteback {
  const error = retry.error instanceof Error ? retry.error : new Error(String(retry.error));
  const pending: PendingWriteback = {
    bundle,
    idempotency_key: bundle.idempotency_key,
    attempts: retry.attempts,
    last_error: error instanceof AppError ? `${error.code}: ${error.detail ?? error.message}` : error.message,
    at: new Date((options.now ?? (() => Date.now()))()).toISOString(),
  };
  if (retry.code !== undefined) pending.code = retry.code;
  return pending;
}

/** 下发失败（含超过退避上限）返回 pending_writeback，不返回任何 applied 结果。 */
export async function publishWithRetry(
  client: Pick<PharmacyClient, 'publishBundle'>,
  bundle: RuleBundle,
  options: RetryOptions = {},
): Promise<PublishWithRetryResult> {
  const retry = await retryOperation(() => client.publishBundle(bundle), options);
  if (retry.ok && retry.value) {
    return { status: 'completed', outcome: retry.value, attempts: retry.attempts, delays: retry.delays };
  }
  return {
    status: 'pending_writeback',
    pending: makePending(bundle, retry, options),
    attempts: retry.attempts,
    delays: retry.delays,
  };
}

function pendingFromError(
  bundle: RuleBundle,
  error: unknown,
  options: RetryOptions,
  attempts: number,
  delays: number[],
): PendingWriteback {
  const err = error instanceof Error ? error : new Error(String(error));
  const pending: PendingWriteback = {
    bundle,
    idempotency_key: bundle.idempotency_key,
    attempts,
    last_error: err instanceof AppError ? `${err.code}: ${err.detail ?? err.message}` : err.message,
    at: new Date((options.now ?? (() => Date.now()))()).toISOString(),
  };
  if (err instanceof AppError) pending.code = err.code;
  return pending;
}

export type ReceiptFetcher = (receiptId: string) => Promise<Receipt>;

export interface ReplayOptions extends RetryOptions {
  client?: Pick<PharmacyClient, 'publishBundle'>;
  publish?: (bundle: RuleBundle) => Promise<PublishOutcome>;
  pending?: PendingWriteback;
}

export interface ReplayResult {
  status: 'completed' | 'pending_writeback';
  outcome?: PublishOutcome;
  receipt?: Receipt;
  pending?: PendingWriteback;
  attempts: number;
  idempotency_key: string;
  delays: number[];
  /** 409 幂等命中既有包时为 true：绝不产生第二份生效版本。 */
  existing?: boolean;
}

/**
 * 进程重启后续跑：使用 pending 中的原包与原幂等键；409 命中只查回执确认既有版本。
 */
export async function replayPending(
  bundle: RuleBundle,
  receiptFetcher: ReceiptFetcher,
  options: ReplayOptions = {},
): Promise<ReplayResult> {
  const publish = options.publish ?? (options.client ? (b: RuleBundle) => options.client!.publishBundle(b) : undefined);
  const attempts: number[] = [];
  const retryOptions: RetryOptions = {
    ...options,
    onAttempt: (info) => {
      attempts.push(info.attempt);
      options.onAttempt?.(info);
    },
  };

  if (!publish) {
    const receiptId = options.pending?.receipt_id;
    if (!receiptId) {
      throw new AppError('E6004', '缺少下发执行器与回执号，无法续跑');
    }
    try {
      const receipt = await receiptFetcher(receiptId);
      return {
        status: receipt.status === 'applied' ? 'completed' : 'pending_writeback',
        receipt,
        idempotency_key: bundle.idempotency_key,
        attempts: 0,
        delays: [],
      };
    } catch (error) {
      return {
        status: 'pending_writeback',
        pending: pendingFromError(bundle, error, options, 0, []),
        idempotency_key: bundle.idempotency_key,
        attempts: 0,
        delays: [],
      };
    }
  }

  const retry = await retryOperation(() => publish(bundle), retryOptions);
  if (retry.ok && retry.value) {
    const outcome = retry.value;
    const result: ReplayResult = {
      status: 'completed',
      outcome,
      attempts: retry.attempts,
      idempotency_key: bundle.idempotency_key,
      delays: retry.delays,
      existing: outcome.existing,
    };
    if (outcome.existing && outcome.receipt_id) {
      try {
        result.receipt = await receiptFetcher(outcome.receipt_id);
      } catch (error) {
        return {
          status: 'pending_writeback',
          pending: pendingFromError(bundle, error, options, retry.attempts, retry.delays),
          idempotency_key: bundle.idempotency_key,
          attempts: retry.attempts,
          delays: retry.delays,
        };
      }
    }
    return result;
  }

  // 409 但没有拿到回执号时，若本地已记录回执仍可查回执确认，不写第二份生效版本。
  const code = retry.error instanceof AppError ? retry.error.code : undefined;
  const pendingReceiptId = options.pending?.receipt_id;
  if (code === 'E6004' && pendingReceiptId) {
    try {
      const receipt = await receiptFetcher(pendingReceiptId);
      return {
        status: receipt.status === 'applied' ? 'completed' : 'pending_writeback',
        receipt,
        idempotency_key: bundle.idempotency_key,
        attempts: retry.attempts,
        delays: retry.delays,
      };
    } catch (error) {
      return {
        status: 'pending_writeback',
        pending: pendingFromError(bundle, error, options, retry.attempts, retry.delays),
        idempotency_key: bundle.idempotency_key,
        attempts: retry.attempts,
        delays: retry.delays,
      };
    }
  }

  return {
    status: 'pending_writeback',
    pending: makePending(bundle, retry, options),
    attempts: retry.attempts,
    idempotency_key: bundle.idempotency_key,
    delays: retry.delays,
  };
}
