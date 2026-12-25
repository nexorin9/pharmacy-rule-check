import { describe, expect, it } from 'vitest';
import { ModelGateway } from '../../src/ai/ModelGateway.js';
import { draftNotes, mergeExpressions } from '../../src/ai/attribution.js';
import type { FetchResponseLike } from '../../src/adapters/http.js';
import type { AttributionPair, CatalogItem, Rule } from '../../src/shared/types.js';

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
    condition: { dosage_form: '胶囊' },
    effect: { allow: true },
    basis: { source: '厂商实施单-拆零', clause: '第2.1节' },
    source_ref: { file: 'rules/vendor.yaml', line: 7, quote: 'applies_to: [YC001]' },
  },
  {
    rule_id: 'R2',
    action: 'dispensing',
    applies_to: ['YC001', 'YC002'],
    condition: { tier: 'A' },
    effect: { allow: true },
    basis: { source: '门诊药房发药规则制度', clause: '第3条' },
    source_ref: { file: 'rules/policy.yaml', line: 12, quote: 'applies_to: [YC001, YC002]' },
  },
];

const catalog: CatalogItem[] = [
  { code: 'YC001', name: '阿莫西林胶囊(0.25g)', spec: '0.25g×24粒', dosage_form: '胶囊', unit: '粒', packaging_code: 'P-001' },
];

function gatewayWith(merges: unknown[]): ModelGateway {
  const payload = { pairs: [], merges };
  const fetchFn = async (_url: string, _init?: RequestInit): Promise<FetchResponseLike> => ({
    status: 200,
    headers: {},
    text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
  });
  return new ModelGateway({ config: CONFIG, fetch: fetchFn });
}

function pair(overrides: Partial<AttributionPair> = {}): AttributionPair {
  return {
    rule_a: 'R1',
    rule_b: 'R2',
    conflict_type: '拆零判据差异',
    reason: '两条规则对同一院内药品的拆零判据表述不同，需要主管统一。',
    evidence: [
      { file: 'rules/vendor.yaml', line: 7, quote: 'applies_to: [YC001]' },
      { file: 'rules/policy.yaml', line: 12, quote: 'applies_to: [YC001, YC002]' },
    ],
    confidence: 0.88,
    ...overrides,
  };
}

describe('药品多表述归并与《规则冲突说明》', () => {
  it('归并不改 applies_to 与目录实体绑定', async () => {
    const before = rules.map((rule) => ({ rule_id: rule.rule_id, applies_to: [...rule.applies_to] }));
    const result = await mergeExpressions(
      gatewayWith([
        { left: '阿莫西林胶囊 0.25g×24粒', right: '阿莫西林胶囊(0.25g)', reason: '同一药品的写法差异' },
      ]),
      rules,
      { rule_set_id: 'RS-1', catalog },
    );

    expect(result.undetermined).toBe(false);
    expect(result.binding_integrity).toBe(true);
    expect(result.merges).toHaveLength(1);
    expect(rules.map((rule) => ({ rule_id: rule.rule_id, applies_to: [...rule.applies_to] }))).toEqual(before);
    expect(result.bindings.catalog_codes).toEqual(['YC001']);
    expect(result.bindings.applies_to['R2']).toEqual(['YC001', 'YC002']);
    expect(result.labelHints['阿莫西林胶囊(0.25g)']).toContain('阿莫西林胶囊 0.25g×24粒');
    expect(catalog[0]?.code).toBe('YC001');
  });

  it('成稿四段齐全并可回指源文件行号', () => {
    const result = draftNotes(pair(), rules);

    expect(result.ok).toBe(true);
    expect(result.note).toBeDefined();
    const text = result.note?.text ?? '';
    for (const heading of ['一、依据', '二、双方原文', '三、归因', '四、建议改法方向']) {
      expect(text).toContain(heading);
    }
    expect(text).toContain('rules/vendor.yaml:7');
    expect(result.note?.source_refs.some((ref) => ref.line === 12)).toBe(true);
    expect(result.note?.basis).toContain('厂商实施单-拆零');
  });

  it('含诊疗建议字样的成稿被拦截', () => {
    const result = draftNotes(pair({ reason: '建议调整治疗剂量后即可拆零' }), rules);

    expect(result.ok).toBe(false);
    expect(result.note).toBeUndefined();
    expect(result.rejected_reason).toContain('风险词');
  });

  it('归并结果中的风险词条目被过滤，文案提示不越界', async () => {
    const result = await mergeExpressions(
      gatewayWith([{ left: 'A', right: 'B', reason: '建议按治疗剂量归并' }]),
      rules,
      { rule_set_id: 'RS-1', catalog },
    );

    expect(result.merges).toEqual([]);
    expect(result.labelHints).toEqual({});
    expect(result.binding_integrity).toBe(true);
  });
});
