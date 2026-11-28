import { Row, num, str } from '../client';

export default function GrowthHealthPlot({
  industries,
  selectedId,
  onSelect,
}: {
  industries: Row[];
  selectedId?: string;
  onSelect?: (id: string) => void;
}) {
  const points = industries.filter(i => i.revenue_growth_realized_pct != null && i.operating_margin_pct != null);
  // Plot observed values only; a missing financial measure is never substituted with zero or a neutral value.
  const x = (value: unknown) => 52 + Math.max(0, Math.min(1, (num(value) + 20) / 60)) * 524;
  const y = (value: unknown) => 206 - Math.max(0, Math.min(1, (num(value) + 20) / 60)) * 188;

  return (
    <div className="plot-wrap">
      <svg viewBox="0 0 596 244" role="img" aria-label="Industry growth and financial health plot">
        <rect x="52" y="18" width="524" height="188" rx="4" fill="#0d0d0d" stroke="#2e2e38" />
        <path d={`M52 ${y(10)}H576 M52 ${y(25)}H576 M${x(10)} 18V206 M${x(25)} 18V206`} stroke="#1d1d24" strokeWidth="1" />
        <path d={`M52 ${y(0)}H576 M${x(0)} 18V206`} stroke="#2e2e38" strokeDasharray="4 4" />
        <text x="62" y="34" className="plot-label">
          MATURE CASH POOLS
        </text>
        <text x="382" y="34" className="plot-label" style={{ fill: '#0096e0' }}>
          HIGH-HEALTH + GROWING
        </text>
        <text x="62" y="196" className="plot-label">
          CONTRACTING / THIN
        </text>
        <text x="378" y="196" className="plot-label" style={{ fill: '#ffb085' }}>
          GROWTH WITHOUT MARGIN
        </text>
        <text x="45" y={y(25) + 3} textAnchor="end" className="plot-label">
          25%
        </text>
        <text x="45" y={y(0) + 3} textAnchor="end" className="plot-label">
          0%
        </text>
        <text x={x(0)} y="220" textAnchor="middle" className="plot-label">
          0%
        </text>
        <text x={x(20)} y="220" textAnchor="middle" className="plot-label">
          +20%
        </text>
        {points.map((i, n) => {
          const id = str(i.id, String(n));
          const isSelected = selectedId === id;
          const radius = i.local_establishments != null ? Math.max(5, Math.min(11, Math.sqrt(num(i.local_establishments)) * 0.35)) : 6;
          return (
            <circle
              key={id}
              cx={x(i.revenue_growth_realized_pct)}
              cy={y(i.operating_margin_pct)}
              r={isSelected ? radius + 2 : radius}
              fill={isSelected ? '#e2008c' : '#0096e0'}
              fillOpacity={isSelected ? 0.95 : 0.8}
              stroke={isSelected ? '#f9fafb' : '#0d0d0d'}
              strokeWidth="1.5"
              style={{ cursor: onSelect ? 'pointer' : 'default' }}
              onClick={() => onSelect?.(id)}
            >
              <title>
                {str(i.name)}: {str(i.revenue_growth_realized_pct)}% realized growth, {str(i.operating_margin_pct)}% operating margin
              </title>
            </circle>
          );
        })}
        <text x="314" y="238" textAnchor="middle" className="axis-label">
          REALIZED REVENUE GROWTH (%) →
        </text>
        <text x="13" y="112" transform="rotate(-90 13 112)" textAnchor="middle" className="axis-label">
          OPERATING MARGIN (%) →
        </text>
      </svg>
      {!points.length && (
        <p className="plot-empty">
          Only observed realized-growth and operating-margin pairs are plotted. Run <strong>Scan industries</strong> to populate sector actuals.
        </p>
      )}
    </div>
  );
}
