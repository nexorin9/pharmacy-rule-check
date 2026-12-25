/** C9 归因 / 多表述归一的提示词：严格限定在规则文本与药品属性矛盾。 */
import type { CatalogItem, Rule } from '../shared/types.js';
import type { ChatMessage, JsonSchema } from './ModelGateway.js';

export const STRUCTURED_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    pairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rule_a: { type: 'string', minLength: 1 },
          rule_b: { type: 'string', minLength: 1 },
          conflict_type: { type: 'string', minLength: 1 },
          reason: { type: 'string', minLength: 1 },
          evidence: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                file: { type: 'string', minLength: 1 },
                line: { type: 'integer', minimum: 1 },
                quote: { type: 'string', minLength: 1 },
              },
              required: ['file', 'line', 'quote'],
              additionalProperties: false,
            },
          },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
        },
        required: ['rule_a', 'rule_b', 'conflict_type', 'reason', 'evidence', 'confidence'],
        additionalProperties: false,
      },
    },
    merges: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          left: { type: 'string', minLength: 1 },
          right: { type: 'string', minLength: 1 },
          reason: { type: 'string', minLength: 1 },
        },
        required: ['left', 'right', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['pairs', 'merges'],
  additionalProperties: false,
};

export const ATTRIBUTION_SYSTEM_PROMPT = [
  '你是门诊药房药事规则层的语义归因助手，只分析规则文本与药品属性字段之间的矛盾。',
  '严格边界：不输出诊断、治疗、用药剂量建议；不生成新规则；不替人勾选或决定采纳；不编造源文件行号。',
  '证据必须来自给定规则的 source_ref{file,line} 与规则原文，quote 必须逐字取自原文。',
  '只输出满足给定 JSON Schema 的对象：pairs 与 merges 两个数组，不输出任何解释性前后缀。',
].join('\n');

export const MERGE_SYSTEM_PROMPT = [
  '你是门诊药房药事规则层的药品表述归并助手，只把同一院内药品的不同文字写法识别为候选组。',
  '严格边界：归并只用于改善提示文案与消除别名噪声，绝不修改 applies_to、院内药品码或任何实体绑定；不输出诊断、治疗、用药剂量建议；不生成新规则；不替人勾选。',
  'left / right 必须是输入中出现过的原始表述，不得发明新名称；reason 只说明文字写法差异。',
  '只输出满足给定 JSON Schema 的对象：pairs 与 merges 两个数组，merges 列出候选组，pairs 固定为空数组。',
].join('\n');

function ruleView(rule: Rule): Record<string, unknown> {
  return {
    rule_id: rule.rule_id,
    action: rule.action,
    applies_to: rule.applies_to,
    condition: rule.condition,
    effect: rule.effect,
    basis: rule.basis ?? {},
    source_ref: rule.source_ref,
  };
}

function catalogView(item: CatalogItem): Record<string, unknown> {
  return {
    code: item.code,
    name: item.name,
    spec: item.spec,
    dosage_form: item.dosage_form,
    unit: item.unit,
    packaging_code: item.packaging_code ?? null,
    packaging_code_missing: item.packaging_code === undefined || item.packaging_code === '',
    tier: item.tier ?? null,
  };
}

function schemaText(): string {
  return JSON.stringify(STRUCTURED_OUTPUT_SCHEMA);
}

/** 构造 C9 归因消息；不夹带任何患者维度数据。 */
export function buildAttributionPrompt(rules: Rule[], options: { catalog?: CatalogItem[] } = {}): ChatMessage[] {
  const catalog = options.catalog ?? [];
  return [
    { role: 'system', content: ATTRIBUTION_SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        '规则集：',
        JSON.stringify(rules.map(ruleView)),
        '院内药品目录（院内码为唯一键）：',
        JSON.stringify(catalog.map(catalogView)),
        `输出 schema：${schemaText()}`,
        '逐条比较规则，只把同一药品上字段合法但语义互斥的一对写入 pairs；无候选时 pairs 为空数组。merges 固定为空数组。',
      ].join('\n'),
    },
  ];
}

/** 构造药品多表述归并消息；输出同样是统一结构化协议。 */
export function buildMergePrompt(rules: Rule[], options: { catalog?: CatalogItem[] } = {}): ChatMessage[] {
  const catalog = options.catalog ?? [];
  const expressions = [
    ...rules.map((rule) => ({ rule_id: rule.rule_id, applies_to: rule.applies_to, basis_source: rule.basis?.source ?? '' })),
    ...catalog.map((item) => ({ code: item.code, name: item.name, spec: item.spec })),
  ];
  return [
    { role: 'system', content: MERGE_SYSTEM_PROMPT },
    {
      role: 'user',
      content: [
        '候选表述（规则适用药品与目录药品名）：',
        JSON.stringify(expressions),
        `输出 schema：${schemaText()}`,
        '只把指向同一院内药品码的写法放入 merges；pair 固定为空数组。不要返回任何会改变实体绑定的字段。',
      ].join('\n'),
    },
  ];
}
