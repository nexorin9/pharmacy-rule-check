import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { LineCounter, parseDocument, type YAMLSeq } from 'yaml';
import { AppError } from '../../shared/errors.js';
import { sha256 } from '../../shared/hash.js';
import type { Rule, RuleSet, SourceRef } from '../../shared/types.js';

export interface ParseError extends AppError {
  code: string;
  source?: SourceRef;
}

export interface ParsedFile {
  file: string;
  rules: Rule[];
  errors: ParseError[];
}

function lineOf(text: string, offset: number | undefined): number {
  if (offset === undefined) return 1;
  return text.slice(0, offset).split('\n').length;
}

/** 兜底索引器：当 CST range 缺失时，按规则块的 rule_id 文本偏移定位行号。 */
export function fallbackLineIndex(text: string, ruleId: string, occurrence = 0): number {
  const lines = text.split('\n');
  const found: number[] = [];
  lines.forEach((line, index) => {
    if (new RegExp(`rule_id\\s*:\\s*['"]?${escapeRegExp(ruleId)}['"]?\\s*$`).test(line.trimEnd())) {
      found.push(index + 1);
    }
  });
  return found[occurrence] ?? 1;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseRuleText(text: string, file: string): ParsedFile {
  const errors: ParseError[] = [];
  const rules: Rule[] = [];
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter, uniqueKeys: false });

  if (doc.errors.length > 0) {
    for (const err of doc.errors) {
      const line = counter.linePos(err.pos?.[0] ?? 0).line;
      errors.push(new AppError('E1001', `${file}:${line} ${err.message.split('\n')[0]}`, { file, line }) as ParseError);
    }
    return { file, rules, errors };
  }

  const ruleSetId = String(doc.get('rule_set_id') ?? 'UNSPECIFIED');
  const scope = String(doc.get('scope') ?? 'outpatient_pharmacy');
  const seq = doc.get('rules', true) as YAMLSeq | undefined;
  if (!seq || !Array.isArray(seq.items)) return { file, rules: [], errors };

  let fallbackOccurrence = 0;
  const seen = new Map<string, number>();
  for (const item of seq.items) {
    const plain = (item as { toJS?: (doc: unknown) => unknown }).toJS?.(doc) as Record<string, unknown> | undefined;
    if (!plain || typeof plain !== 'object') continue;
    const ruleId = String(plain.rule_id ?? '');
    const occurrence = seen.get(ruleId) ?? fallbackOccurrence;
    seen.set(ruleId, occurrence + 1);
    fallbackOccurrence += 1;

    const range = (item as { range?: [number, number, number] }).range;
    const line = range ? counter.linePos(range[0]).line : fallbackLineIndex(text, ruleId, occurrence);
    const quote = text.split('\n')[line - 1]?.trim() ?? '';
    rules.push({
      rule_id: ruleId,
      action: (plain.action ?? '') as string | string[],
      applies_to: Array.isArray(plain.applies_to) ? plain.applies_to.map(String) : [],
      condition: isRecord(plain.condition) ? plain.condition : {},
      effect: isRecord(plain.effect) ? plain.effect : {},
      basis: isRecord(plain.basis) ? (plain.basis as { source?: string; clause?: string }) : undefined,
      source_ref: { file, line, quote },
    });
  }
  // rule_set_id 不随单条规则存储，挂在首条规则所在文件的元信息里由调用方读取。
  if (rules.length > 0) Object.defineProperty(rules, 'ruleSetId', { value: ruleSetId, enumerable: false });
  if (rules.length > 0) Object.defineProperty(rules, 'scope', { value: scope, enumerable: false });
  return { file, rules, errors };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function yamlFiles(dir: string): string[] {
  if (!statSync(dir).isDirectory()) return [dir];
  return readdirSync(dir)
    .filter((name) => /\.(ya?ml)$/i.test(name))
    .sort()
    .map((name) => join(dir, name));
}

/** 多文件隔离：一个文件语法错误只使该文件退出本次判定，其它文件照常解析。 */
export function parseRulesDir(dir: string): { ruleSet: RuleSet; errors: ParseError[] } {
  const target = resolve(dir);
  let files: string[] = [];
  try {
    files = yamlFiles(target);
  } catch {
    files = [];
  }
  const errors: ParseError[] = [];
  const rules: Rule[] = [];
  let ruleSetId = 'UNSPECIFIED';
  let scope = 'outpatient_pharmacy';

  for (const file of files) {
    let text = '';
    try {
      text = readFileSync(file, 'utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    } catch (err) {
      errors.push(new AppError('E1001', `读取失败: ${String(err)}`, { file, line: 1 }) as ParseError);
      continue;
    }
    if (!text.trim()) continue;
    const parsed = parseRuleText(text, basename(file));
    errors.push(...parsed.errors);
    const meta = parsed.rules as Rule[] & { ruleSetId?: string; scope?: string };
    if (meta.ruleSetId) ruleSetId = meta.ruleSetId;
    if (meta.scope) scope = meta.scope;
    rules.push(...parsed.rules);
  }

  return {
    ruleSet: {
      rule_set_id: ruleSetId,
      scope,
      rules,
      sourceFiles: files.map((f) => basename(f)),
      source_hash: sha256(files.map((f) => `${basename(f)}:${readFileSync(f, 'utf8')}`).join('\n')),
    },
    errors,
  };
}
