interface DataPoint {
  label: string;
  value: number;
  sublabel?: string;
}

interface ProgressChartProps {
  points: DataPoint[];
  unit: string;
}

export function ProgressChart({ points, unit }: ProgressChartProps) {
  if (points.length === 0) {
    return (
      <div className="flex h-36 items-center justify-center rounded-2xl border border-dashed border-border text-xs text-muted">
        Log at least 1 completed session on this machine to see your trend.
      </div>
    );
  }

  const width = 320;
  const height = 140;
  const padX = 28;
  const padY = 20;

  const values = points.map((p) => p.value);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = maxVal - minVal || 10;
  const low = Math.max(0, minVal - range * 0.2);
  const high = maxVal + range * 0.2;

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? width / 2
        : padX + (idx / (points.length - 1)) * (width - padX * 2);
    const y =
      height - padY - ((p.value - low) / (high - low || 1)) * (height - padY * 2);
    return { x, y, ...p };
  });

  const polyline = coords.map((c) => `${c.x},${c.y}`).join(' ');
  const areaPath =
    coords.length > 1
      ? `M ${coords[0].x},${height - padY} L ${coords
          .map((c) => `${c.x},${c.y}`)
          .join(' L ')} L ${coords[coords.length - 1].x},${height - padY} Z`
      : '';

  return (
    <div className="rounded-2xl border border-border bg-surface-2/50 p-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-36 w-full overflow-visible"
        role="img"
        aria-label="Strength progress chart"
      >
        <defs>
          <linearGradient id="fbChartFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--fb-accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--fb-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines */}
        {[0, 0.5, 1].map((t) => {
          const y = padY + t * (height - padY * 2);
          return (
            <line
              key={t}
              x1={padX}
              y1={y}
              x2={width - padX}
              y2={y}
              stroke="var(--fb-border)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#fbChartFill)" />}

        {coords.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--fb-accent)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polyline}
          />
        )}

        {coords.map((c, idx) => (
          <g key={`${c.label}-${idx}`}>
            <circle
              cx={c.x}
              cy={c.y}
              r="4"
              fill="var(--fb-surface)"
              stroke="var(--fb-accent)"
              strokeWidth="2.5"
            />
            {(idx === 0 || idx === coords.length - 1) && (
              <text
                x={c.x}
                y={c.y - 9}
                textAnchor="middle"
                fontSize="10"
                fontWeight="700"
                fill="var(--fb-fg)"
              >
                {c.value}
                {unit}
              </text>
            )}
          </g>
        ))}
      </svg>

      <div className="mt-1 flex items-center justify-between px-1 text-[11px] text-muted">
        <span>{points[0].label}</span>
        {points.length > 1 && <span>{points[points.length - 1].label}</span>}
      </div>
    </div>
  );
}
