/** 唯一模型协议网关：OpenAI-compatible /chat/completions，单一配置面。 */
import { loadModelConfig, type ModelConfig } from '../shared/config.js';
import { AppError } from '../shared/errors.js';
import { canonicalJson, sha256 } from '../shared/hash.js';
import type { ModelCallMeta } from '../shared/types.js';
import type { FetchLike, FetchResponseLike } from '../adapters/http.js';

export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  additionalProperties?: boolean | JsonSchema;
  [key: string]: unknown;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

const TYPE_CHECKERS: Record<string, (value: unknown) => boolean> = {
  object: (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
  array: (value) => Array.isArray(value),
  string: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  integer: (value) => typeof value === 'number' && Number.isInteger(value),
  boolean: (value) => typeof value === 'boolean',
  null: (value) => value === null,
};

/** 轻量 JSON Schema 校验器：不依赖厂商 SDK，失败原因逐条可审计。 */
export function validateStructuredPayload(payload: unknown, schema: JsonSchema, path = '$'): ValidationResult {
  const errors: string[] = [];
  const expected = schema.type;
  if (expected && !TYPE_CHECKERS[expected]?.(payload)) {
    errors.push(`${path}: 期望 ${expected}，实际 ${Array.isArray(payload) ? 'array' : typeof payload}`);
    return { valid: false, errors };
  }
  if (schema.const !== undefined && payload !== schema.const) errors.push(`${path}: 必须等于 ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((candidate) => candidate === payload)) errors.push(`${path}: 不在允许的枚举内`);

  if (typeof payload === 'string') {
    if (schema.minLength !== undefined && payload.length < schema.minLength) errors.push(`${path}: 长度不足 ${schema.minLength}`);
    if (schema.maxLength !== undefined && payload.length > schema.maxLength) errors.push(`${path}: 长度超过 ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(payload)) errors.push(`${path}: 不匹配模式 ${schema.pattern}`);
  }
  if (typeof payload === 'number') {
    if (schema.minimum !== undefined && payload < schema.minimum) errors.push(`${path}: 小于最小值 ${schema.minimum}`);
    if (schema.maximum !== undefined && payload > schema.maximum) errors.push(`${path}: 大于最大值 ${schema.maximum}`);
  }
  if (Array.isArray(payload)) {
    if (schema.minItems !== undefined && payload.length < schema.minItems) errors.push(`${path}: 元素不足 ${schema.minItems}`);
    if (schema.maxItems !== undefined && payload.length > schema.maxItems) errors.push(`${path}: 元素超过 ${schema.maxItems}`);
    if (schema.items) {
      payload.forEach((entry, index) => errors.push(...validateStructuredPayload(entry, schema.items!, `${path}[${index}]`).errors));
    }
  }
  if (typeof payload === 'object' && payload !== null && !Array.isArray(payload)) {
    const record = payload as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in record)) errors.push(`${path}.${key}: 缺少必填字段`);
    }
    if (schema.properties) {
      for (const [key, childSchema] of Object.entries(schema.properties)) {
        if (key in record) errors.push(...validateStructuredPayload(record[key], childSchema, `${path}.${key}`).errors);
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const key of Object.keys(record)) {
        if (!(key in schema.properties)) errors.push(`${path}.${key}: 不允许的额外字段`);
      }
    } else if (typeof schema.additionalProperties === 'object' && schema.properties) {
      for (const [key, value] of Object.entries(record)) {
        if (!(key in schema.properties)) {
          errors.push(...validateStructuredPayload(value, schema.additionalProperties, `${path}.${key}`).errors);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export interface ChatMessage {
  role: string;
  content: string;
}

export interface CompletionRequest {
  rule_set_id: string;
  messages: ChatMessage[];
  /** 提供 schema 时启用 response_format 强约束并做本地校验。 */
  schema?: JsonSchema;
  response_format?: unknown;
  temperature?: number;
  max_tokens?: number;
  request_id?: string;
  signal?: AbortSignal;
}

export interface CompletionResponse<T = unknown> {
  content: T;
  raw: string;
  meta: ModelCallMeta;
  request_body: Record<string, unknown>;
}

export interface ModelGatewayOptions {
  config?: ModelConfig;
  env?: NodeJS.ProcessEnv;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  recorder?: (meta: ModelCallMeta) => void;
  /** 总尝试次数（含首次），默认 3，即最多重试 2 次。 */
  maxAttempts?: number;
  baseDelayMs?: number;
  delayMs?: number | ((attempt: number) => number);
  timeoutMs?: number;
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return '';
  }
}

function isTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name.toLowerCase() === 'timeouterror' ||
    error.name.toLowerCase() === 'aborterror' ||
    /timeout|timed\s*out/.test(error.message.toLowerCase());
}

function timeoutSignalFor(timeoutMs: number, external?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  const timeoutSignal = AbortSignal.timeout(Math.max(1, timeoutMs));
  if (!external) return { signal: timeoutSignal, dispose: () => undefined };
  if (typeof AbortSignal.any === 'function') return { signal: AbortSignal.any([external, timeoutSignal]), dispose: () => undefined };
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

function errorText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export class ModelGateway {
  private readonly config: ModelConfig;
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly recorder?: (meta: ModelCallMeta) => void;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly delayMs?: number | ((attempt: number) => number);
  private readonly timeoutMs: number;

  constructor(options: ModelGatewayOptions = {}) {
    this.config = options.config ?? loadModelConfig(options.env);
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.recorder = options.recorder;
    // 协议硬性上限：最多重试 2 次，调用方不能通过配置放宽。
    this.maxAttempts = Math.min(3, Math.max(1, options.maxAttempts ?? 3));
    this.baseDelayMs = options.baseDelayMs ?? 100;
    this.delayMs = options.delayMs;
    this.timeoutMs = options.timeoutMs ?? this.config.timeoutMs;
  }

  private delayFor(attempt: number): number {
    const configured = this.delayMs;
    const value =
      typeof configured === 'function'
        ? configured(attempt)
        : configured ?? this.baseDelayMs * 2 ** Math.max(0, attempt - 1);
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  }

  private async once(request: CompletionRequest, body: Record<string, unknown>): Promise<{ content: string; raw: string }> {
    const url = `${this.config.baseUrl}/chat/completions`;
    const combined = timeoutSignalFor(this.timeoutMs, request.signal);
    let response: FetchResponseLike;
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: combined.signal,
      });
    } catch (error) {
      combined.dispose();
      const detail = isTimeout(error) ? 'timeout' : `connect failed: ${errorText(error)}`;
      throw new AppError('E5003', detail);
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      combined.dispose();
      throw new AppError('E5002', `响应体读取失败：${errorText(error)}`);
    }
    combined.dispose();

    if (response.status === 401 || response.status === 403) throw new AppError('E5001', `HTTP ${response.status}`);
    if (response.status >= 500 || response.status === 408 || response.status === 429) {
      throw new AppError('E5003', `HTTP ${response.status}`);
    }
    if (response.status < 200 || response.status >= 300) throw new AppError('E5002', `HTTP ${response.status}`);

    let envelope: unknown;
    try {
      envelope = JSON.parse(text) as unknown;
    } catch {
      throw new AppError('E5002', '响应体不是合法 JSON');
    }
    if (typeof envelope !== 'object' || envelope === null) throw new AppError('E5002', '响应体不是对象');
    const choices = (envelope as Record<string, unknown>)['choices'];
    if (!Array.isArray(choices)) throw new AppError('E5002', '响应缺少 choices 数组');
    const first: unknown = choices[0];
    if (typeof first !== 'object' || first === null) throw new AppError('E5002', 'choices[0] 缺失');
    const message = (first as Record<string, unknown>)['message'];
    if (typeof message !== 'object' || message === null) throw new AppError('E5002', 'choices[0].message 缺失');
    const content = (message as Record<string, unknown>)['content'];
    if (typeof content !== 'string' || !content) throw new AppError('E5002', 'choices[0].message.content 缺失或不是字符串');
    return { content, raw: text };
  }

  async complete<T = unknown>(request: CompletionRequest): Promise<CompletionResponse<T>> {
    const startedAt = this.now();
    const responseFormat =
      request.response_format ??
      (request.schema
        ? { type: 'json_schema', json_schema: { name: 'structured_output', strict: true, schema: request.schema } }
        : { type: 'json_object' });
    const body: Record<string, unknown> = {
      model: this.config.model,
      messages: request.messages,
      temperature: request.temperature ?? this.config.temperature,
      max_tokens: request.max_tokens ?? this.config.maxTokens,
      response_format: responseFormat,
    };

    let attempt = 0;
    let lastError: unknown;
    let parsed: { content: string; raw: string } | undefined;
    while (attempt < this.maxAttempts) {
      attempt += 1;
      try {
        parsed = await this.once(request, body);
        break;
      } catch (error) {
        lastError = error;
        const retryable = error instanceof AppError && error.code === 'E5003';
        if (!retryable || attempt >= this.maxAttempts) break;
        await this.sleep(this.delayFor(attempt));
      }
    }

    const code = lastError instanceof AppError ? lastError.code : undefined;
    let content: T = undefined as T;
    if (parsed) {
      try {
        content = JSON.parse(parsed.content) as T;
      } catch {
        lastError = new AppError('E5002', 'message.content 不是合法 JSON');
        parsed = undefined;
      }
    }
    if (!parsed) {
      const meta: ModelCallMeta = {
        request_id: request.request_id ?? sha256(`${request.rule_set_id}|${startedAt}|${attempt}`).slice(0, 24),
        rule_set_id: request.rule_set_id,
        model: this.config.model,
        base_url_host: hostOf(this.config.baseUrl),
        prompt_hash: sha256(canonicalJson(request.messages)),
        latency_ms: this.now() - startedAt,
        status: code ?? 'E5002',
        attempt,
      };
      this.recorder?.(meta);
      throw lastError instanceof AppError ? lastError : new AppError('E5002', errorText(lastError));
    }

    if (request.schema) {
      const validation = validateStructuredPayload(content, request.schema);
      if (!validation.valid) {
        const meta: ModelCallMeta = {
          request_id: request.request_id ?? sha256(`${request.rule_set_id}|${startedAt}|${attempt}`).slice(0, 24),
          rule_set_id: request.rule_set_id,
          model: this.config.model,
          base_url_host: hostOf(this.config.baseUrl),
          prompt_hash: sha256(canonicalJson(request.messages)),
          latency_ms: this.now() - startedAt,
          status: 'E5002',
          attempt,
        };
        this.recorder?.(meta);
        throw new AppError('E5002', `结构化校验失败：${validation.errors.join('；')}`);
      }
    }

    const meta: ModelCallMeta = {
      request_id: request.request_id ?? sha256(`${request.rule_set_id}|${startedAt}|${attempt}`).slice(0, 24),
      rule_set_id: request.rule_set_id,
      model: this.config.model,
      base_url_host: hostOf(this.config.baseUrl),
      prompt_hash: sha256(canonicalJson(request.messages)),
      latency_ms: this.now() - startedAt,
      status: 'ok',
      attempt,
    };
    this.recorder?.(meta);
    return { content, raw: parsed.raw, meta, request_body: body };
  }

  /** 强约束调用：response_format + JSON Schema 校验，失败抛 E5002。 */
  structured<T = unknown>(request: CompletionRequest & { schema: JsonSchema }): Promise<CompletionResponse<T>> {
    return this.complete<T>(request);
  }
}
