import { sha256 } from '../shared/hash.js';
import type { Finding, FindingCode, Severity, SourceRef } from '../shared/types.js';

export interface FindingInput {
  rule_id: string;
  code: FindingCode;
  title: string;
  detail: string;
  source_ref: SourceRef;
  severity?: Severity;
  source?: Finding['source'];
  evidence?: Finding['evidence'];
  confidence?: number;
  collapsed?: boolean;
  advice?: string;
  before_after?: Finding['before_after'];
}

export const SEVERITY_BY_CODE: Partial<Record<FindingCode, Severity>> = {
  C1: 'block', C2: 'block', C3: 'block', C6: 'block',
  E1XXX: 'block', E2XXX: 'block', E3XXX: 'block',
  C4: 'info', C5: 'warning', C7: 'info', C8: 'warning', C9: 'warning',
  CODEC: 'info', UNAVAILABLE: 'warning', DIFF: 'info',
};

export function makeFinding(input: FindingInput): Finding {
  const severity = input.severity ?? SEVERITY_BY_CODE[input.code] ?? 'info';
  // 同一规则可产生多条同类结论（如逐码 C3 / 逐条 C5），把 detail 纳入种子保证 id 唯一；
  // 输入不变则 id 不变，满足幂等与“重复导入不重复写”。
  const id = sha256(
    `${input.rule_id}|${input.code}|${input.source_ref.file}|${input.source_ref.line}|${input.title}|${input.detail}`,
  ).slice(0, 12);
  return {
    id,
    rule_id: input.rule_id,
    code: input.code,
    severity,
    title: input.title,
    detail: input.detail,
    source_ref: input.source_ref,
    source: input.source ?? 'deterministic',
    ...(input.evidence ? { evidence: input.evidence } : {}),
    ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
    ...(input.collapsed !== undefined ? { collapsed: input.collapsed } : {}),
    ...(input.advice ? { advice: input.advice } : {}),
    ...(input.before_after ? { before_after: input.before_after } : {}),
  };
}
