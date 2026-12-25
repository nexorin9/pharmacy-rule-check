import { useCallback, useMemo, useState } from 'react';
import type { Finding, FindingCode, RuleBundle } from '../shared/types';
import { StatBar, type StatValues } from './components/StatBar';
import { FindingList } from './components/FindingList';
import { FindingDetail } from './components/FindingDetail';
import { BundleSummary } from './components/BundleSummary';
import { ReconcileTable, type ReconcileData } from './components/ReconcileTable';
import { LogView } from './components/LogView';
import { EmptyState } from './components/EmptyState';
import { LoadingState, type LoadingView } from './components/LoadingState';
import { ErrorState, type ErrorView } from './components/ErrorState';
import { Toast, type ToastView } from './components/Toast';
import { ConfirmDialog } from './components/ConfirmDialog';

const DEFAULT_INBOX = 'C:/pharmacy/rules-inbox';

/** 初始数据由外部注入，便于测试与后续接 Electron bridge；不注入即为空态。 */
export interface AppInitialData {
  findings?: Finding[];
  stats?: StatValues;
  bundle?: RuleBundle | null;
  reconcile?: ReconcileData | null;
  logs?: string[];
  logSecrets?: string[];
  status?: { deterministic: number; semantic: number };
  inboxPath?: string;
  lastScan?: string;
  loading?: LoadingView | null;
  error?: ErrorView | null;
  toast?: ToastView | null;
  offline?: boolean;
  scanning?: boolean;
  progress?: number;
  publishReceipt?: string;
}

export interface AppProps {
  initialData?: AppInitialData;
  /** 强制窄档（jsdom 下媒体查询不生效），真实窗口默认按 innerWidth 判定 */
  narrow?: boolean;
  onAdopt?: (findingId: string) => void;
  onIgnore?: (findingId: string) => void;
  onPublish?: () => void;
  onTerminate?: () => void;
  onRetry?: () => void;
  onDropFiles?: (files: FileList | null) => void;
}

type Decision = 'adopted' | 'ignored';

export function App({
  initialData,
  narrow,
  onAdopt,
  onIgnore,
  onPublish,
  onTerminate,
  onRetry,
  onDropFiles,
}: AppProps) {
  const data = initialData ?? {};
  const findings = data.findings ?? [];
  const bundle = data.bundle ?? null;

  const [selectedId, setSelectedId] = useState(() => findings[0]?.id ?? '');
  const [filterCode, setFilterCode] = useState<FindingCode | 'ALL'>('ALL');
  const [sortByLine, setSortByLine] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, Decision>>(() =>
    Object.fromEntries(
      findings
        .filter((finding) => finding.decision === 'adopted' || finding.decision === 'ignored')
        .map((finding) => [finding.id, finding.decision as Decision]),
    ),
  );
  const [toast, setToast] = useState<ToastView | null>(data.toast ?? null);
  const [view, setView] = useState<'main' | 'logs'>('main');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'publish' | 'terminate' | null>(null);

  const isNarrow = narrow ?? (typeof window !== 'undefined' && window.innerWidth <= 768);

  const stats = useMemo<StatValues>(() => {
    if (data.stats) return data.stats;
    return {
      ruleCount: bundle?.rules.length ?? 0,
      conflictCount: findings.filter((f) => f.code === 'C1' || f.code === 'C2').length,
      orphanCount: findings.filter((f) => f.code === 'C3' || f.code === 'C4').length,
      neverCount: findings.filter((f) => f.code === 'C5' || f.code === 'C6').length,
    };
  }, [data.stats, findings, bundle]);

  const deterministicDecided =
    data.status?.deterministic ??
    findings.filter((f) => f.source === 'deterministic' && decisions[f.id] !== 'ignored').length;
  const semanticPending =
    data.status?.semantic ??
    findings.filter((f) => f.source === 'model' && !decisions[f.id]).length;

  const selected = findings.find((finding) => finding.id === selectedId) ?? findings[0] ?? null;

  const handleAdopt = useCallback(
    (id: string) => {
      setDecisions((prev) => ({ ...prev, [id]: 'adopted' }));
      onAdopt?.(id);
      setToast({ level: 'success', message: `已采纳 ${id}` });
    },
    [onAdopt],
  );

  const handleIgnore = useCallback(
    (id: string) => {
      setDecisions((prev) => ({ ...prev, [id]: 'ignored' }));
      onIgnore?.(id);
      setToast({ level: 'warning', message: `已忽略 ${id}` });
    },
    [onIgnore],
  );

  const dismissToast = useCallback(() => setToast(null), []);
  const closeDialog = useCallback(() => setConfirmKind(null), []);

  const confirmPublish = useCallback(() => {
    setConfirmKind(null);
    onPublish?.();
    setToast({ level: 'success', message: '规则包已下发' });
  }, [onPublish]);

  const confirmTerminate = useCallback(() => {
    setConfirmKind(null);
    onTerminate?.();
    setToast({ level: 'warning', message: '扫描已终止，请重新投递规则文件' });
  }, [onTerminate]);

  const dialogConfig =
    confirmKind === 'publish'
      ? {
          title: '确认下发规则包？',
          description: '下发后药房系统将按该版本执行，请确认已逐条核对结论。',
          impact: `影响规则 ${stats.ruleCount} 条 · 幂等键 ${bundle?.idempotency_key.slice(0, 8) ?? '——'}`,
          confirmLabel: '确认下发',
          tone: 'primary' as const,
          onConfirm: confirmPublish,
        }
      : confirmKind === 'terminate'
        ? {
            title: '确认终止本次扫描？',
            description: '终止后当前扫描进度不会保存，需重新投递规则文件。',
            impact: `已扫描规则 ${data.loading?.ruleCount ?? stats.ruleCount} 条 · 目录 ${data.loading?.catalogCount ?? 0} 项 · 幂等键 ${bundle?.idempotency_key.slice(0, 8) ?? '——'}`,
            confirmLabel: '确认终止',
            tone: 'danger' as const,
            onConfirm: confirmTerminate,
          }
        : null;

  return (
    <div className={`app-shell${isNarrow ? ' is-narrow' : ''}`} data-narrow={isNarrow} data-view={view}>
      <header className="app-header">
        <div className="app-brand">
          <svg className="app-brand-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3v18M3 12h18" />
            <circle cx="12" cy="12" r="9" />
          </svg>
          <span className="app-brand-text">门诊药房发药规则校验</span>
        </div>
        <nav className="app-tabs" aria-label="视图切换">
          <button
            type="button"
            className={`app-tab${view === 'main' ? ' is-active' : ''}`}
            data-view-tab="main"
            aria-current={view === 'main' ? 'page' : undefined}
            onClick={() => setView('main')}
          >
            核查结论
          </button>
          <button
            type="button"
            className={`app-tab${view === 'logs' ? ' is-active' : ''}`}
            data-view-tab="logs"
            aria-current={view === 'logs' ? 'page' : undefined}
            onClick={() => setView('logs')}
          >
            日志
          </button>
        </nav>
      </header>

      {view === 'logs' ? (
        <main className="state-view">
          <LogView lines={data.logs ?? []} secrets={data.logSecrets} />
        </main>
      ) : data.error ? (
        <main className="state-view">
          <ErrorState error={data.error} onRetry={onRetry} />
        </main>
      ) : data.loading ? (
        <main className="state-view">
          <LoadingState loading={data.loading} onTerminate={() => setConfirmKind('terminate')} />
        </main>
      ) : findings.length === 0 ? (
        <main className="state-view">
          <EmptyState
            inboxPath={data.inboxPath ?? DEFAULT_INBOX}
            lastScan={data.lastScan}
            offline={data.offline}
            onDropFiles={onDropFiles}
          />
        </main>
      ) : (
        <main className="workspace">
          <StatBar stats={stats} scanning={data.scanning} progress={data.progress ?? 0} />
          {data.offline && (
            <p className="degraded-note">离线模式：仅显示本地结果，尚未写回药房系统。</p>
          )}
          <div className="workspace-columns">
            <section className="findings-column" data-testid="findings-column">
              <FindingList
                findings={findings}
                selectedId={selected?.id}
                filterCode={filterCode}
                sortByLine={sortByLine}
                onSelect={(finding) => {
                  setSelectedId(finding.id);
                  setDrawerOpen(true);
                }}
                onFilterChange={setFilterCode}
                onSortChange={setSortByLine}
              />
            </section>
            <section
              className={`detail-column${isNarrow ? ' is-drawer' : ''}${drawerOpen ? ' is-open' : ''}`}
              data-testid="detail-column"
              data-collapsed={isNarrow && !drawerOpen}
            >
              {isNarrow && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost detail-toggle"
                  data-action="toggle-detail"
                  aria-expanded={drawerOpen}
                  onClick={() => setDrawerOpen((open) => !open)}
                >
                  {drawerOpen ? '收起原文' : '查看原文'}
                </button>
              )}
              <FindingDetail
                finding={selected}
                onAdopt={handleAdopt}
                onIgnore={handleIgnore}
                disabled={Boolean(data.loading)}
              />
            </section>
          </div>
          <footer className="status-bar" data-testid="status-bar">
            <span className="status-line" data-testid="status-line">
              确定性 {deterministicDecided} 条已判定 · 语义 {semanticPending} 条待判定
            </span>
            <BundleSummary
              bundle={bundle}
              onRequestPublish={() => setConfirmKind('publish')}
              receipt={data.publishReceipt}
            />
          </footer>
          {data.reconcile && <ReconcileTable data={data.reconcile} />}
        </main>
      )}

      <ConfirmDialog
        open={dialogConfig !== null}
        title={dialogConfig?.title ?? ''}
        description={dialogConfig?.description ?? ''}
        impact={dialogConfig?.impact ?? ''}
        confirmLabel={dialogConfig?.confirmLabel}
        tone={dialogConfig?.tone ?? 'danger'}
        onConfirm={dialogConfig?.onConfirm ?? (() => undefined)}
        onCancel={closeDialog}
      />
      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
