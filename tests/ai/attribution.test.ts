import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ModelGateway } from '../../src/ai/ModelGateway.js';
import { attribution, findRiskTerm } from '../../src/ai/attribution.js';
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
const FILE = 'tests/fixtures/rules/2026-11-outpatient.yaml';
const RULE_FILE = new URL(`../fixtures/rules/2026-11-outpatient.yaml`, import.meta.url);

const rules: Rule[] = [
  {
    rule_id: 'R001-NORMAL',
    action: 'dispensing',
    applies_to: ['YC001', 'YC002'],
    condition: { is_prescription: true, tier: 'A' },
    effect: { allow: true },
    basis: { source: '门诊药房发药规则制度', clause: '第3条' },
    source_ref: { file: FILE, line: 5, quote: 'action: dispensing' },
  },
  {
    rule_id: 'R002-OWNER-CONFLICT',
    action: ['splitting', 'dispensing'],
    applies_to: ['YC003'],
    condition: { dosage_form: '缓释片' },
    effect: { allow: false },
    basis: { source: '厂商实施单-拆零', clause: '第2.1节' },
    source_ref: { file: FILE, line: 11, quote: 'action: [splitting, dispensing]' },
  },
];

function gatewayReturning(payload: unknown): ModelGateway {
  const fetchFn = async (_url: string, _init?: RequestInit): Promise<FetchResponseLike> => ({
    status: 200,
    headers: {},
    text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
  });
  return new ModelGateway({ config: CONFIG, fetch: fetchFn });
}

function pair(overrides: Record<string, unknown> = {}) {
  return {
    rule_a: 'R001-NORMAL',
    rule_b: 'R002-OWNER-CONFLICT',
    conflict_type: '拆零判据冲突',
    reason: '两条规则对缓释片能否拆零给出相反效果，均为字段合法但语义互斥。',
    evidence: [
      { file: FILE, line: 5, quote: 'action: dispensing' },
      { file: FILE, line: 11, quote: 'action: [splitting, dispensing]' },
    ],
    confidence: 0.92,
    ...overrides,
  };
}

describe('C9 语义互斥归因', () => {
  it('结构化输出带真实源文件行号证据与理由', async () => {
    const result = await attribution(gatewayReturning({ pairs: [pair()], merges: [] }), rules, { rule_set_id: 'RS-1' });

    expect(result.undetermined).toBe(false);
    expect(result.pairs).toHaveLength(1);
    expect(result.pairs[0]?.conflict_type).toBe('拆零判据冲突');
    expect(result.metadata.schema_valid).toBe(true);
    const lines = readFileSync(RULE_FILE, 'utf8').split(/\r?\n/);
    for (const evidence of result.pairs[0]?.evidence ?? []) {
      expect(lines[evidence.line - 1]).toContain(evidence.quote);
    }
    expect(result.pairs[0]?.reason).not.toMatch(/诊断|治疗|剂量建议/);
  });

  it('低于阈值的结论被折叠且阈值写入元数据', async () => {
    const result = await attribution(gatewayReturning({ pairs: [pair({ confidence: 0.4 })], merges: [] }), rules, {
      rule_set_id: 'RS-1',
      confidenceThreshold: 0.8,
    });

    expect(result.threshold).toBe(0.8);
    expect(result.pairs[0]?.collapsed).toBe(true);
    expect(result.metadata.collapsed).toBe(1);
  });

  it('单条不合规导致整批未判定，不部分放行', async () => {
    const result = await attribution(
      gatewayReturning({ pairs: [pair(), pair({ rule_a: 'NOT-EXIST', confidence: 0.99 })], merges: [] }),
      rules,
      { rule_set_id: 'RS-1' },
    );

    expect(result.undetermined).toBe(true);
    expect(result.pairs).toEqual([]);
    expect(result.metadata.schema_valid).toBe(false);
  });

  it('归因理由命中诊疗风险词时不输出该条', async () => {
    const result = await attribution(
      gatewayReturning({ pairs: [pair({ reason: '建议诊断为某病并调整治疗剂量' })], merges: [] }),
      rules,
      { rule_set_id: 'RS-1' },
    );

    expect(findRiskTerm('建议诊断为某病')).toBe('诊断');
    expect(result.undetermined).toBe(false);
    expect(result.pairs).toEqual([]);
    expect(result.metadata.rejected_pairs).toBe(1);
  });

  it('模型结构化失败整批未判定并记录失败阶段', async () => {
    const fetchFn = async (_url: string, _init?: RequestInit): Promise<FetchResponseLike> => ({
      status: 200,
      headers: {},
      text: async () => JSON.stringify({ choices: [{ message: { content: 'not-json' } }] }),
    });
    const result = await attribution(new ModelGateway({ config: CONFIG, fetch: fetchFn }), rules, { rule_set_id: 'RS-1' });

    expect(result.undetermined).toBe(true);
    expect(result.pairs).toEqual([]);
    expect(result.failed_stage).toBe('protocol');
  });
});
