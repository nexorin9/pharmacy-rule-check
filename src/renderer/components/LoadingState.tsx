export interface LoadingView {
  progress: number;
  ruleCount: number;
  catalogCount: number;
  phase?: string;
}

export interface LoadingStateProps {
  loading: LoadingView;
  onTerminate?: () => void;
  terminatable?: boolean;
}

export function LoadingState({ loading, onTerminate, terminatable = true }: LoadingStateProps) {
  const clamped = Math.min(100, Math.max(0, loading.progress));
  return (
    <section className="loading-state" data-testid="loading-state">
      <div className="loading-head">
        <h2 className="loading-title">扫描中</h2>
        <span className="loading-count num" data-testid="loading-count">
          扫描中 · 规则 {loading.ruleCount} 条 / 目录 {loading.catalogCount} 项
        </span>
      </div>
      <div
        className="loading-track"
        role="progressbar"
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={100}
        data-progress={Math.round(clamped)}
      >
        <div className="loading-fill" style={{ width: `${clamped}%` }} />
      </div>
      {loading.phase && <p className="loading-phase">{loading.phase}</p>}
      <div className="loading-skeleton" aria-hidden="true">
        <span className="skeleton skeleton-line" />
        <span className="skeleton skeleton-line" />
        <span className="skeleton skeleton-line" />
      </div>
      <button
        type="button"
        className="btn"
        data-action="terminate"
        disabled={!terminatable}
        onClick={onTerminate}
      >
        终止扫描
      </button>
    </section>
  );
}

export default LoadingState;
