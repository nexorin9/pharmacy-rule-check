export interface EmptyStateProps {
  /** rules-inbox 的绝对路径 */
  inboxPath: string;
  lastScan?: string;
  offline?: boolean;
  onDropFiles?: (files: FileList | null) => void;
  onBrowse?: () => void;
  canBrowse?: boolean;
}

export function EmptyState({
  inboxPath,
  lastScan = '从未',
  offline = false,
  onDropFiles,
  onBrowse,
  canBrowse = true,
}: EmptyStateProps) {
  return (
    <section className="empty-state" data-testid="empty-state" data-inbox-path={inboxPath} data-last-scan={lastScan}>
      <h2 className="empty-title">还没有可核查的规则文件</h2>
      <p className="empty-copy">把本月的规则文件拖到这里，或放进 <code className="num">rules-inbox/</code></p>
      <div
        className="drop-zone"
        data-testid="drop-zone"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          onDropFiles?.(event.dataTransfer.files);
        }}
      >
        <svg className="drop-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v3h16v-3" />
        </svg>
        <span>拖放规则文件到此处（.yaml / .yml）</span>
      </div>
      <p className="empty-path-label">投递目录（绝对路径）</p>
      <p className="empty-path num" data-testid="inbox-path">{inboxPath}</p>
      <p className="empty-last-scan num" data-testid="last-scan">上次扫描：{lastScan}</p>
      {offline && (
        <p className="degraded-note" data-testid="offline-note">
          离线模式：扫描只在本地执行，结果不会写回药房系统。
        </p>
      )}
      <button type="button" className="btn" data-action="browse" disabled={!canBrowse} onClick={onBrowse}>
        选择本地文件
      </button>
    </section>
  );
}

export default EmptyState;
