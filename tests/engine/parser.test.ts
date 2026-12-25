import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fallbackLineIndex, parseRuleText, parseRulesDir } from '../../src/engine/ruleset/parser.js';

const rulesDir = join(process.cwd(), 'tests/fixtures/rules');

describe('规则集解析器与源行号索引', () => {
  it('解析 6 条规则，行号与源文件实际行一致', () => {
    const { ruleSet, errors } = parseRulesDir(rulesDir);
    expect(ruleSet.rules).toHaveLength(6);
    expect(ruleSet.rule_set_id).toBe('RS-2026-11-DEMO');
    for (const rule of ruleSet.rules) {
      const source = readFileSync(join(rulesDir, rule.source_ref.file), 'utf8').split('\n');
      expect(source[rule.source_ref.line - 1]).toContain(`rule_id: ${rule.rule_id}`);
    }
    expect(errors.some((e) => e.code === 'E1001')).toBe(true);
  });

  it('坏文件整体不参与，其余文件照常解析', () => {
    const { ruleSet, errors } = parseRulesDir(rulesDir);
    expect(ruleSet.rules.some((r) => r.source_ref.file === 'broken.yaml')).toBe(false);
    expect(errors[0]?.source?.file).toBe('broken.yaml');
    expect(ruleSet.rules.some((r) => r.source_ref.file === '2026-11-addendum.yaml')).toBe(true);
  });

  it('缺字段与缺依据带行号，不抛裸异常', () => {
    const text = 'rule_set_id: RS-TEST\nrules:\n  - rule_id: R-BAD\n    action: splitting\n    applies_to: []\n';
    const parsed = parseRuleText(text, 'bad.yaml');
    expect(parsed.rules[0]?.source_ref.line).toBe(3);
    expect(parsed.rules[0]?.applies_to).toEqual([]);
  });

  it('空目录与空文件不抛异常', () => {
    const dir = mkdtempSync(join(tmpdir(), 'prc-parser-'));
    writeFileSync(join(dir, 'empty.yaml'), '');
    const parsed = parseRulesDir(dir);
    expect(parsed.ruleSet.rules).toEqual([]);
    expect(parsed.errors).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('兜底行号索引器可用', () => {
    const text = 'rules:\n  - rule_id: R-X\n    action: x\n';
    expect(fallbackLineIndex(text, 'R-X')).toBe(2);
  });
});
