/** 通用出站 HTTP 请求器：凭据由调用方注入，代码内不含任何域名或密钥。 */
import { AppError } from '../shared/errors.js';

/** 仅依赖最小 Response 形状，便于测试用 fetch 替身实现。 */
export interface FetchResponseLike {
  readonly status: number;
  readonly headers?: Headers | Record<string, string> | Iterable<readonly [string, string]>;
  text(): Promise<string>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<FetchResponseLike>;

export interface HttpRequestInit {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** 默认按 JSON 解析 2xx 响应体；空响应体返回 undefined。 */
  parse?: 'json' | 'text' | 'none';
  /** 需要由调用方自行处理的错误状态（例如 409 幂等命中）。 */
  allowedStatuses?: readonly number[];
}

export interface HttpResponse<T = unknown> {
  status: number;
  body: T;
  headers: Headers;
  elapsed_ms: number;
}

export interface HttpDeps {
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;

export function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 超时 / 连接失败统一视为可重试错误 E4003。 */
export function isRetryableHttpError(error: unknown): boolean {
  return error instanceof AppError && error.code === 'E4003';
}

export function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const name = error.name.toLowerCase();
  if (name === 'timeouterror' || name === 'aborterror') return true;
  return /timeout|timed\s*out|aborted/.test(error.message.toLowerCase());
}

function statusError(status: number, detail: string): AppError {
  if (status === 401 || status === 403) return new AppError('E4001', detail);
  if (status === 404) return new AppError('E4002', detail);
  if (status >= 500 || status === 429) return new AppError('E4003', detail);
  return new AppError('E4004', detail);
}

function normalizeHeaders(input: FetchResponseLike['headers']): Headers {
  if (!input) return new Headers();
  if (input instanceof Headers) return new Headers(input);
  return new Headers(input as HeadersInit);
}

interface CombinedSignal {
  signal: AbortSignal;
  dispose: () => void;
}

/** 超时信号始终由 AbortSignal.timeout 产生；外部 signal 只做叠加。 */
function combineSignals(external: AbortSignal | undefined, timeoutMs: number): CombinedSignal {
  const timeoutSignal = AbortSignal.timeout(Math.max(1, timeoutMs));
  if (!external) return { signal: timeoutSignal, dispose: () => undefined };
  if (external.aborted) return { signal: external, dispose: () => undefined };
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([external, timeoutSignal]), dispose: () => undefined };
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort(external.reason);
  const onTimeout = () => controller.abort(timeoutSignal.reason);
  external.addEventListener('abort', onAbort, { once: true });
  timeoutSignal.addEventListener('abort', onTimeout, { once: true });
  return {
    signal: controller.signal,
    dispose: () => {
      external.removeEventListener('abort', onAbort);
      timeoutSignal.removeEventListener('abort', onTimeout);
    },
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export function createHttpClient(deps: HttpDeps = {}) {
  const fetchFn: FetchLike = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const now = deps.now ?? (() => Date.now());
  const sleep = deps.sleep ?? defaultSleep;
  const defaultTimeout = deps.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;

  async function request<T = unknown>(url: string, init: HttpRequestInit = {}): Promise<HttpResponse<T>> {
    const startedAt = now();
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    let body: string | undefined;
    if (init.body !== undefined) {
      if (typeof init.body === 'string') {
        body = init.body;
      } else {
        try {
          body = JSON.stringify(init.body);
        } catch (error) {
          throw new AppError('E4004', `请求体无法序列化：${errorMessage(error)}`);
        }
      }
      if (headers['Content-Type'] === undefined && headers['content-type'] === undefined) {
        headers['Content-Type'] = 'application/json';
      }
    }

    const timeoutMs = init.timeoutMs ?? defaultTimeout;
    const combined = combineSignals(init.signal, timeoutMs);
    let response: FetchResponseLike;
    try {
      response = await fetchFn(url, {
        method: init.method ?? 'GET',
        headers,
        body,
        signal: combined.signal,
      });
    } catch (error) {
      combined.dispose();
      if (isTimeoutError(error)) throw new AppError('E4003', `请求超时：${url}`);
      throw new AppError('E4003', `网络连接失败：${errorMessage(error)}`);
    }

    let text = '';
    try {
      text = await response.text();
    } catch (error) {
      combined.dispose();
      if (response.status >= 400) throw statusError(response.status, `${response.status} ${url}`);
      throw new AppError('E4004', `响应体读取失败：${url}（${errorMessage(error)}）`);
    }
    combined.dispose();

    const responseHeaders = normalizeHeaders(response.headers);
    if (response.status >= 400 && !(init.allowedStatuses ?? []).includes(response.status)) {
      let detail = `${response.status} ${url}`;
      if (text) {
        try {
          const payload = JSON.parse(text) as Record<string, unknown>;
          const reason = payload['message'] ?? payload['error'] ?? payload['reason'];
          if (typeof reason === 'string' && reason) detail += `：${reason}`;
        } catch {
          // 错误响应体不是 JSON 时按状态码映射，不额外抛出 E4004。
        }
      }
      throw statusError(response.status, detail);
    }

    let parsed: T;
    if (init.parse === 'none' || (init.parse !== 'text' && !text.trim())) {
      parsed = undefined as T;
    } else if (init.parse === 'text') {
      parsed = text as T;
    } else {
      try {
        parsed = JSON.parse(text) as T;
      } catch {
        throw new AppError('E4004', `响应体不是合法 JSON：${url}`);
      }
    }
    return { status: response.status, body: parsed, headers: responseHeaders, elapsed_ms: now() - startedAt };
  }

  return {
    request,
    get: <T = unknown>(url: string, init: Omit<HttpRequestInit, 'method' | 'body'> = {}) =>
      request<T>(url, { ...init, method: 'GET' }),
    post: <T = unknown>(url: string, body: unknown, init: Omit<HttpRequestInit, 'method' | 'body'> = {}) =>
      request<T>(url, { ...init, method: 'POST', body }),
    /** now/sleep 为可注入时钟，供重试与测试编排复用。 */
    now,
    sleep,
    defaultTimeout,
  };
}

export type HttpClient = ReturnType<typeof createHttpClient>;
