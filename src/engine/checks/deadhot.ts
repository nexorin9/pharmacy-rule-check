import type { DispenseEvent, Finding, HitSet, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';

function conflictingConditions(a: Rule, b: Rule): boolean {
  for (const [key, value] of Object.entries(a.condition)) {
    const other = b.condition[key];
    if (other !== undefined && typeof value === 'string' && typeof other === 'string' && value !== other) return true;
  }
  return false;
}

/** C7 僵尸规则 + C8 热冲突，均只作提示级，不阻断进包。 */
export function checkDeadHot(
  rules: Rule[],
  events: DispenseEvent[],
  hitSet: HitSet,
  blockedRuleIds: Set<string> = new Set(),
): Finding[] {
  const findings: Finding[] = [];
  const hitRuleIds = new Set(hitSet.hits.map((hit) => hit.rule_id));

  for (const rule of rules) {
    if (blockedRuleIds.has(rule.rule_id)) continue;
    if (hitRuleIds.has(rule.rule_id)) continue;
    findings.push(makeFinding({
      rule_id: rule.rule_id, code: 'C7', severity: 'info', title: '僵尸规则：窗口内零命中',
      detail: `窗口 ${hitSet.window_start} ~ ${hitSet.window_end}（${hitSet.window_days} 日）内该规则命中 0 条；差集口径 = 合法规则集 - 命中规则集；仅提示，不阻断进包`,
      source_ref: rule.source_ref,
      advice: '先确认是否为冷门药，再决定是否保留规则',
    }));
  }

  const byEvent = new Map<string, HitSet['hits']>();
  for (const hit of hitSet.hits) {
    const list = byEvent.get(hit.event_id) ?? [];
    list.push(hit);
    byEvent.set(hit.event_id, list);
  }
  const ruleById = new Map(rules.map((rule) => [rule.rule_id, rule]));
  for (const [eventId, hits] of byEvent) {
    for (let i = 0; i < hits.length; i += 1) {
      for (let j = i + 1; j < hits.length; j += 1) {
        const first = hits[i]!;
        const second = hits[j]!;
        const a = ruleById.get(first.rule_id);
        const b = ruleById.get(second.rule_id);
        if (!a || !b) continue;
        const sameAction = String(a.action) === String(b.action);
        const overlap = a.applies_to.some((code) => b.applies_to.includes(code));
        if (!sameAction || !overlap || !conflictingConditions(a, b)) continue;
        findings.push(makeFinding({
          rule_id: first.rule_id, code: 'C8', severity: 'warning', title: '热冲突：同事件被两条互斥规则命中',
          detail: `${first.rule_id} 与 ${second.rule_id} 在事件 ${eventId} 上同时命中；冲突双方动作相同、引用药品交集非空且条件互斥；带标注进包，不阻断`,
          source_ref: a.source_ref,
        }));
      }
    }
  }
  void events;
  return findings;
}
