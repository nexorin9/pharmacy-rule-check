import type { CatalogItem, Finding, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';

/** 判断是否为医保码 / 条码形态（仅形态识别，不参与实体绑定）。 */
export function isNonHospitalCode(code: string): boolean {
  return /^\d{13,23}$/.test(code);
}

/** C3：正向引用完整性。目录本身没拉到 → 「无法判定」，绝不猜、不模糊匹配。 */
export function checkReference(rule: Rule, catalog: CatalogItem[] | null): Finding[] {
  if (catalog === null) {
    return [makeFinding({
      rule_id: rule.rule_id, code: 'UNAVAILABLE', severity: 'warning',
      title: '目录接口不可用：引用完整性无法判定',
      detail: '目录本身没拉到，applies_to 中的院内码无法判定，不能判为孤儿引用、不猜不模糊匹配；本次不出 C3 / C4 结论',
      source_ref: rule.source_ref,
    })];
  }
  const known = new Set(catalog.map((item) => item.code));
  const findings: Finding[] = [];
  for (const code of rule.applies_to) {
    if (known.has(code)) continue;
    const similar = catalog.filter((item) => item.code.startsWith(code.slice(0, 2))).slice(0, 3).map((i) => i.code);
    findings.push(makeFinding({
      rule_id: rule.rule_id, code: 'C3', title: '孤儿引用：院内药品码不在目录中',
      detail: `缺失院内码 ${code}${similar.length ? `；相似码 ${similar.join(', ')} 仅作提示，不自动绑定` : ''}`,
      source_ref: rule.source_ref,
      advice: '确认该药品已在药房系统目录内或修正院内码',
    }));
  }
  return findings;
}
