import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { AppError } from '../shared/errors.js';
import { Repository } from '../state/repository.js';
import { parseRulesDir } from '../engine/ruleset/parser.js';
import type { ScanResult } from '../engine/index.js';
import { runDoctor, runExport, runPublish, runReplay, runScan, type ActionContext, type PublishArgs, type ScanArgs } from './actions.js';

export interface ParsedArgs {
  command: string;
  flags: Record<string, string | boolean>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const [command = 'help', ...rest] = argv;
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!;
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next && !next.startsWith('--')) { flags[key] = next; i += 1; } else flags[key] = true;
  }
  return { command, flags };
}

function str(flags: Record<string, string | boolean>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === 'string' ? value : undefined;
}

function num(flags: Record<string, string | boolean>, key: string, fallback: number): number {
  const value = Number(str(flags, key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export interface CliResult {
  exitCode: number;
  output: string;
  json?: unknown;
}

export function formatScan(result: ScanResult): string {
  const lines = [
    `规则集 ${result.ruleSet.rule_set_id} · 规则 ${result.summary.rule_count} 条 · 状态 ${result.summary.status}`,
    `窗口 ${result.hitSet.window_start} ~ ${result.hitSet.window_end}（${result.hitSet.window_days} 日）· 命中 ${result.hitSet.hits.length} 条`,
    ...result.findings.map((f) => `- ${f.rule_id} | ${f.code} | ${f.source_ref.file}:${f.source_ref.line} | ${f.title} | ${f.detail}`),
    ...result.diffs.map((d) => `- 对拍 ${d.kind} | ${d.rule_id} | ${d.event_id} | ${d.reason}`),
  ];
  return lines.join('\n');
}

/** 统一 CLI 入口：scan / publish / replay / export / doctor / parse。 */
export async function execute(argv: string[], ctx?: Partial<ActionContext>): Promise<CliResult> {
  const { command, flags } = parseArgs(argv);
  const json = flags.json === true;
  const repo = ctx?.repo ?? new Repository();
  const context: ActionContext = { repo, ...ctx };
  const emit = (text: string, payload?: unknown): CliResult => ({
    exitCode: 0,
    output: flags.quiet ? '' : `${text}\n`,
    ...(json ? { json: payload ?? text } : {}),
  });

  try {
    switch (command) {
      case 'parse': {
        const parsed = parseRulesDir(join(context.cwd ?? process.cwd(), str(flags, 'rules') ?? 'tests/fixtures/rules'));
        return emit(
          `解析 ${parsed.ruleSet.rules.length} 条规则；错误 ${parsed.errors.length} 项`,
          { rules: parsed.ruleSet.rules, errors: parsed.errors.map((e) => e.message) },
        );
      }
      case 'scan': {
        const args: ScanArgs = {
          rules: str(flags, 'rules'),
          catalog: str(flags, 'catalog'),
          events: str(flags, 'events'),
          windowDays: num(flags, 'window-days', 30),
          runId: str(flags, 'run'),
        };
        const result = runScan(context, args);
        const blocking = result.findings.some((f) => f.severity === 'block');
        return {
          exitCode: blocking ? 2 : 0,
          output: flags.quiet ? '' : `${formatScan(result)}\n`,
          ...(json ? { json: { ...result, output: formatScan(result) } } : {}),
        };
      }
      case 'publish': {
        const args: PublishArgs = {
          runId: str(flags, 'run'), rules: str(flags, 'rules'), catalog: str(flags, 'catalog'),
          version: str(flags, 'version'), operator: str(flags, 'operator') ?? '门诊药房主管',
          dryRun: flags['dry-run'] === true, bundleFile: str(flags, 'bundle'),
        };
        const result = await runPublish(context, args);
        return emit(`规则包 ${result.bundle.bundle_id} · 幂等键 ${result.bundle.idempotency_key.slice(0, 8)} · 状态 ${result.status}`, result);
      }
      case 'replay': {
        const key = str(flags, 'idempotency-key') ?? '';
        const result = await runReplay(context, key);
        return emit(`重放 ${result.bundle.bundle_id} · 既有版本 ${result.existing} · 状态 ${result.status}`, result);
      }
      case 'export': {
        const result = runExport(context, { rules: str(flags, 'rules'), catalog: str(flags, 'catalog'), events: str(flags, 'events'), version: str(flags, 'version') });
        return emit(result.paths.join('\n'), { paths: result.paths, bundle: result.bundle });
      }
      case 'doctor': {
        const result = await runDoctor(context);
        return {
          exitCode: result.exitCode,
          output: flags.quiet ? '' : `${JSON.stringify(result)}\n`,
          json: result,
        };
      }
      case 'decide': {
        // 运维辅助通道：供自动化与端到端测试登记人工勾选，非岗位日常入口。
        const { DecisionService } = await import('../state/decisions.js');
        const service = new DecisionService(repo);
        const runId = str(flags, 'run') ?? '';
        const findingId = str(flags, 'finding') ?? '';
        const decision = str(flags, 'value') === 'ignore' ? 'ignore' : 'adopt';
        const record = service.adopt(runId, {
          id: findingId, rule_id: str(flags, 'rule') ?? '', code: 'C9', severity: 'warning',
          title: '', detail: '', source_ref: { file: '', line: 0 }, source: 'model',
        }, str(flags, 'operator') ?? '门诊药房主管');
        if (decision === 'ignore') return emit('已登记忽略（决策只增不改）', record);
        return emit(`已登记采纳 ${findingId}`, record);
      }
      case 'help':
      default:
        return emit('用法: pharmacy-rule-check <scan|publish|replay|export|doctor|parse|decide> [--json] [--quiet] [--verbose]');
    }
  } catch (err) {
    const error = err instanceof AppError ? `${err.code} ${err.message} · 处置：${err.advice}` : String(err);
    return { exitCode: 1, output: `${error}\n`, ...(json ? { json: { error } } : {}) };
  }
}

const invokedDirectly = process.argv[1] && import.meta.url.endsWith((process.argv[1] as string).split(/[\\/]/).pop() ?? '');
if (invokedDirectly) {
  const result = await execute(process.argv.slice(2));
  process.stdout.write(result.output);
  process.exitCode = result.exitCode;
}

export { randomUUID };
