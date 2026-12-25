/** 顶部四数字位：结论核查的次级视觉层，0 值走灰态。 */
export interface StatValues {
  ruleCount: number;
  conflictCount: number;
  orphanCount: number;
  neverCount: number;
}

export interface StatBarProps {
  stats: StatValues;
  scanning?: boolean;
  progress?: number;
}

type StatKey = 'rules' | 'conflict' | 'orphan' | 'never';

const ITEMS: ReadonlyArray<{ key: StatKey; label: string; field: keyof StatValues; tone: string }> = [
  { key: 'rules', label: '规则条数', field: 'ruleCount', tone: 'neutral' },
  { key: 'conflict', label: '归属冲突', field: 'conflictCount', tone: 'conflict' },
  { key: 'orphan', label: '目录未覆盖', field: 'orphanCount', tone: 'orphan' },
  { key: 'never', label: '从未生效', field: 'neverCount', tone: 'semantic' },
];

export function StatBar({ stats, scanning = false, progress = 0 }: StatBarProps) {
  const clamped = Math.min(100, Math.max(0, progress));
  return (
    <section className="stat-bar" data-testid="stat-bar" aria-label="核查概览">
      {ITEMS.map((item) => {
        const value = stats[item.field];
        return (
          <div
            key={item.key}
            className={`stat stat-${item.tone}${value === 0 ? ' is-zero' : ''}`}
            data-stat={item.key}
            data-value={value}
          >
            <span className="stat-label">{item.label}</span>
            <span className="stat-value num" data-value={value}>
              {value}
            </span>
          </div>
        );
      })}
      {scanning && (
        <div className="scan-progress" data-testid="scan-progress" role="progressbar" aria-valuenow={Math.round(clamped)} aria-valuemin={0} aria-valuemax={100}>
          <div className="scan-progress-track">
            <div className="scan-progress-fill" style={{ width: `${clamped}%` }} />
          </div>
          <span className="scan-progress-label">扫描中 · {Math.round(clamped)}%</span>
        </div>
      )}
    </section>
  );
}

export default StatBar;
