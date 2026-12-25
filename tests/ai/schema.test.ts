import { describe, expect, it, vi } from 'vitest';
import { ModelGateway, validateStructuredPayload, type JsonSchema, type ModelGatewayOptions } from '../../src/ai/ModelGateway.js';
import { attribution } from '../../src/ai/attribution.js';
import { STRUCTURED_OUTPUT_SCHEMA } from '../../src/ai/prompts.js';
import type { FetchResponseLike } from '../../src/adapters/http.js';
import type { Rule } from '../../src/shared/types.js';

const CONFIG = {
  baseUrl: 'https://model.example.invalid/v1',
  apiKey: 'key',
  model: 'test-model',
  timeoutMs: 1000,
  maxTokens: 512,
  temperature: 0,
};

const rules: Rule[] = [
  {
    rule_id: 'R1',
    action: 'splitting',
    applies_to: ['YC001'],
    condition: { dosage_form: '缓释片' },
    effect: { allow: false },
    basis: { source: '制度', clause: '第3条' },
    source_ref: { file: 'rules/a.yaml', line: 3, quote: 'rule_id: R1' },
  },
  {
    rule_id: 'R2',
    action: 'splitting',
    applies_to: ['YC001'],
    condition: { tier: 'A' },
    effect: { allow: true },
    basis: { source: '制度', clause: '第4条' },
    source_ref: { file: 'rules/a.yaml', line: 9, quote: 'rule_id: R2' },
  },
];

function envelope(content: string, status = 200): FetchResponseLike {
  return { status, headers: {}, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) };
}

function gatewayWith(content: string, status = 200, options: ModelGatewayOptions = {}): { gateway: ModelGateway; fetchFn: ReturnType<typeof vi.fn> } {
  const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => envelope(content, status));
  return { gateway: new ModelGateway({ config: CONFIG, fetch: fetchFn, delayMs: 0, sleep: async () => undefined, ...options }), fetchFn };
}

describe('结构化输出强约束与整批未判定', () => {
  it('schema 通过时返回完整结构化对象', async () => {
    const payload = {
      pairs: [
        {
          rule_a: 'R1',
          rule_b: 'R2',
          conflict_type: '效果互斥',
          reason: '同一药品的拆零允许与禁止冲突。',
          evidence: [{ file: 'rules/a.yaml', line: 3, quote: 'rule_id: R1' }],
          confidence: 0.8,
        },
      ],
      merges: [],
    };
    expect(validateStructuredPayload(payload, STRUCTURED_OUTPUT_SCHEMA).valid).toBe(true);
    const { gateway } = gatewayWith(JSON.stringify(payload));
    const response = await gateway.structured({ rule_set_id: 'RS-1', messages: [], schema: STRUCTURED_OUTPUT_SCHEMA });
    expect(response.content).toEqual(payload);
  });

  it('单条不合规导致整批未判定、零可采纳结论', async () => {
    const payload = {
      pairs: [
        {
          rule_a: 'R1',
          rule_b: 'R2',
          conflict_type: '效果互斥',
          reason: '冲突理由。',
          evidence: [{ file: 'rules/a.yaml', line: 3, quote: 'rule_id: R1' }],
          confidence: 0.8,
        },
        { rule_a: 'R1', rule_b: 'R2' },
      ],
      merges: [],
    };
    expect(validateStructuredPayload(payload, STRUCTURED_OUTPUT_SCHEMA).valid).toBe(false);
    const { gateway } = gatewayWith(JSON.stringify(payload));
    const result = await attribution(gateway, rules, { rule_set_id: 'RS-1' });

    expect(result.undetermined).toBe(true);
    expect(result.pairs).toHaveLength(0);
    expect(result.metadata.schema_valid).toBe(false);
  });

  it('模型不可达最多重试 2 次', async () => {
    const { gateway, fetchFn } = gatewayWith('{}', 500, { maxAttempts: 8 });
    await expect(gateway.complete({ rule_set_id: 'RS-1', messages: [] })).rejects.toMatchObject({ code: 'E5003' });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('未判定批次不产出任何 adopted 决策', async () => {
    const { gateway } = gatewayWith('{"pairs":[],"merges":[]');
    const result = await attribution(gateway, rules, { rule_set_id: 'RS-1' });
    expect(result.undetermined).toBe(true);
    expect(result.pairs.filter((pair) => pair.confidence > 0)).toEqual([]);
    expect(result.metadata.schema_valid).toBe(false);
  });

  it('校验器拒绝额外字段与越界 confidence', () => {
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        confidence: { type: 'number', minimum: 0, maximum: 1 },
      },
      required: ['confidence'],
      additionalProperties: false,
    };
    expect(validateStructuredPayload({ confidence: 1.4 }, schema).valid).toBe(false);
    expect(validateStructuredPayload({ confidence: 0.5, extra: true }, schema).valid).toBe(false);
    expect(validateStructuredPayload({ confidence: 0.5 }, schema).valid).toBe(true);
  });
});
