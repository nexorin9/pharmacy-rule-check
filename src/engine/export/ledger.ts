import type { Finding } from '../../shared/types.js';
import { describeError } from '../../shared/errors.js';

export const LEDGER_COLUMNS = ['规则 ID', '冲突类型', '严重度', '源文件', '行号', '处置建议'] as const;

function escapeCsv(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]!);
}

export interface ExportMeta {
  generatedAt: string;
  ruleSetId: string;
  sourceFiles: string[];
}

function headerLines(meta: ExportMeta): string[] {
  return [
    `生成时间：${meta.generatedAt}`,
    `来源规则集：${meta.ruleSetId}`,
    `来源文件：${meta.sourceFiles.join('、') || '（无）'}`,
  ];
}

/** 冲突清单 CSV：一行一条结论，列固定。 */
export function exportLedgerCsv(findings: Finding[], meta: ExportMeta): string {
  const rows = findings.map((finding) => [
    finding.rule_id, finding.code, finding.severity, finding.source_ref.file,
    finding.source_ref.line, finding.advice ?? describeErrorSafe(finding.code),
  ]);
  return [
    ...headerLines(meta).map((line) => `# ${line}`),
    LEDGER_COLUMNS.map(escapeCsv).join(','),
    ...rows.map((row) => row.map(escapeCsv).join(',')),
    '',
  ].join('\n');
}

/** 冲突清单 HTML：可直接用浏览器打开。 */
export function exportLedgerHtml(findings: Finding[], meta: ExportMeta): string {
  const body = findings.map((finding) => `<tr>
    <td>${escapeHtml(finding.rule_id)}</td><td>${escapeHtml(finding.code)}</td>
    <td>${escapeHtml(finding.severity)}</td><td>${escapeHtml(finding.source_ref.file)}</td>
    <td class="num">${finding.source_ref.line}</td><td>${escapeHtml(finding.advice ?? describeErrorSafe(finding.code))}</td>
  </tr>`).join('\n');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>冲突清单 · ${escapeHtml(meta.ruleSetId)}</title>
<style>body{font-family:"Microsoft YaHei",sans-serif;margin:24px;color:#1F2430}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #E2E5EA;padding:6px 8px;text-align:left}th{background:#F5F6F8}.num{font-variant-numeric:tabular-nums}</style>
</head><body><h1>冲突清单</h1><p>${headerLines(meta).map(escapeHtml).join('<br>')}</p>
<table><thead><tr>${LEDGER_COLUMNS.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></body></html>\n`;
}

function describeErrorSafe(code: string): string {
  try { return describeError(code).advice; } catch { return '按结论详情处理'; }
}
