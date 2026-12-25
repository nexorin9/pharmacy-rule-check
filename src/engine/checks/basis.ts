import type { Finding, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';

/** C6：依据来源与条款双必填，只填来源不填条款按缺依据处理。 */
export function checkBasis(rule: Rule): Finding[] {
  const findings: Finding[] = [];
  const missing: string[] = [];
  if (!rule.basis?.source?.trim()) missing.push('basis.source');
  if (!rule.basis?.clause?.trim()) missing.push('basis.clause');
  if (missing.length === 0) return findings;
  findings.push(makeFinding({
    rule_id: rule.rule_id, code: 'C6', title: '缺依据：规则无法说清依据哪条制度',
    detail: `缺失字段 ${missing.join('、')}；依据须指向制度或厂商实施单及其条款 / 段落`,
    source_ref: rule.source_ref,
    advice: '补齐 basis.source 与 basis.clause',
  }));
  return findings;
}
