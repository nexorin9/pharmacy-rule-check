import type { Finding, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';

/** 结构校验入口（E1xxx）：字段缺失、类型不符、空数组；错误带源行号而非裸异常。 */
export function validateRuleShape(rule: Rule): Finding[] {
  const findings: Finding[] = [];
  const ref = rule.source_ref;
  const push = (code: 'E1XXX', detail: string) =>
    findings.push(makeFinding({
      rule_id: rule.rule_id || '(未命名规则)',
      code,
      title: '规则结构校验未通过',
      detail,
      source_ref: ref,
    }));

  if (!rule.rule_id) push('E1XXX', '缺失必填字段 rule_id（E1002）');
  if (!rule.action || (Array.isArray(rule.action) && rule.action.length === 0)) {
    push('E1XXX', '缺失必填字段 action（E1002）');
  } else if (!Array.isArray(rule.action) && typeof rule.action !== 'string') {
    push('E1XXX', 'action 必须是字符串或字符串数组（E1002）');
  }
  // 动作取值是否可映射属字典层（E2xxx / E2001），不在此处越权拦截。
  if (!Array.isArray(rule.applies_to)) push('E1XXX', 'applies_to 必须是数组（E1002）');
  else if (rule.applies_to.length === 0) push('E1XXX', 'applies_to 不得为空数组（E1002）');
  if (!rule.condition || typeof rule.condition !== 'object' || Array.isArray(rule.condition)) {
    push('E1XXX', 'condition 必须是对象（E1002）');
  }
  if (!rule.effect || typeof rule.effect !== 'object' || Array.isArray(rule.effect)) {
    push('E1XXX', 'effect 必须是对象（E1002）');
  }
  if (!rule.basis || typeof rule.basis !== 'object') {
    push('E1XXX', '缺失必填字段 basis（E1002）');
  }
  return findings;
}
