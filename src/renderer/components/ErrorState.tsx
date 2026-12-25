export type ErrorKind = 'catalog' | 'model' | 'receipt' | 'credentials' | 'generic';

export interface ErrorView {
  kind: ErrorKind;
  code?: string;
  message?: string;
  advice?: string;
}

export interface ErrorStateProps {
  error: ErrorView;
  onRetry?: () => void;
  retrying?: boolean;
}

interface Preset {
  title: string;
  message: string;
  advice: string;
}

const PRESETS: Record<ErrorKind, Preset> = {
  catalog: {
    title: '目录接口不可用',
    message: '无法读取院内药品目录，本次目录相关结论不会产出。',
    advice: '请信息科确认 /api/v1 路径与版本，稍后点击「重试」；运行状态会保持 degraded。',
  },
  model: {
    title: '模型不可达',
    message: '语义互斥归因没有拿到结构化结果，本批结论整批未判定。',
    advice: '检查院内模型服务连通性，或提高 MODEL_TIMEOUT_MS 后点击「重试」。',
  },
  receipt: {
    title: '回执 rejected',
    message: '药房系统拒绝了本次下发，本地版本号保持不变。',
    advice: '按 rejected 原因修订规则集，保留原幂等键后重新下发。',
  },
  credentials: {
    title: '凭据缺失',
    message: '缺少访问药房接口或模型服务所需的凭据配置。',
    advice: '核对 PHARMACY_BASE_URL / PHARMACY_API_TOKEN / MODEL_* 环境变量后点击「重试」。',
  },
  generic: {
    title: '运行失败',
    message: '本次扫描未能完成。',
    advice: '查看运行日志定位原因，修正后点击「重试」。',
  },
};

export function ErrorState({ error, onRetry, retrying = false }: ErrorStateProps) {
  const preset = PRESETS[error.kind] ?? PRESETS.generic;
  return (
    <section className="error-state" data-testid="error-state" data-kind={error.kind} role="alert">
      <svg className="error-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v7m0 3v.5" />
      </svg>
      <h2 className="error-title">{preset.title}</h2>
      <p className="error-message">{error.message ?? preset.message}</p>
      <p className="error-advice" data-testid="error-advice">{error.advice ?? preset.advice}</p>
      {error.code && <p className="error-code num" data-testid="error-code">{error.code}</p>}
      <button type="button" className="btn btn-primary" data-action="retry" disabled={retrying} onClick={onRetry}>
        {retrying ? '重试中…' : '重试'}
      </button>
    </section>
  );
}

export default ErrorState;
