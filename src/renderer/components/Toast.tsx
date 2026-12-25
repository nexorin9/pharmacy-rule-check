import { useEffect } from 'react';

export type ToastLevel = 'success' | 'warning' | 'danger';

export interface ToastView {
  level: ToastLevel;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastProps {
  toast: ToastView | null;
  onDismiss?: () => void;
  durationMs?: number;
}

export function Toast({ toast, onDismiss, durationMs = 4000 }: ToastProps) {
  useEffect(() => {
    // 危险提示不自动消失，必须显式确认。
    if (!toast || toast.level === 'danger') return;
    const timer = window.setTimeout(() => onDismiss?.(), durationMs);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss, durationMs]);

  if (!toast) return null;

  return (
    <div
      className={`toast toast-${toast.level}`}
      data-testid="toast"
      data-level={toast.level}
      role={toast.level === 'danger' ? 'alertdialog' : 'status'}
    >
      <svg className="toast-icon" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" />
        <path d="M8 4.5v4.5m0 2.5v.5" />
      </svg>
      <span className="toast-message">{toast.message}</span>
      {toast.actionLabel && (
        <button type="button" className="btn btn-sm btn-ghost" data-action="toast-action" onClick={toast.onAction}>
          {toast.actionLabel}
        </button>
      )}
      <button type="button" className="btn btn-sm btn-ghost" data-action="dismiss-toast" onClick={onDismiss}>
        {toast.level === 'danger' ? '我知道了' : '关闭'}
      </button>
    </div>
  );
}

export default Toast;
