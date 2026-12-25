import { readFileSync } from 'node:fs';
import type { CatalogItem, DispenseEvent } from '../shared/types.js';
import { AppError } from '../shared/errors.js';

export interface CsvIssue {
  line: number;
  code: string;
  message: string;
}

export interface CsvReadResult<T> {
  rows: T[];
  issues: CsvIssue[];
  stats: { blank: number; comments: number; duplicates: number; truncated: number };
}

export interface DecodeOptions {
  encoding?: 'utf-8' | 'gbk';
  maxFieldLength?: number;
}

/** BOM 剥离 + UTF-8/GBK 解码；无法解码时给明确错误码与文件名，不静默丢行。 */
export function decodeInput(buffer: Buffer, file: string, options: DecodeOptions = {}): string {
  let bytes = buffer;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) bytes = bytes.subarray(2);
  if (options.encoding === 'gbk') return new TextDecoder('gbk', { fatal: false }).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gbk', { fatal: true }).decode(bytes);
    } catch {
      throw new AppError('E8001', `文件 ${file} 既非 UTF-8 也非 GBK`);
    }
  }
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { current += '"'; i += 1; } else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      cells.push(current);
      current = '';
    } else current += ch;
  }
  cells.push(current);
  return cells;
}

interface ParsedCsv {
  header: string[];
  records: Array<{ line: number; cells: string[] }>;
  issues: CsvIssue[];
  stats: CsvReadResult<unknown>['stats'];
}

function parseCsv(text: string, maxFieldLength: number): ParsedCsv {
  const lines = text.split(/\r?\n/);
  const issues: CsvIssue[] = [];
  const stats = { blank: 0, comments: 0, duplicates: 0, truncated: 0 };
  const seen = new Set<string>();
  let header: string[] = [];
  const records: Array<{ line: number; cells: string[] }> = [];

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    if (!line.trim()) { stats.blank += 1; return; }
    if (line.trimStart().startsWith('#')) { stats.comments += 1; return; }
    const cells = splitCsvLine(line).map((cell) => {
      if (cell.length <= maxFieldLength) return cell;
      stats.truncated += 1;
      issues.push({ line: lineNo, code: 'W-LONG', message: `字段超过 ${maxFieldLength} 字符，已截断（原长 ${cell.length}）` });
      return cell.slice(0, maxFieldLength);
    });
    if (header.length === 0) { header = cells.map((c) => c.trim()); return; }
    const key = cells.join('\u0001');
    if (seen.has(key)) { stats.duplicates += 1; return; }
    seen.add(key);
    if (cells.length !== header.length) {
      issues.push({ line: lineNo, code: 'E1002', message: `列数 ${cells.length} 与表头 ${header.length} 不符` });
      return;
    }
    records.push({ line: lineNo, cells });
  });
  return { header, records, issues, stats };
}

function toObjects(csv: ParsedCsv): Array<{ line: number; value: Record<string, string> }> {
  return csv.records.map((record) => ({
    line: record.line,
    value: Object.fromEntries(csv.header.map((key, i) => [key, record.cells[i] ?? ''])),
  }));
}

function bool(value: string | undefined): boolean | undefined {
  if (value === undefined || value === '') return undefined;
  return ['true', 'yes', '1', '是'].includes(value.toLowerCase());
}

export function readCatalogCsv(file: string, options: DecodeOptions = {}): CsvReadResult<CatalogItem & { source_line: number }> {
  const text = decodeInput(readFileSync(file), file, options);
  const csv = parseCsv(text, options.maxFieldLength ?? 200);
  const rows = toObjects(csv).map(({ line, value }) => ({
    code: value.code ?? '', name: value.name ?? '', spec: value.spec ?? '',
    dosage_form: value.dosage_form ?? '', unit: value.unit ?? '',
    packaging_code: value.packaging_code || undefined,
    tier: value.tier || undefined,
    is_prescription: bool(value.is_prescription),
    is_active: bool(value.is_active),
    updated_at: value.updated_at || undefined,
    source_line: line,
  }));
  return { rows, issues: csv.issues, stats: csv.stats };
}

export function readEventsCsv(file: string, options: DecodeOptions = {}): CsvReadResult<DispenseEvent> {
  const text = decodeInput(readFileSync(file), file, options);
  const csv = parseCsv(text, options.maxFieldLength ?? 200);
  const rows = toObjects(csv).map(({ value }) => ({
    event_id: value.event_id ?? '', drug_code: value.drug_code ?? '',
    action: value.action ?? '', rule_id: value.rule_id || undefined,
    department: value.department || undefined, occurred_at: value.occurred_at ?? '',
  }));
  return { rows, issues: csv.issues, stats: csv.stats };
}
