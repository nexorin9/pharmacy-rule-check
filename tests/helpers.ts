import { join } from 'node:path';
import { readCatalogCsv, readEventsCsv } from '../src/engine/io.js';
import { parseRuleText } from '../src/engine/ruleset/parser.js';
import type { CatalogItem, DispenseEvent, Rule } from '../src/shared/types.js';

export const FIXTURES = join(process.cwd(), 'tests/fixtures');

export function fixtureCatalog(): CatalogItem[] {
  return readCatalogCsv(join(FIXTURES, 'catalog.csv')).rows;
}

export function fixtureEvents(): DispenseEvent[] {
  return readEventsCsv(join(FIXTURES, 'dispense-events.csv')).rows;
}

export function fixtureRules(): Rule[] {
  const text = 'rule_set_id: RS-TEST\nscope: outpatient_pharmacy\nrules:\n' + [
    '  - rule_id: R001-NORMAL',
    '    action: dispensing',
    '    applies_to: [YC001, YC002]',
    '    condition: { is_prescription: true, tier: A }',
    '    effect: { allow: true }',
    '    basis: { source: 制度, clause: 第3条 }',
    '  - rule_id: R002-OWNER-CONFLICT',
    '    action: [splitting, dispensing]',
    '    applies_to: [YC003]',
    '    condition: { dosage_form: 缓释片 }',
    '    effect: { allow: false }',
    '    basis: { source: 制度, clause: 第4条 }',
    '  - rule_id: R003-ORPHAN',
    '    action: splitting',
    '    applies_to: [YC999]',
    '    condition: { tier: B }',
    '    effect: { allow: true }',
    '    basis: { source: 制度, clause: 第5条 }',
    '  - rule_id: R004-NONSTANDARD',
    '    action: splitting',
    '    applies_to: [YC004]',
    '    condition: { split_allowed: " YES " }',
    '    effect: { allow: true }',
    '    basis: { source: 制度, clause: 第6条 }',
    '  - rule_id: R005-NO-BASIS',
    '    action: returning',
    '    applies_to: [YC005]',
    '    condition: { tier: C }',
    '    effect: { allow: false }',
    '    basis: { clause: 第7条 }',
    '  - rule_id: R006-CATCHALL',
    '    action: preparing',
    '    applies_to: [YC006]',
    '    condition: { tier: B }',
    '    effect: { allow: true }',
    '    basis: { source: 制度, clause: 第9条 }',
  ].join('\n') + '\n';
  return parseRuleText(text, 'fixture.yaml').rules;
}

export function rule(overrides: Partial<Rule> = {}): Rule {
  return {
    rule_id: 'R-TEST',
    action: 'dispensing',
    applies_to: ['YC001'],
    condition: { tier: 'A' },
    effect: { allow: true },
    basis: { source: '门诊药房发药规则制度', clause: '第3条' },
    source_ref: { file: 'fixture.yaml', line: 4, quote: 'rule_id: R-TEST' },
    ...overrides,
  };
}
