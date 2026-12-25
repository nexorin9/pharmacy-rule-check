import type { DispenseEvent, Rule } from '../../shared/types.js';

export interface RuleDiff {
  kind: 'added' | 'modified' | 'deleted' | 'unchanged';
  rule_id: string;
  changes?: Array<{ field: string; before: unknown; after: unknown }>;
  impact?: string;
}

export interface DiffResult {
  baseline: boolean;
  message: string;
  diffs: RuleDiff[];
}

const FIELDS = ['action', 'applies_to', 'condition', 'effect', 'basis'] as const;

function stable(value: unknown): string {
  if (value && typeof value === 'object') return JSON.stringify(value, Object.keys(value as object).sort());
  return JSON.stringify(value);
}

/** 按 rule_id 对比本轮与上一轮（状态库基线），差异只作提示。 */
export function diffRuleSets(current: Rule[], previous: Rule[] | null, events: DispenseEvent[] = []): DiffResult {
  if (previous === null) {
    return { baseline: false, message: '首轮扫描，无对比基线', diffs: current.map((r) => ({ kind: 'added', rule_id: r.rule_id })) };
  }
  const old = new Map(previous.map((rule) => [rule.rule_id, rule]));
  const now = new Map(current.map((rule) => [rule.rule_id, rule]));
  const diffs: RuleDiff[] = [];

  for (const rule of current) {
    const before = old.get(rule.rule_id);
    if (!before) {
      diffs.push({ kind: 'added', rule_id: rule.rule_id, impact: '新增规则在窗口内零命中时另见 C7 提示' });
      continue;
    }
    const changes = FIELDS.flatMap((field) =>
      stable(before[field as keyof Rule]) === stable(rule[field as keyof Rule])
        ? []
        : [{ field, before: before[field as keyof Rule], after: rule[field as keyof Rule] }],
    );
    diffs.push(changes.length ? { kind: 'modified', rule_id: rule.rule_id, changes } : { kind: 'unchanged', rule_id: rule.rule_id });
  }
  for (const rule of previous) {
    if (now.has(rule.rule_id)) continue;
    const count = events.filter((event) => event.rule_id === rule.rule_id).length;
    diffs.push({
      kind: 'deleted',
      rule_id: rule.rule_id,
      ...(count > 0 ? { impact: `已删除但仍被 ${count} 条流水事件引用` } : {}),
    });
  }
  return { baseline: true, message: `对比基线共 ${previous.length} 条规则`, diffs };
}
