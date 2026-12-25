import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { Finding, RuleBundle } from '../../src/shared/types';
import App, { type AppInitialData } from '../../src/renderer/App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(element: ReturnType<typeof h>): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(element);
  });
}

function text(selector: string): string {
  return document.querySelector(selector)?.textContent ?? '';
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const findings: Finding[] = [
  {
    id: 'f1',
    rule_id: 'R-001',
    code: 'C1',
    severity: 'block',
    title: '归属冲突',
    detail: '规则归属与目录不一致',
    source_ref: { file: 'rules/2026-11.yaml', line: 12, quote: 'rule_id: R-001\naction: 发药' },
    evidence: [{ file: 'catalog.csv', line: 12, quote: 'R-001,阿莫西林,0.25g' }],
    source: 'deterministic',
    decision: 'adopted',
  },
  {
    id: 'f2',
    rule_id: 'R-002',
    code: 'C3',
    severity: 'warning',
    title: '目录未覆盖',
    detail: '目录字段未覆盖',
    source_ref: { file: 'rules/2026-11.yaml', line: 45, quote: 'rule_id: R-002' },
    evidence: [{ file: 'catalog.csv', line: 45, quote: 'R-002,头孢呋辛,0.5g' }],
    source: 'deterministic',
    decision: 'adopted',
  },
  {
    id: 'f3',
    rule_id: 'R-003',
    code: 'C9',
    severity: 'warning',
    title: '语义互斥',
    detail: '与 R-001 在同一动作上互斥',
    source_ref: { file: 'rules/addendum.yaml', line: 7, quote: 'rule_id: R-003' },
    evidence: [{ file: 'catalog.csv', line: 7, quote: 'R-003,布洛芬,0.2g' }],
    source: 'model',
  },
  {
    id: 'f4',
    rule_id: 'R-004',
    code: 'C1',
    severity: 'block',
    title: '归属冲突二',
    detail: '规则归属与目录不一致',
    source_ref: { file: 'rules/2026-11.yaml', line: 80, quote: 'rule_id: R-004' },
    evidence: [{ file: 'catalog.csv', line: 80, quote: 'R-004,青霉素,0.5g' }],
    source: 'deterministic',
    decision: 'adopted',
  },
];

const bundle: RuleBundle = {
  bundle_id: 'bundle-1',
  rule_set_id: 'rs-2026-11',
  version: 'r-2026-11-10.1',
  generated_at: '2026-11-10T00:00:00.000Z',
  source_hash: 'a'.repeat(64),
  rules: Array.from({ length: 18 }, (_, index) => ({
    rule_id: `R-${String(index + 1).padStart(3, '0')}`,
    scope: 'outpatient',
    action: 'dispensing',
    applies_to: [],
    condition: {},
    effect: {},
    basis: {},
    source_ref: { file: 'rules/2026-11.yaml', line: index + 1 },
  })),
  catalog_refs: [],
  bundle_sha256: `abcdef12${'0'.repeat(56)}`,
  idempotency_key: `1234abcd${'0'.repeat(56)}`,
};

function rowIds(): string[] {
  return Array.from(document.querySelectorAll('[data-finding-id].finding-row')).map(
    (node) => node.getAttribute('data-finding-id') ?? '',
  );
}

const withData = (initialData: AppInitialData) => h(App, { initialData });

describe('核心界面：四数字位 / 结论列表 / 两栏原文 / 摘要', () => {
  it('顶部四个数字位显示注入值，0 值呈灰态', () => {
    render(
      withData({
        findings,
        stats: { ruleCount: 18, conflictCount: 3, orphanCount: 2, neverCount: 0 },
        bundle,
      }),
    );
    expect(document.querySelectorAll('[data-stat]')).toHaveLength(4);
    const expected: Array<[string, string]> = [
      ['rules', '18'],
      ['conflict', '3'],
      ['orphan', '2'],
      ['never', '0'],
    ];
    for (const [key, value] of expected) {
      expect(text(`[data-stat="${key}"] .stat-value`), `${key} 数字位`).toBe(value);
    }
    expect(document.querySelector('[data-stat="never"]')?.classList.contains('is-zero')).toBe(true);
    expect(document.querySelector('[data-stat="rules"]')?.classList.contains('is-zero')).toBe(false);
  });

  it('列表行数与顺序正确，可按行号排序、按 code 过滤', () => {
    render(withData({ findings, bundle }));
    expect(rowIds()).toEqual(['f1', 'f2', 'f3', 'f4']);

    const sortButton = document.querySelector('[data-testid="sort-line"]') as HTMLButtonElement;
    act(() => sortButton.click());
    expect(rowIds()).toEqual(['f3', 'f1', 'f2', 'f4']);

    const select = document.querySelector('[data-testid="code-filter"]') as HTMLSelectElement;
    act(() => {
      select.value = 'C1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(rowIds().sort()).toEqual(['f1', 'f4']);
    expect(document.querySelectorAll('[data-code]')).toHaveLength(2);
  });

  it('两栏原文均含对应行号文本，未判定时写明语义互斥未判定', () => {
    render(withData({ findings, bundle }));
    expect(text('[data-pane="rule"]')).toContain('L12');
    expect(text('[data-pane="catalog"]')).toContain('L12');
    expect(text('[data-pane="rule"]')).toContain('rule_id: R-001');
    expect(text('[data-pane="catalog"]')).toContain('R-001,阿莫西林,0.25g');
    expect(text('[data-testid="detail-reason"]')).not.toContain('语义互斥未判定');

    const third = document.querySelector('[data-finding-id="f3"].finding-row button') as HTMLButtonElement;
    act(() => third.click());
    expect(text('[data-pane="rule"]')).toContain('L7');
    expect(text('[data-pane="catalog"]')).toContain('L7');
    expect(text('[data-testid="detail-reason"]')).toBe('语义互斥未判定');
  });

  it('状态条与包摘要显示确定性/语义计数、规则条数与两个前 8 位', () => {
    render(withData({ findings, bundle }));
    expect(text('[data-testid="status-line"]')).toBe('确定性 3 条已判定 · 语义 1 条待判定');
    expect(text('[data-field="rule-count"]')).toBe('18');
    expect(text('[data-field="hash8"]')).toBe('abcdef12');
    expect(text('[data-field="idem8"]')).toBe('1234abcd');
    expect(text('[data-field="version"]')).toBe('r-2026-11-10.1');
    const summary = document.querySelector('[data-testid="bundle-summary"]');
    expect(summary?.getAttribute('data-hash8')).toBe('abcdef12');
    expect(summary?.getAttribute('data-idem8')).toBe('1234abcd');
  });
});
