import type { RuleBundle } from '../../shared/types';

export interface BundleSummaryProps {
  bundle: RuleBundle | null;
  onRequestPublish?: () => void;
  publishing?: boolean;
  receipt?: string;
}

export function BundleSummary({ bundle, onRequestPublish, publishing = false, receipt }: BundleSummaryProps) {
  if (!bundle) {
    return (
      <section className="bundle-summary is-empty" data-testid="bundle-summary">
        <span className="bundle-empty-text">尚未生成规范化规则包</span>
      </section>
    );
  }

  const hash8 = bundle.bundle_sha256.slice(0, 8);
  const idem8 = bundle.idempotency_key.slice(0, 8);

  return (
    <section className="bundle-summary" data-testid="bundle-summary" data-hash8={hash8} data-idem8={idem8}>
      <div className="bundle-head">
        <h2 className="bundle-title">待下发包摘要</h2>
        <button
          type="button"
          className="btn"
          data-action="publish"
          disabled={publishing || bundle.rules.length === 0}
          onClick={onRequestPublish}
        >
          {publishing ? '下发中…' : '下发'}
        </button>
      </div>
      <dl className="bundle-fields">
        <div className="bundle-field">
          <dt>规则条数</dt>
          <dd className="num" data-field="rule-count">{bundle.rules.length}</dd>
        </div>
        <div className="bundle-field">
          <dt>包哈希</dt>
          <dd className="num" data-field="hash8" title={bundle.bundle_sha256}>{hash8}</dd>
        </div>
        <div className="bundle-field">
          <dt>版本号</dt>
          <dd className="num" data-field="version">{bundle.version}</dd>
        </div>
        <div className="bundle-field">
          <dt>幂等键</dt>
          <dd className="num" data-field="idem8" title={bundle.idempotency_key}>{idem8}</dd>
        </div>
      </dl>
      {receipt && <p className="bundle-receipt num" data-field="receipt">回执号 {receipt}</p>}
    </section>
  );
}

export default BundleSummary;
