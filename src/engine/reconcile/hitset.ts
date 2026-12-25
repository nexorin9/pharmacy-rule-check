import { ACTION_ALIASES } from '../../shared/types.js';
import type { CatalogItem, DispenseEvent, HitSet, Rule } from '../../shared/types.js';
import { evaluateCondition } from '../ruleset/condition.js';

export interface HitSetOptions {
  windowDays?: number;
  now?: Date;
  catalog?: CatalogItem[] | null;
}

/** 按本地时区归日（跨零点事件归入 occurred_at 的本地日）。 */
export function localDay(iso: string): string {
  const d = new Date(iso);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 命中集重算：窗口可配（默认最近 30 日），同一批输入两次结果完全一致。
 * 三态求值返回 unknown 的事件不计入命中集，单独计数。
 */
export function computeHitSet(rules: Rule[], events: DispenseEvent[], options: HitSetOptions = {}): HitSet {
  const windowDays = options.windowDays ?? 30;
  const now = options.now ?? new Date();
  const windowEnd = now.toISOString();
  const windowStart = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000).toISOString();
  const catalogByCode = new Map((options.catalog ?? []).map((item) => [item.code, item]));
  const hits: HitSet['hits'] = [];
  let undetermined = 0;

  const inWindow = events
    .filter((event) => {
      const time = Date.parse(event.occurred_at);
      return Number.isFinite(time) && time >= Date.parse(windowStart) && time <= Date.parse(windowEnd);
    })
    .sort((a, b) => a.event_id.localeCompare(b.event_id));

  for (const event of inWindow) {
    const catalogItem = catalogByCode.get(event.drug_code);
    for (const rule of rules) {
      // 结构校验未通过的畸形规则可能没有 applies_to，跳过而不崩溃（脏数据健壮性）。
      if (!Array.isArray(rule.applies_to) || !rule.applies_to.includes(event.drug_code)) continue;
      const expectedAction = ACTION_ALIASES[String(Array.isArray(rule.action) ? rule.action[0] : rule.action)];
      if (expectedAction && expectedAction !== event.action) continue;
      const context: Record<string, unknown> = {
        ...(catalogItem ?? {}),
        action: event.action,
        rule_id: rule.rule_id,
        drug_code: event.drug_code,
        event_id: event.event_id,
        occurred_at: event.occurred_at,
        department: event.department,
        local_date: localDay(event.occurred_at),
      };
      const result = evaluateCondition(rule.condition, context, rule.source_ref);
      if (result === true) {
        hits.push({
          rule_id: rule.rule_id,
          event_id: event.event_id,
          drug_code: event.drug_code,
          action: event.action,
        });
      } else if (result === 'unknown') {
        undetermined += 1;
      }
    }
  }

  hits.sort((a, b) => `${a.event_id}|${a.rule_id}`.localeCompare(`${b.event_id}|${b.rule_id}`));
  return { window_start: windowStart, window_end: windowEnd, window_days: windowDays, hits, undetermined };
}
