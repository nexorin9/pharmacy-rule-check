import { ACTION_ALIASES, ACTION_LABELS } from '../../shared/types.js';
import type { Finding, Rule } from '../../shared/types.js';
import { makeFinding } from '../findings.js';

function raw(rule: Rule): Record<string, unknown> {
  return rule as unknown as Record<string, unknown>;
}

/** C1 / C2：逐条判定，一条失败不牵连同文件其它规则。 */
export function checkOwnership(rule: Rule): Finding[] {
  const findings: Finding[] = [];
  const actions = Array.isArray(rule.action) ? rule.action : [rule.action];
  const isCatchAll = raw(rule).catch_all === true;

  if (actions.length > 1) {
    findings.push(makeFinding({
      rule_id: rule.rule_id, code: 'C1', title: '归属冲突：一条规则声明多个动作类别',
      detail: `动作类别 ${actions.map((a) => {
        const canonical = ACTION_ALIASES[String(a)];
        return canonical ? `${ACTION_LABELS[canonical]}（${canonical}）` : String(a);
      }).join(' / ')} 同时出现；一条规则只能落进一个动作分组`,
      source_ref: rule.source_ref,
      advice: '拆成两条各含一个动作类别的规则后再下发',
    }));
  } else if (actions.length === 0 || (typeof actions[0] !== 'string' && actions[0] !== undefined) || !String(actions[0] ?? '').trim()) {
    if (!isCatchAll) {
      findings.push(makeFinding({
        rule_id: rule.rule_id, code: 'C2', title: '漏管：规则没有归属动作类别',
        detail: '无归属，且未声明 catch-all 兜底组；无法确定该规则归发药 / 摆药 / 拆零 / 库存扣减 / 退药哪一类',
        source_ref: rule.source_ref,
        advice: '补 action 字段或显式声明 catch_all: true',
      }));
    }
  }
  return findings;
}

export interface GroupCheckResult {
  findings: Finding[];
  catchAllCount: number;
}

/** 动作分组规则：组名不得重复、catch-all 至多一个。 */
export function checkActionGroups(rules: Rule[], sourceRef = rules[0]?.source_ref): GroupCheckResult {
  const findings: Finding[] = [];
  const names = new Map<string, number>();
  let catchAllCount = 0;
  for (const rule of rules) {
    const group = String(raw(rule).group ?? rule.action ?? '');
    names.set(group, (names.get(group) ?? 0) + 1);
    if (raw(rule).catch_all === true) catchAllCount += 1;
  }
  for (const [name, count] of names) {
    if (count > 1 && sourceRef) {
      findings.push(makeFinding({
        rule_id: name, code: 'C1', title: '分组名重复',
        detail: `动作分组 ${name} 出现 ${count} 次，组名不得重复`,
        source_ref: sourceRef,
      }));
    }
  }
  if (catchAllCount > 1 && sourceRef) {
    findings.push(makeFinding({
      rule_id: '(catch-all)', code: 'C2', title: '兜底组超过一个',
      detail: `catch-all 兜底组共有 ${catchAllCount} 个，至多允许一个`,
      source_ref: sourceRef,
    }));
  }
  return { findings, catchAllCount };
}
