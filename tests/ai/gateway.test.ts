import { describe, expect, it, vi } from 'vitest';
import { ModelGateway, validateStructuredPayload } from '../../src/ai/ModelGateway.js';
import { STRUCTURED_OUTPUT_SCHEMA } from '../../src/ai/prompts.js';
import type { FetchResponseLike } from '../../src/adapters/http.js';
import type { ModelCallMeta } from '../../src/shared/types.js';

const CONFIG = {
  baseUrl: 'https://model.example.invalid/v1',
  apiKey: 'secret-model-key',
  model: 'test-model',
  timeoutMs: 1000,
  maxTokens: 512,
  temperature: 0.25,
};

function completion(rawContent: string, status = 200): FetchResponseLike {
  return {
    status,
    headers: {},
    text: async () => JSON.stringify({ choices: [{ message: { content: rawContent } }] }),
  };
}

describe('模型网关 · 单一 OpenAI-compatible 协议', () => {
  it('POST /chat/completions 的 URL、Bearer 头与请求体字段', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => completion('{"ok":true}'));
    const gateway = new ModelGateway({ config: CONFIG, fetch: fetchFn });

    const response = await gateway.complete({
      rule_set_id: 'RS-1',
      messages: [{ role: 'user', content: '规则原文' }],
    });

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('https://model.example.invalid/v1/chat/completions');
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer secret-model-key');
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body['model']).toBe('test-model');
    expect(body['messages']).toEqual([{ role: 'user', content: '规则原文' }]);
    expect(body['temperature']).toBe(0.25);
    expect(body['max_tokens']).toBe(512);
    expect(body['response_format']).toBeDefined();
    expect(response.content).toEqual({ ok: true });
  });

  it('response_format 强约束携带 JSON Schema', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => completion('{"pairs":[],"merges":[]}'));
    const gateway = new ModelGateway({ config: CONFIG, fetch: fetchFn });

    await gateway.structured({
      rule_set_id: 'RS-1',
      messages: [{ role: 'user', content: 'x' }],
      schema: { type: 'object', required: ['pairs', 'merges'] },
    });

    const body = JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
    expect(body['response_format']).toMatchObject({ type: 'json_schema', json_schema: { strict: true } });
  });

  it('配置缺失抛 E5001', () => {
    expect(() => new ModelGateway({ env: {} })).toThrowError(/E5001/);
  });

  it('content 不是合法 JSON 抛结构化错误 E5002', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => completion('not-json'));
    const gateway = new ModelGateway({ config: CONFIG, fetch: fetchFn });

    await expect(gateway.complete({ rule_set_id: 'RS-1', messages: [] })).rejects.toMatchObject({ code: 'E5002' });
  });

  it('响应缺字段抛 E5002', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => ({
      status: 200,
      headers: {},
      text: async () => JSON.stringify({ choices: [] }),
    }));
    const gateway = new ModelGateway({ config: CONFIG, fetch: fetchFn });

    await expect(gateway.complete({ rule_set_id: 'RS-1', messages: [] })).rejects.toMatchObject({ code: 'E5002' });
  });

  it('超时映射 E5003，最多重试 2 次并记录元数据', async () => {
    const metas: ModelCallMeta[] = [];
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    });
    const gateway = new ModelGateway({
      config: CONFIG,
      fetch: fetchFn,
      maxAttempts: 3,
      delayMs: 0,
      sleep: async () => undefined,
      recorder: (meta) => metas.push(meta),
    });

    await expect(gateway.complete({ rule_set_id: 'RS-1', messages: [{ role: 'user', content: '敏感规则原文' }] }))
      .rejects.toMatchObject({ code: 'E5003' });

    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(metas).toHaveLength(1);
    const meta = metas[0]!;
    expect(meta).toMatchObject({
      rule_set_id: 'RS-1',
      model: 'test-model',
      base_url_host: 'model.example.invalid',
      status: 'E5003',
      attempt: 3,
    });
    expect(meta.prompt_hash).toHaveLength(64);
    expect(typeof meta.latency_ms).toBe('number');
    expect(typeof meta.request_id).toBe('string');
    expect(JSON.stringify(meta)).not.toContain('secret-model-key');
    expect(JSON.stringify(meta)).not.toContain('敏感规则原文');
  });

  it('5xx 同样最多重试 2 次', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => completion('{}', 503));
    const gateway = new ModelGateway({ config: CONFIG, fetch: fetchFn, maxAttempts: 3, delayMs: 0, sleep: async () => undefined });

    await expect(gateway.complete({ rule_set_id: 'RS-1', messages: [] })).rejects.toMatchObject({ code: 'E5003' });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('结构化校验失败抛 E5002 并带失败原因', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => completion('{"pairs":[{"rule_a":"R1"}],"merges":[]}'));
    const gateway = new ModelGateway({ config: CONFIG, fetch: fetchFn });

    await expect(
      gateway.structured({
        rule_set_id: 'RS-1',
        messages: [],
        schema: STRUCTURED_OUTPUT_SCHEMA,
      }),
    ).rejects.toMatchObject({ code: 'E5002' });
  });

  it('validateStructuredPayload 逐条报告 schema 错误', () => {
    const result = validateStructuredPayload(
      { pairs: [{ rule_a: 1 }], merges: [] },
      {
        type: 'object',
        properties: {
          pairs: { type: 'array', items: { type: 'object', properties: { rule_a: { type: 'string' } }, required: ['rule_a'] } },
          merges: { type: 'array' },
        },
        required: ['pairs', 'merges'],
      },
    );
    expect(result.valid).toBe(false);
    expect(result.errors.some((entry) => entry.includes('rule_a'))).toBe(true);
  });
});
