import type { CatalogItem, Finding, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';
import { isNonHospitalCode } from './reference.js';

/** C4 反向覆盖：目录在用却无规则覆盖 → 提示级清单，不阻断进包。 */
export function checkCoverage(rules: Rule[], catalog: CatalogItem[] | null): Finding[] {
  if (catalog === null) return [];
  const referenced = new Set(rules.flatMap((rule) => rule.applies_to));
  const aliasNames = new Set(
    rules.flatMap((rule) => Object.values(rule.condition).filter((v): v is string => typeof v === 'string')),
  );
  const uncovered = catalog
    .filter((item) => item.is_active !== false && !referenced.has(item.code))
    .filter((item) => !aliasNames.has(item.name)) // 别名噪声隔离：名称相同不误报未覆盖
    .sort((a, b) => a.code.localeCompare(b.code));
  return uncovered.map((item) => makeFinding({
    rule_id: item.code, code: 'C4', severity: 'info', title: '目录有药但无规则覆盖',
    detail: `院内码 ${item.code}（${item.name}）is_active=true，未被本轮采纳规则引用；仅清单，不阻断进包`,
    source_ref: { file: 'drug-catalog', line: catalog.indexOf(item) + 2 },
    advice: '由门诊药房主管确认是否需要新增或恢复规则',
  }));
}

/** 编码口径一致性：院内码 / 医保码 / 条码混用只记提示，绝不自动换码。 */
export function checkCodec(rule: Rule): Finding[] {
  const mixed = rule.applies_to.filter(isNonHospitalCode);
  if (mixed.length === 0) return [];
  return [makeFinding({
    rule_id: rule.rule_id, code: 'CODEC', severity: 'info', title: '编码口径不一致',
    detail: `applies_to 含非院内码形态 ${mixed.join(', ')}；本产品唯一键为院内药品码，仅提示不自动换码`,
    source_ref: rule.source_ref,
  })];
}
