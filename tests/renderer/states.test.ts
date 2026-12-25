import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding, RuleBundle } from '../../src/shared/types';
import App, { type AppInitialData, type AppProps } from '../../src/renderer/App';
import type { ErrorKind } from '../../src/renderer/components/ErrorState';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | undefined;
let root: Root | undefined;

function render(props: AppProps = {}): void {
  container = document.createElement('div');
  document.body.appendChild(container);
  const currentRoot = createRoot(container);
  root = currentRoot;
  act(() => {
    currentRoot.render(h(App, props));
  });
}

function text(selector: string): string {
  return document.querySelector(selector)?.textContent ?? '';
}

function click(selector: string): void {
  const node = document.querySelector(selector) as HTMLButtonElement | null;
  if (!node) throw new Error(`找不到可点击元素：${selector}`);
  act(() => node.click());
}

function destroy(): void {
  if (!root) return;
  const currentRoot = root;
  const currentContainer = container;
  root = undefined;
  act(() => currentRoot.unmount());
  currentContainer?.remove();
}

afterEach(() => {
  destroy();
  vi.useRealTimers();
});

const finding: Finding = {
  id: 'f1',
  rule_id: 'R-001',
  code: 'C1',
  severity: 'block',
  title: '归属冲突',
  detail: '规则归属与目录不一致',
  source_ref: { file: 'rules/2026-11.yaml', line: 12, quote: 'rule_id: R-001' },
  evidence: [{ file: 'catalog.csv', line: 12, quote: 'R-001,阿莫西林,0.25g' }],
  source: 'deterministic',
  decision: 'adopted',
};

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

const base: AppInitialData = { findings: [finding], bundle };

describe('七态：空 / 加载 / 错', () => {
  it('空态给出拖放框、绝对路径与上次扫描：从未', () => {
    render();
    expect(document.querySelector('[data-testid="empty-state"]')).not.toBeNull();
    expect(text('[data-testid="drop-zone"]')).toContain('拖放规则文件');
    expect(text('[data-testid="empty-state"]')).toContain('rules-inbox/');
    expect(text('[data-testid="last-scan"]')).toBe('上次扫描：从未');
    expect(document.querySelector('[data-testid="inbox-path"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="empty-state"]')?.getAttribute('data-inbox-path') ?? '').toContain('rules-inbox');
    expect(document.querySelectorAll('[data-finding-id]')).toHaveLength(0);
  });

  it('加载态显示进度与实时计数', () => {
    render({ initialData: { loading: { progress: 40, ruleCount: 18, catalogCount: 213 } } });
    expect(document.querySelector('[data-testid="loading-state"]')).not.toBeNull();
    expect(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40');
    expect(text('[data-testid="loading-count"]')).toBe('扫描中 · 规则 18 条 / 目录 213 项');
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(0);
  });

  it('错误态按目录 / 模型 / 回执 / 凭据分别给可操作提示', () => {
    const cases: Array<[ErrorKind, string]> = [
      ['catalog', '目录接口不可用'],
      ['model', '模型不可达'],
      ['receipt', '回执 rejected'],
      ['credentials', '凭据缺失'],
    ];
    for (const [kind, phrase] of cases) {
      render({ initialData: { error: { kind, code: 'E4003' } } });
      const state = document.querySelector('[data-testid="error-state"]');
      expect(state?.getAttribute('data-kind')).toBe(kind);
      expect(text('.error-title')).toBe(phrase);
      expect(text('[data-testid="error-advice"]').length).toBeGreaterThan(8);
      expect(text('[data-testid="error-code"]')).toBe('E4003');
      expect(document.querySelector('[data-action="retry"]')).not.toBeNull();
      destroy();
    }
  });
});

describe('二次确认与危险提示', () => {
  it('未二次确认不触发 onPublish，确认后写明规则条数与幂等键', () => {
    const onPublish = vi.fn();
    render({ initialData: base, onPublish });

    click('[data-action="publish"]');
    expect(document.querySelector('[data-testid="confirm-dialog"]')).not.toBeNull();
    expect(onPublish).not.toHaveBeenCalled();
    expect(text('[data-testid="confirm-impact"]')).toContain('影响规则 18 条');
    expect(text('[data-testid="confirm-impact"]')).toContain('1234abcd');

    click('[data-action="cancel"]');
    expect(document.querySelector('[data-testid="confirm-dialog"]')).toBeNull();
    expect(onPublish).not.toHaveBeenCalled();

    click('[data-action="publish"]');
    click('[data-action="confirm"]');
    expect(onPublish).toHaveBeenCalledTimes(1);
  });

  it('危险 toast 不自动消失，普通 toast 4 秒后消失', () => {
    vi.useFakeTimers();
    render({
      initialData: {
        ...base,
        toast: { level: 'danger', message: '回执 rejected：规则包未下发' },
      },
    });
    expect(document.querySelector('[data-testid="toast"]')?.getAttribute('data-level')).toBe('danger');
    act(() => vi.advanceTimersByTime(10000));
    expect(document.querySelector('[data-testid="toast"]')).not.toBeNull();

    destroy();
    render({
      initialData: {
        ...base,
        toast: { level: 'success', message: '已采纳 R-001' },
      },
    });
    expect(document.querySelector('[data-testid="toast"]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(4000));
    expect(document.querySelector('[data-testid="toast"]')).toBeNull();
  });
});

describe('768 窄档与对拍表', () => {
  it('768 窄档收起右栏为抽屉', () => {
    render({ initialData: base, narrow: true });
    expect(document.querySelector('.app-shell')?.getAttribute('data-narrow')).toBe('true');
    const detail = document.querySelector('[data-testid="detail-column"]');
    expect(detail?.classList.contains('is-drawer')).toBe(true);
    expect(detail?.getAttribute('data-collapsed')).toBe('true');
    click('[data-action="toggle-detail"]');
    expect(document.querySelector('[data-testid="detail-column"]')?.getAttribute('data-collapsed')).toBe('false');

    destroy();
    render({ initialData: base, narrow: false });
    expect(document.querySelector('[data-testid="detail-column"]')?.getAttribute('data-collapsed')).toBe('false');
  });

  it('对拍表格未命中行可展开显示流水原文', () => {
    render({
      initialData: {
        ...base,
        reconcile: {
          total: 42,
          hitCount: 41,
          rows: [
            {
              rule_id: 'R-001',
              event_id: 'EVT-1001',
              drug_code: 'D-001',
              action: 'dispensing',
              matched: true,
            },
            {
              rule_id: 'R-003',
              event_id: 'EVT-1002',
              drug_code: 'D-003',
              action: 'dispensing',
              matched: false,
              reason: '规则未覆盖拆零动作',
              raw: 'EVT-1002|D-003|splitting|2026-11-10T09:12:00Z',
            },
          ],
        },
      },
    });
    expect(text('[data-testid="reconcile-summary"]')).toBe('命中 41 / 42 条');
    expect(text('[data-testid="raw-event"]')).toBe('');
    expect(document.querySelectorAll('[data-action="toggle-raw"]')).toHaveLength(1);
    click('[data-action="toggle-raw"]');
    expect(text('[data-testid="raw-event"]')).toContain('EVT-1002|D-003|splitting');
    expect(text('[data-raw-for="EVT-1002"]')).toContain('规则未覆盖拆零动作');
  });

  it('日志按 JSON 行展示且不含 token', () => {
    render({
      initialData: {
        ...base,
        logs: [
          '{"at":"2026-11-10T00:00:00Z","level":"info","event":"scan","token":"SUPER_SECRET_TOKEN"}',
          'plain line with api_key: "ANOTHER_SECRET"',
        ],
        logSecrets: ['SUPER_SECRET_TOKEN', 'ANOTHER_SECRET'],
      },
    });
    click('[data-view-tab="logs"]');
    const logText = text('[data-testid="log-view"]');
    expect(logText).toContain('"event":"scan"');
    expect(logText).not.toContain('SUPER_SECRET_TOKEN');
    expect(logText).not.toContain('ANOTHER_SECRET');
    expect(logText).toContain('[REDACTED]');
  });
});
