import type { CompareDiff, DispenseEvent, HitSet } from '../../shared/types.js';

/** 对拍：直接复用命中集结果，不重复求值。差异只作提示，不改变结论状态。 */
export function compareWithEvents(hits: HitSet, events: DispenseEvent[]): CompareDiff[] {
  const diffs: CompareDiff[] = [];
  const hitKeys = new Set(hits.hits.map((hit) => `${hit.event_id}|${hit.rule_id}`));
  const eventById = new Map(events.map((event) => [event.event_id, event]));

  for (const hit of hits.hits) {
    const event = eventById.get(hit.event_id);
    if (!event || event.rule_id !== hit.rule_id) {
      diffs.push({
        kind: 'recomputed_extra',
        rule_id: hit.rule_id,
        event_id: hit.event_id,
        reason: '本工具重算命中但流水未标注该规则：可能规则未下发或流水人工标注遗漏',
      });
    }
    if (event && event.action !== hit.action) {
      diffs.push({
        kind: 'action_mismatch',
        rule_id: hit.rule_id,
        event_id: hit.event_id,
        reason: '命中动作与流水动作不一致：可能条件求值口径差异',
      });
    }
  }

  for (const event of events) {
    if (!event.rule_id) continue;
    if (!hitKeys.has(`${event.event_id}|${event.rule_id}`)) {
      diffs.push({
        kind: 'events_extra',
        rule_id: event.rule_id,
        event_id: event.event_id,
        reason: '流水标注规则但重算未命中：可能目录增量未同步或人工标注错误',
      });
    }
  }

  return diffs.sort((a, b) => `${a.kind}|${a.event_id}|${a.rule_id}`.localeCompare(`${b.kind}|${b.event_id}|${b.rule_id}`));
}
