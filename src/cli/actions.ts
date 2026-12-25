import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { loadPharmacyConfig, credentialStatus, type PharmacyConfig } from '../shared/config.js';
import { AppError } from '../shared/errors.js';
import { canonicalJson } from '../shared/hash.js';
import type { Finding, Rule, RuleBundle } from '../shared/types.js';
import { PharmacyClient } from '../adapters/pharmacyClient.js';
import type { FetchLike } from '../adapters/http.js';
import { publishWithRetry, replayPending } from '../adapters/retry.js';
import { scanRules, type ScanResult } from '../engine/index.js';
import { readCatalogCsv, readEventsCsv } from '../engine/io.js';
import { parseRulesDir } from '../engine/ruleset/parser.js';
import { assertPublishable, buildBundle } from '../engine/bundle/build.js';
import { writeBundleAtomically } from '../engine/bundle/atomic.js';
import { exportBundlePack } from '../engine/export/pack.js';
import { exportLedgerCsv, exportLedgerHtml } from '../engine/export/ledger.js';
import { exportNotes } from '../engine/export/notes.js';
import { DecisionService } from '../state/decisions.js';
import type { Repository } from '../state/repository.js';

export interface ActionContext {
  repo: Repository;
  cwd?: string;
  fetch?: FetchLike;
  config?: PharmacyConfig;
  outDir?: string;
  now?: () => Date;
}

export interface ScanArgs {
  rules?: string;
  catalog?: string;
  events?: string;
  windowDays?: number;
  runId?: string;
  json?: boolean;
}

function abs(ctx: ActionContext, path: string | undefined, fallback: string): string {
  const target = path ?? fallback;
  // 绝对路径（如测试注入的临时目录）直接返回，避免 join 拼接出错误路径。
  if (isAbsolute(target)) return target;
  return join(ctx.cwd ?? process.cwd(), target);
}

function loadCatalog(ctx: ActionContext, file: string | undefined): { items: ReturnType<typeof readCatalogCsv>['rows'] | null; unavailable: boolean } {
  if (file && existsSync(abs(ctx, file, file))) {
    return { items: readCatalogCsv(abs(ctx, file, file)).rows, unavailable: false };
  }
  return { items: null, unavailable: true };
}

function loadEvents(ctx: ActionContext, file: string | undefined): { items: ReturnType<typeof readEventsCsv>['rows'] | null; unavailable: boolean } {
  if (file && existsSync(abs(ctx, file, file))) {
    return { items: readEventsCsv(abs(ctx, file, file)).rows, unavailable: false };
  }
  return { items: null, unavailable: true };
}

/** 扫描主路径：真实文件输入 → 结论 → 状态库与审计。 */
export function runScan(ctx: ActionContext, args: ScanArgs = {}): ScanResult {
  const rulesDir = abs(ctx, args.rules, 'rules-inbox');
  const catalog = loadCatalog(ctx, args.catalog);
  const events = loadEvents(ctx, args.events);
  const runId = args.runId ?? `run-${randomUUID()}`;
  ctx.repo.createRun(runId, 'pending');
  ctx.repo.transitionRun(runId, 'running');
  let baseline: Rule[] | null = null;
  const stored = ctx.repo.getRulesetBaseline('RS-2026-11-DEMO') ?? ctx.repo.getRulesetBaseline('pending');
  if (stored) baseline = JSON.parse(stored) as Rule[];

  const degradedReason = catalog.unavailable
    ? '目录接口/文件不可用：C3、C4 未产出'
    : events.unavailable ? '流水接口/文件不可用：C7、C8 与对拍未产出' : undefined;

  const result = scanRules({
    rulesDir,
    catalog: catalog.items,
    events: events.items,
    windowDays: args.windowDays,
    runId,
    degradedReason,
    now: ctx.now?.(),
    baseline,
  });
  ctx.repo.saveFindings(runId, result.findings);
  ctx.repo.recordAudit({
    id: `audit-${randomUUID()}`,
    run_id: runId,
    rule_set_id: result.ruleSet.rule_set_id,
    source_hash: result.ruleSet.source_hash ?? '',
    rule_count: result.summary.rule_count,
    status: result.summary.status,
    at: new Date().toISOString(),
    detail: result.summary.degraded_reason,
  });
  ctx.repo.transitionRun(runId, result.summary.status);
  ctx.repo.replaceRulesetBaseline(result.ruleSet.rule_set_id, canonicalJson(result.ruleSet.rules));
  return result;
}

export interface PublishArgs {
  runId?: string;
  rules?: string;
  catalog?: string;
  version?: string;
  operator?: string;
  dryRun?: boolean;
  bundleFile?: string;
}

function adoptedRulesFor(ctx: ActionContext, args: PublishArgs, runId: string, findings: Finding[], decisions: DecisionService): Rule[] {
  const adopted = decisions.getAdoptedFindings(runId, findings);
  decisions.assertHasAdoption(adopted);
  const ids = new Set(adopted.map((f) => f.rule_id));
  const parsed = parseRulesDir(abs(ctx, args.rules, 'rules-inbox'));
  return parsed.ruleSet.rules.filter((rule) => ids.has(rule.rule_id));
}

/** 生成 → 闸门 → 整包原子落盘 → 幂等下发 → 回执。 */
export async function runPublish(ctx: ActionContext, args: PublishArgs = {}) {
  const runId = args.runId ?? ctx.repo.listPendingWriteback()[0]?.run_id ?? latestRunId(ctx.repo);
  if (!runId) throw new AppError('E6001', '没有可下发的扫描记录');
  const findings = ctx.repo.listFindings(runId);
  const decisions = new DecisionService(ctx.repo);
  const rules = args.bundleFile ? [] : adoptedRulesFor(ctx, args, runId, findings, decisions);
  let bundle: RuleBundle;
  if (args.bundleFile) {
    bundle = JSON.parse(await readText(abs(ctx, args.bundleFile, args.bundleFile))) as RuleBundle;
  } else {
    const parsed = parseRulesDir(abs(ctx, args.rules, 'rules-inbox'));
    bundle = buildBundle({
      ruleSetId: parsed.ruleSet.rule_set_id,
      version: args.version ?? 'r-2026-11-10.1',
      sourceHash: parsed.ruleSet.source_hash ?? '',
      adoptedRules: rules,
      catalogSize: loadCatalog(ctx, args.catalog).items?.length ?? 0,
      logger: (line) => process.stdout.write(`${line}\n`),
    }).bundle;
  }
  if (!args.bundleFile) {
    const adoptedIds = new Set(decisions.getAdoptedFindings(runId, findings).map((f) => f.id));
    assertPublishable(rules, findings, adoptedIds);
  }

  const outDir = ctx.outDir ?? abs(ctx, undefined, 'out');
  mkdirSync(outDir, { recursive: true });
  writeBundleAtomically(outDir, {
    ruleSetId: bundle.rule_set_id,
    version: bundle.version,
    sourceHash: bundle.source_hash,
    generatedAt: bundle.generated_at,
    adoptedRules: args.bundleFile ? [] : rules,
    catalogSize: loadCatalog(ctx, args.catalog).items?.length ?? 0,
    validate: () => undefined,
  });
  ctx.repo.saveBundle(runId, bundle, 'built');
  if (args.dryRun) return { bundle, status: 'dry_run' as const };

  const client = new PharmacyClient({ config: args.bundleFile ? undefined : (ctx.config ?? loadPharmacyConfig()), fetch: ctx.fetch });
  const published = await publishWithRetry(client, bundle, { maxAttempts: 3, delayMs: 0, now: () => Date.now() });
  if (published.status === 'pending_writeback') {
    ctx.repo.transitionRun(runId, 'pending_writeback');
    ctx.repo.recordAudit({
      id: `audit-${randomUUID()}`, run_id: runId, rule_set_id: bundle.rule_set_id,
      source_hash: bundle.source_hash, rule_count: bundle.rules.length,
      bundle_sha256: bundle.bundle_sha256, status: 'pending_writeback',
      at: new Date().toISOString(), detail: published.pending?.last_error,
    });
    return { bundle, status: 'pending_writeback' as const, pending: published.pending };
  }
  const outcome = published.outcome!;
  const finalStatus = outcome.status === 'applied' ? 'applied' : outcome.status === 'rejected' ? 'rejected' : 'accepted';
  ctx.repo.saveBundle(runId, bundle, finalStatus, outcome.receipt_id);
  ctx.repo.recordAudit({
    id: `audit-${randomUUID()}`, run_id: runId, rule_set_id: bundle.rule_set_id,
    source_hash: bundle.source_hash, rule_count: bundle.rules.length,
    bundle_sha256: bundle.bundle_sha256, receipt_id: outcome.receipt_id,
    status: finalStatus, at: new Date().toISOString(), detail: outcome.reason,
  });
  if (ctx.repo.getRun(runId)?.status === 'pending_writeback') ctx.repo.transitionRun(runId, 'completed');
  return { bundle, status: finalStatus, outcome };
}

/** 重放：从状态库取原包与原幂等键，绝不重新生成包体。 */
export async function runReplay(ctx: ActionContext, idempotencyKey: string) {
  const stored = ctx.repo.getBundleByKey(idempotencyKey);
  if (!stored) throw new AppError('E6002', `未找到幂等键 ${idempotencyKey} 对应的规则包`);
  const client = new PharmacyClient({ config: ctx.config ?? loadPharmacyConfig(), fetch: ctx.fetch });
  const result = await replayPending(stored.bundle, (id) => client.getReceipt(id), {
    client,
    maxAttempts: 3,
    delayMs: 0,
  });
  const terminalApplied = result.outcome?.status === 'applied' || result.receipt?.status === 'applied';
  if (terminalApplied || result.existing) {
    const receiptId = result.receipt?.receipt_id ?? result.outcome?.receipt_id;
    ctx.repo.saveBundle(stored.runId, stored.bundle, 'applied', receiptId);
  }
  return { bundle: stored.bundle, ...result };
}

/** 导出三件产物：冲突清单 CSV/HTML、规则包、冲突说明。 */
export function runExport(ctx: ActionContext, args: ScanArgs & { version?: string } = {}) {
  const result = runScan(ctx, args);
  const outDir = ctx.outDir ?? abs(ctx, undefined, 'out');
  mkdirSync(outDir, { recursive: true });
  const meta = {
    generatedAt: new Date().toISOString(),
    ruleSetId: result.ruleSet.rule_set_id,
    sourceFiles: result.ruleSet.sourceFiles,
  };
  const csvPath = join(outDir, 'ledger.csv');
  const htmlPath = join(outDir, 'ledger.html');
  const notesPath = join(outDir, 'notes.md');
  writeText(csvPath, exportLedgerCsv(result.findings, meta));
  writeText(htmlPath, exportLedgerHtml(result.findings, meta));
  writeText(notesPath, exportNotes(result.findings, result.ruleSet.rules, meta));
  const { bundle } = buildBundle({
    ruleSetId: result.ruleSet.rule_set_id,
    version: args.version ?? 'r-2026-11-10.1',
    sourceHash: result.ruleSet.source_hash ?? '',
    adoptedRules: result.ruleSet.rules.filter((rule) => !result.findings.some(
      (f) => f.rule_id === rule.rule_id && ['C1', 'C2', 'C3', 'C6'].includes(f.code),
    )),
    catalogSize: 20,
  });
  const pack = exportBundlePack(join(outDir, 'bundle.json'), bundle);
  return { paths: [csvPath, htmlPath, notesPath, pack.path, pack.shaPath], bundle, result };
}

/** doctor：六项凭据位 + 目录/流水端点真实出站探测（测试可注入 fetch 替身）。 */
export async function runDoctor(ctx: ActionContext) {
  const status = credentialStatus();
  const missing = Object.entries(status).filter(([, ok]) => !ok).map(([key]) => key);
  if (missing.length) return { exitCode: 1, missing, endpoints: {} as Record<string, string> };
  const config = ctx.config ?? loadPharmacyConfig();
  const endpoints: Record<string, string> = {};
  const client = new PharmacyClient({ config, fetch: ctx.fetch, pageSize: 1 });
  try {
    await client.readCatalog(new Date(0).toISOString());
    endpoints.catalog = 'ok';
  } catch (err) {
    endpoints.catalog = err instanceof Error ? err.message : 'unreachable';
  }
  try {
    await client.readDispenseEvents(new Date().toISOString().slice(0, 10));
    endpoints.events = 'ok';
  } catch (err) {
    endpoints.events = err instanceof Error ? err.message : 'unreachable';
  }
  const exitCode = Object.values(endpoints).every((v) => v === 'ok') ? 0 : 2;
  return { exitCode, missing, endpoints };
}

function latestRunId(repo: Repository): string | undefined {
  const audit = repo.listAudit();
  return audit[audit.length - 1]?.run_id;
}

async function readText(path: string): Promise<string> {
  const { readFile } = await import('node:fs/promises');
  return readFile(path, 'utf8');
}

function writeText(path: string, content: string): void {
  writeFileSync(path, content, 'utf8');
}
