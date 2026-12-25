import { useState } from 'react';

export interface ReconcileRow {
  rule_id: string;
  event_id: string;
  drug_code: string;
  action: string;
  matched: boolean;
  reason?: string;
  /** 当日流水原文，未命中时展开显示 */
  raw?: string;
}

export interface ReconcileData {
  total: number;
  hitCount: number;
  rows: ReconcileRow[];
}

export interface ReconcileTableProps {
  data: ReconcileData;
}

export function ReconcileTable({ data }: ReconcileTableProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  return (
    <section className="reconcile" data-testid="reconcile-table" aria-label="与当日流水对拍">
      <h2 className="section-title">与当日流水对拍</h2>
      <p className="reconcile-summary num" data-testid="reconcile-summary">
        命中 {data.hitCount} / {data.total} 条
      </p>
      <div className="scroll-area reconcile-scroll">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">规则标识</th>
              <th scope="col">流水号</th>
              <th scope="col">药品码</th>
              <th scope="col">动作</th>
              <th scope="col">结果</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => {
              const isOpen = expanded[row.event_id] === true;
              return (
                <FragmentRow
                  key={row.event_id}
                  row={row}
                  isOpen={isOpen}
                  onToggle={() => setExpanded((prev) => ({ ...prev, [row.event_id]: !isOpen }))}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FragmentRow({ row, isOpen, onToggle }: { row: ReconcileRow; isOpen: boolean; onToggle: () => void }) {
  return (
    <>
      <tr data-event-id={row.event_id} data-matched={row.matched}>
        <td className="num">{row.rule_id}</td>
        <td className="num">{row.event_id}</td>
        <td className="num">{row.drug_code}</td>
        <td>{row.action}</td>
        <td>
          {row.matched ? (
            <span className="badge badge-effective">命中</span>
          ) : (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              data-action="toggle-raw"
              aria-expanded={isOpen}
              onClick={onToggle}
            >
              {isOpen ? '收起原文' : '展开原文'}
            </button>
          )}
        </td>
      </tr>
      {isOpen && (
        <tr className="raw-row" data-raw-for={row.event_id}>
          <td colSpan={5}>
            <div className="raw-event-meta">未命中原因：{row.reason ?? '规则未覆盖该流水动作'}</div>
            <pre className="raw-event" data-testid="raw-event">{row.raw ?? '（当日流水原文未提供）'}</pre>
          </td>
        </tr>
      )}
    </>
  );
}

export default ReconcileTable;
