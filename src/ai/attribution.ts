/** C9 语义归因、药品多表述归并与《规则冲突说明》成稿。 */
import { AppError } from '../shared/errors.js';
import type { AttributionPair, AttributionResult, CatalogItem, Rule, SourceRef } from '../shared/types.js';
import { ModelGateway } from './ModelGateway.js';
import { buildAttributionPrompt, buildMergePrompt, STRUCTURED_OUTPUT_SCHEMA } from './prompts.js';

/** 命中这些词就不生成成稿：本项目是药事规则层，不输出诊疗建议。 */
export const RISK_TERMS = ['诊断', '治疗', '用药剂量', '剂量建议', '给药方案', '处方建议', '适应症', '禁忌症'] as const;

export function findRiskTerm(text: string): string | undefined {
  return RISK_TERMS.find((term) => text.includes(term));
}

export interface ScoredPair extends AttributionPair {
  collapsed?: boolean;
}

export interface AttributionOutcome extends AttributionResult {
  pairs: ScoredPair[];
  undetermined: boolean;
  threshold: number;
  reason?: string;
  failed_stage?: string;
  metadata: {
    rule_set_id: string;
    schema_valid: boolean;
    rejected_pairs: number;
    collapsed: number;
    request_id?: string;
    prompt_hash?: string;
  };
}

export interface AttributionOptions {
  rule_set_id: string;
  confidenceThreshold?: number;
  catalog?: CatalogItem[];
}

export interface MergePair {
  left: string;
  right: string;
  reason: string;
}

export interface BindingSnapshot {
  applies_to: Record<string, string[]>;
  catalog_codes: string[];
  rule_ids: string[];
}

export interface MergeOutcome {
  merges: MergePair[];
  /** 仅用于提示文案的展示名，不写回规则或目录实体。 */
  labelHints: Record<string, string>;
  bindings: BindingSnapshot;
  binding_integrity: boolean;
  undetermined: boolean;
  reason?: string;
}

export interface ConflictNote {
  rule_a: string;
  rule_b: string;
  basis: string;
  originals: string;
  attribution: string;
  suggestionDirection: string;
  text: string;
  source_refs: SourceRef[];
}

export interface DraftNoteResult {
  ok: boolean;
  note?: ConflictNote;
  rejected_reason?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stageFromError(error: unknown): string {
  if (!(error instanceof AppError)) return 'protocol';
  if (error.code === 'E5003') return /timeout|超时/i.test(error.detail ?? '') ? 'timeout' : 'connect';
  if (error.code === 'E5002') return /schema|校验/i.test(error.detail ?? '') ? 'schema' : 'protocol';
  if (error.code === 'E5001') return 'config';
  return 'protocol';
}

function undeterminedOutcome(options: AttributionOptions, reason: string, error?: unknown): AttributionOutcome {
  const outcome: AttributionOutcome = {
    pairs: [],
    merges: [],
    undetermined: true,
    threshold: options.confidenceThreshold ?? 0.7,
    reason,
    metadata: {
      rule_set_id: options.rule_set_id,
      schema_valid: false,
      rejected_pairs: 0,
      collapsed: 0,
    },
  };
  if (error !== undefined) outcome.failed_stage = stageFromError(error);
  return outcome;
}

function validEvidence(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    typeof value['file'] === 'string' &&
    Boolean(value['file']) &&
    typeof value['line'] === 'number' &&
    Number.isInteger(value['line']) &&
    (value['line'] as number) >= 1 &&
    typeof value['quote'] === 'string' &&
    Boolean(value['quote'])
  );
}

/** schema 之外的语义校验：任一条不合规，整批未判定，不部分放行。 */
function validPayload(payload: unknown, rules: Rule[]): boolean {
  if (!isRecord(payload) || !Array.isArray(payload['pairs']) || !Array.isArray(payload['merges'])) return false;
  const known = new Set(rules.map((rule) => rule.rule_id));
  for (const raw of payload['pairs']) {
    if (!isRecord(raw)) return false;
    if (typeof raw['rule_a'] !== 'string' || typeof raw['rule_b'] !== 'string') return false;
    if (!known.has(raw['rule_a']) || !known.has(raw['rule_b'])) return false;
    if (typeof raw['conflict_type'] !== 'string' || !raw['conflict_type']) return false;
    if (typeof raw['reason'] !== 'string' || !raw['reason']) return false;
    const evidence = raw['evidence'];
    if (!Array.isArray(evidence) || evidence.length === 0 || !evidence.every(validEvidence)) return false;
    const confidence = raw['confidence'];
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return false;
  }
  for (const raw of payload['merges']) {
    if (!isRecord(raw)) return false;
    for (const key of ['left', 'right', 'reason']) {
      if (typeof raw[key] !== 'string' || !raw[key]) return false;
    }
  }
  return true;
}

async function callStructured(
  gateway: ModelGateway,
  messages: ReturnType<typeof buildAttributionPrompt>,
  ruleSetId: string,
): Promise<{ pairs: unknown[]; merges: unknown[] } | { error: unknown }> {
  try {
    const response = await gateway.structured<{ pairs: unknown[]; merges: unknown[] }>({
      rule_set_id: ruleSetId,
      messages,
      schema: STRUCTURED_OUTPUT_SCHEMA,
    });
    return response.content;
  } catch (error) {
    return { error };
  }
}

/** C9：模型只做归因；结构化或语义校验失败时整批未判定。 */
export async function attribution(gateway: ModelGateway, rules: Rule[], options: AttributionOptions): Promise<AttributionOutcome> {
  const threshold = options.confidenceThreshold ?? 0.7;
  const payload = await callStructured(gateway, buildAttributionPrompt(rules, { catalog: options.catalog }), options.rule_set_id);
  if ('error' in payload) {
    return undeterminedOutcome(options, '模型归因失败，本批语义项整批未判定', payload.error);
  }
  if (!validPayload(payload, rules)) {
    return undeterminedOutcome(options, '归因条目不符合结构化协议，本批语义项整批未判定');
  }

  const rawPairs = payload.pairs as Record<string, unknown>[];
  const pairs: ScoredPair[] = [];
  let rejected = 0;
  for (const raw of rawPairs) {
    const reason = raw['reason'] as string;
    if (findRiskTerm(reason) || findRiskTerm(raw['conflict_type'] as string)) {
      rejected += 1;
      continue;
    }
    const confidence = raw['confidence'] as number;
    const pair: ScoredPair = {
      rule_a: raw['rule_a'] as string,
      rule_b: raw['rule_b'] as string,
      conflict_type: raw['conflict_type'] as string,
      reason,
      evidence: (raw['evidence'] as AttributionPair['evidence']).map((entry) => ({
        file: entry.file,
        line: entry.line,
        quote: entry.quote,
      })),
      confidence,
    };
    if (confidence < threshold) pair.collapsed = true;
    pairs.push(pair);
  }

  const merges = payload.merges as MergePair[];
  return {
    pairs,
    merges: merges.map((item) => ({ left: item.left, right: item.right, reason: item.reason })),
    undetermined: false,
    threshold,
    metadata: {
      rule_set_id: options.rule_set_id,
      schema_valid: true,
      rejected_pairs: rejected,
      collapsed: pairs.filter((pair) => pair.collapsed).length,
    },
  };
}

function snapshotBindings(rules: Rule[], catalog: CatalogItem[]): BindingSnapshot {
  return {
    applies_to: Object.fromEntries(rules.map((rule) => [rule.rule_id, [...rule.applies_to]])),
    catalog_codes: catalog.map((item) => item.code),
    rule_ids: rules.map((rule) => rule.rule_id),
  };
}

function sameBindings(a: BindingSnapshot, b: BindingSnapshot): boolean {
  if (a.catalog_codes.join('|') !== b.catalog_codes.join('|')) return false;
  if (a.rule_ids.join('|') !== b.rule_ids.join('|')) return false;
  const keys = Object.keys(a.applies_to);
  return keys.every((key) => {
    const before = a.applies_to[key] ?? [];
    const after = b.applies_to[key] ?? [];
    return before.join('|') === after.join('|');
  });
}

/** 多表述归并：只产生文案提示，规则 applies_to 与目录院内码绑定保持不变。 */
export async function mergeExpressions(
  gateway: ModelGateway,
  rules: Rule[],
  options: AttributionOptions,
): Promise<MergeOutcome> {
  const before = snapshotBindings(rules, options.catalog ?? []);
  const payload = await callStructured(gateway, buildMergePrompt(rules, { catalog: options.catalog }), options.rule_set_id);
  const after = snapshotBindings(rules, options.catalog ?? []);
  const base: MergeOutcome = {
    merges: [],
    labelHints: {},
    bindings: before,
    binding_integrity: sameBindings(before, after),
    undetermined: false,
  };
  if ('error' in payload) {
    return { ...base, undetermined: true, reason: '多表述归并失败，本批语义项整批未判定' };
  }
  if (!validPayload(payload, rules)) {
    return { ...base, undetermined: true, reason: '归并结果不符合结构化协议，本批语义项整批未判定' };
  }
  for (const raw of payload.merges as Record<string, unknown>[]) {
    const merge: MergePair = {
      left: raw['left'] as string,
      right: raw['right'] as string,
      reason: raw['reason'] as string,
    };
    if (findRiskTerm(merge.reason)) continue;
    base.merges.push(merge);
    base.labelHints[merge.right] = `${merge.left}（同一药品的不同写法，仅用于提示文案）`;
  }
  return base;
}

function ruleById(rules: Rule[], id: string): Rule | undefined {
  return rules.find((rule) => rule.rule_id === id);
}

function basisLine(rule: Rule | undefined): string {
  if (!rule?.basis?.source || !rule.basis.clause) return `${rule?.rule_id ?? '未知规则'}：依据未登记`;
  return `${rule.rule_id}：${rule.basis.source} / ${rule.basis.clause}`;
}

/**
 * 《规则冲突说明》四段成稿。命中诊疗 / 剂量类风险词时整条拒绝生成。
 */
export function draftNotes(pair: AttributionPair, rules: Rule[]): DraftNoteResult {
  const risky = findRiskTerm(pair.reason) ?? findRiskTerm(pair.conflict_type);
  if (risky) {
    return { ok: false, rejected_reason: `命中风险词「${risky}」，说明不生成` };
  }
  const ruleA = ruleById(rules, pair.rule_a);
  const ruleB = ruleById(rules, pair.rule_b);
  if (!ruleA || !ruleB) {
    return { ok: false, rejected_reason: '归因指向的规则不存在，说明不生成' };
  }

  const basis = `${basisLine(ruleA)}\n${basisLine(ruleB)}`;
  const originals = [
    ...pair.evidence.map((entry) => `${entry.file}:${entry.line} "${entry.quote}"`),
    `${ruleA.rule_id} condition=${JSON.stringify(ruleA.condition)} effect=${JSON.stringify(ruleA.effect)}`,
    `${ruleB.rule_id} condition=${JSON.stringify(ruleB.condition)} effect=${JSON.stringify(ruleB.effect)}`,
  ].join('\n');
  const suggestionDirection = '建议在规则文本层统一适用条件与拆零判据的表述，由主管确认后修订；本说明不替代人工判断。';
  const riskInText = findRiskTerm(basis) ?? findRiskTerm(originals) ?? findRiskTerm(pair.reason) ?? findRiskTerm(suggestionDirection);
  if (riskInText) {
    return { ok: false, rejected_reason: `成稿命中风险词「${riskInText}」，说明不生成` };
  }

  const text = [
    '一、依据',
    basis,
    '',
    '二、双方原文',
    originals,
    '',
    '三、归因',
    pair.reason,
    '',
    '四、建议改法方向',
    suggestionDirection,
  ].join('\n');
  if (findRiskTerm(text)) {
    return { ok: false, rejected_reason: '成稿命中风险词，说明不生成' };
  }
  return {
    ok: true,
    note: {
      rule_a: pair.rule_a,
      rule_b: pair.rule_b,
      basis,
      originals,
      attribution: pair.reason,
      suggestionDirection,
      text,
      source_refs: [ruleA.source_ref, ruleB.source_ref, ...pair.evidence.map((entry) => ({ file: entry.file, line: entry.line, quote: entry.quote }))],
    },
  };
}
