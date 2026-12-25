import type { Finding } from '../../shared/types';
import { findingBadgeClass } from './FindingList';

export interface FindingDetailProps {
  finding: Finding | null;
  onAdopt?: (id: string) => void;
  onIgnore?: (id: string) => void;
  disabled?: boolean;
}

interface RawLine {
  no: number;
  text: string;
}

function ruleLines(finding: Finding): RawLine[] {
  const quote = finding.source_ref.quote ?? `rule_id: ${finding.rule_id}`;
  return quote.split('\n').map((text, index) => ({ no: finding.source_ref.line + index, text }));
}

function catalogLines(finding: Finding): RawLine[] {
  if (finding.evidence && finding.evidence.length > 0) {
    return finding.evidence.map((item) => ({ no: item.line, text: `${item.file} | ${item.quote}` }));
  }
  if (finding.before_after && finding.before_after.length > 0) {
    return finding.before_after.map((item, index) => ({
      no: finding.source_ref.line + index,
      text: `${item.field}: ${JSON.stringify(item.before)} → ${JSON.stringify(item.after)}`,
    }));
  }
  return [{ no: finding.source_ref.line, text: '（目录字段原文未提供）' }];
}

function RawPane({ title, pane, lines }: { title: string; pane: 'rule' | 'catalog'; lines: RawLine[] }) {
  return (
    <div className="raw-pane">
      <div className="raw-pane-title">{title}</div>
      <pre className="raw-pre scroll-area" data-pane={pane}>
        {lines.map((line) => (
          <span className="raw-line" key={`${pane}-${line.no}`}>
            <span className="line-no num">L{line.no}</span>
            <span className="line-text">{line.text}</span>
          </span>
        ))}
      </pre>
    </div>
  );
}

export function FindingDetail({ finding, onAdopt, onIgnore, disabled = false }: FindingDetailProps) {
  if (!finding) {
    return (
      <section className="finding-detail" data-testid="finding-detail">
        <p className="detail-placeholder">从左侧选择一条结论查看两栏原文对照。</p>
      </section>
    );
  }

  const undecided = !finding.decision && (finding.source === 'model' || finding.code === 'C9');
  const reason = finding.advice ?? finding.detail;
  const adopted = finding.decision === 'adopted';

  return (
    <section className="finding-detail" data-testid="finding-detail" data-finding-id={finding.id}>
      <header className="detail-header">
        <span className="detail-rule-id num">{finding.rule_id}</span>
        <span className={findingBadgeClass(finding.code)}>{finding.code}</span>
        <span className="detail-title">{finding.title}</span>
      </header>
      <div className="raw-compare">
        <RawPane title={`规则源文件原文 · ${finding.source_ref.file}`} pane="rule" lines={ruleLines(finding)} />
        <RawPane title="药品目录字段原文" pane="catalog" lines={catalogLines(finding)} />
      </div>
      <p className="detail-reason" data-testid="detail-reason">
        {undecided ? '语义互斥未判定' : reason}
      </p>
      <div className="detail-actions">
        <button
          type="button"
          className="btn btn-primary"
          data-action="adopt"
          disabled={disabled || adopted}
          onClick={() => onAdopt?.(finding.id)}
        >
          采纳
        </button>
        <button
          type="button"
          className="btn"
          data-action="ignore"
          disabled={disabled}
          onClick={() => onIgnore?.(finding.id)}
        >
          忽略
        </button>
      </div>
    </section>
  );
}

export default FindingDetail;
