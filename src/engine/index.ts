import type {
  CatalogItem, CompareDiff, DispenseEvent, Finding, HitSet, RunStatus, Rule, RuleSet, RunSummary,
} from '../shared/types.js';
import { checkBasis } from './checks/basis.js';
import { checkCoverage, checkCodec } from './checks/coverage.js';
import { checkDeadHot } from './checks/deadhot.js';
import { checkActionGroups, checkOwnership } from './checks/ownership.js';
import { checkReference } from './checks/reference.js';
import { makeFinding } from './findings.js';
import { computeHitSet } from './reconcile/hitset.js';
import { compareWithEvents } from './reconcile/compare.js';
import { diffRuleSets, type DiffResult } from './ruleset/diff.js';
import { normalizeRule } from './ruleset/normalize.js';
import { parseRulesDir } from './ruleset/parser.js';
import { validateRule } from './ruleset/validate.js';
import { BLOCKING_CODES } from '../shared/types.js';

export interface ScanInput {
  rulesDir: string;
  catalog?: CatalogItem[] | null;
  events?: DispenseEvent[] | null;
  baseline?: Rule[] | null;
  windowDays?: number;
  now?: Date;
  runId?: string;
  degradedReason?: string;
}

export interface ScanResult {
  run_id: string;
  ruleSet: RuleSet;
  findings: Finding[];
  hitSet: HitSet;
  diffs: CompareDiff[];
  versionDiff: DiffResult;
  summary: RunSummary;
}

/** 扫描主路径：解析 → 逐条确定性判定 → 命中集 → 差异 → 运行摘要。 */
export function scanRules(input: ScanInput): ScanResult {
  const started = Date.now();
  const runId = input.runId ?? `run-${started}`;
  const parsed = parseRulesDir(input.rulesDir);
  const { ruleSet } = parsed;
  const findings: Finding[] = parsed.errors.map((error) => makeFinding({
    rule_id: '(文件)', code: 'E1XXX', title: '规则文件整体不参与本次判定',
    detail: error.message, source_ref: error.source ?? { file: '(unknown)', line: 1 },
  }));
  const normalized: Rule[] = [];

  for (const rule of ruleSet.rules) {
    const validation = validateRule(rule, { business: false });
    findings.push(...validation.errors, ...validation.hints);
    findings.push(...checkOwnership(rule));
    findings.push(...checkReference(rule, input.catalog === undefined ? [] : input.catalog));
    findings.push(...checkBasis(rule));
    findings.push(...checkCodec(rule));
    const normalizedRule = normalizeRule(rule);
    if (normalizedRule.changes.length > 0) {
      findings.push(makeFinding({
        rule_id: rule.rule_id, code: 'C5', severity: 'warning', title: '字段写法非标，归一后可用',
        detail: `归一前后对照：${normalizedRule.changes.map((c) => `${c.field} ${JSON.stringify(c.before)}→${JSON.stringify(c.after)}`).join('；')}`,
        source_ref: rule.source_ref,
        before_after: normalizedRule.changes,
      }));
    }
    findings.push(...normalizedRule.warnings);
    normalized.push(normalizedRule.rule);
  }

  findings.push(...checkActionGroups(normalized, normalized[0]?.source_ref).findings);
  findings.push(...checkCoverage(normalized, input.catalog ?? null));

  const events = input.events ?? [];
  const hitSet = computeHitSet(normalized, events, {
    windowDays: input.windowDays,
    now: input.now,
    catalog: input.catalog ?? null,
  });
  const blocked = new Set(findings.filter((f) => BLOCKING_CODES.includes(f.code)).map((f) => f.rule_id));
  if (input.events !== null) findings.push(...checkDeadHot(normalized, events, hitSet, blocked));
  const diffs = compareWithEvents(hitSet, events);
  const versionDiff = diffRuleSets(normalized, input.baseline ?? null, events);

  const findingCounts: Record<string, number> = {};
  for (const finding of findings) findingCounts[finding.code] = (findingCounts[finding.code] ?? 0) + 1;
  const status: RunStatus = input.degradedReason ? 'degraded' : 'completed';
  const summary: RunSummary = {
    run_id: runId,
    rule_set_id: ruleSet.rule_set_id,
    rule_count: ruleSet.rules.length,
    findings: findingCounts,
    bundled_count: 0,
    elapsed_ms: Date.now() - started,
    status,
    ...(input.degradedReason ? { degraded_reason: input.degradedReason } : {}),
    window_days: hitSet.window_days,
  };
  return { run_id: runId, ruleSet, findings, hitSet, diffs, versionDiff, summary };
}

/** 运行摘要：条数与实际一致，供界面和审计共用。 */
export function buildRunSummary(result: ScanResult, bundledCount = 0): RunSummary {
  return { ...result.summary, bundled_count: bundledCount };
}
