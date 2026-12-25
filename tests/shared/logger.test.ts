import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/shared/logger.js';
import { ERROR_CATALOG } from '../../src/shared/errors.js';
import { buildRunSummary, scanRules } from '../../src/engine/index.js';
import { join } from 'node:path';

describe('结构化日志、运行摘要与错误码表', () => {
  it('每行可 JSON.parse 且字段齐全，不含 token', () => {
    const lines: string[] = [];
    const logger = createLogger({ runId: 'run-1', secrets: ['SECRET_TOKEN'], sink: (line) => lines.push(line) });
    logger.info('scan.start', { token: 'SECRET_TOKEN', rule_count: 6 });
    for (const line of lines) {
      const record = JSON.parse(line) as Record<string, unknown>;
      expect(record).toHaveProperty('at');
      expect(record).toHaveProperty('level');
      expect(record).toHaveProperty('run_id');
      expect(record).toHaveProperty('event');
    }
    expect(lines.join('')).not.toContain('SECRET_TOKEN');
  });
  it('运行摘要条数与实际一致', () => {
    const result = scanRules({ rulesDir: join(process.cwd(), 'tests/fixtures/rules'), catalog: [], events: [] });
    const summary = buildRunSummary(result, 3);
    expect(summary.rule_count).toBe(result.ruleSet.rules.length);
    expect(summary.bundled_count).toBe(3);
    expect(['completed', 'degraded']).toContain(summary.status);
  });
  it('错误码表无重复码且每条有处置建议', () => {
    const entries = Object.entries(ERROR_CATALOG);
    expect(new Set(entries.map(([code]) => code)).size).toBe(entries.length);
    for (const [, value] of entries) expect(value.advice.length).toBeGreaterThan(0);
  });
});
