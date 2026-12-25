import type { Finding, FindingCode } from '../../shared/types';

export interface FindingListProps {
  findings: Finding[];
  selectedId?: string;
  onSelect?: (finding: Finding) => void;
  filterCode?: FindingCode | 'ALL';
  onFilterChange?: (code: FindingCode | 'ALL') => void;
  sortByLine?: boolean;
  onSortChange?: (enabled: boolean) => void;
}

/** 冲突类型 → 徽标样式类，颜色只走令牌。 */
export function findingBadgeClass(code: FindingCode): string {
  if (code === 'C1' || code === 'C2') return 'badge badge-conflict';
  if (code === 'C3' || code === 'C4') return 'badge badge-orphan';
  if (code === 'C9') return 'badge badge-semantic';
  return 'badge badge-effective';
}

export function FindingList({
  findings,
  selectedId,
  onSelect,
  filterCode = 'ALL',
  onFilterChange,
  sortByLine = false,
  onSortChange,
}: FindingListProps) {
  const codes = Array.from(new Set(findings.map((f) => f.code)));
  const filtered = filterCode === 'ALL' ? findings : findings.filter((f) => f.code === filterCode);
  const visible = sortByLine
    ? [...filtered].sort((a, b) => a.source_ref.line - b.source_ref.line)
    : filtered;

  return (
    <section className="finding-list" data-testid="finding-list" aria-label="结论列表">
      <div className="finding-tools">
        <label className="finding-filter-label" htmlFor="finding-code-filter">
          冲突类型
          <select
            id="finding-code-filter"
            className="finding-select"
            data-testid="code-filter"
            value={filterCode}
            onChange={(event) => onFilterChange?.(event.target.value as FindingCode | 'ALL')}
          >
            <option value="ALL">全部</option>
            {codes.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          data-testid="sort-line"
          aria-pressed={sortByLine}
          onClick={() => onSortChange?.(!sortByLine)}
        >
          按行号排序{sortByLine ? '（已排序）' : ''}
        </button>
      </div>
      {visible.length === 0 ? (
        <p className="finding-empty" data-testid="finding-list-empty">该筛选条件下没有结论，试试切换冲突类型。</p>
      ) : (
        <ul className="finding-rows" data-testid="finding-rows">
          {visible.map((finding) => {
            const selected = finding.id === selectedId;
            const { file, line } = finding.source_ref;
            return (
              <li
                key={finding.id}
                className={`finding-row${selected ? ' is-selected' : ''}`}
                data-finding-id={finding.id}
                data-code={finding.code}
                data-line={line}
              >
                <button
                  type="button"
                  className="finding-row-btn"
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => onSelect?.(finding)}
                >
                  <span className="finding-rule-id num">{finding.rule_id}</span>
                  <span className={findingBadgeClass(finding.code)}>{finding.code}</span>
                  <span className="finding-source num" title={file}>
                    {file}:{line}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default FindingList;
