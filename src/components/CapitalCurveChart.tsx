import { useState } from 'react';
import type { ReviewCurvePoint, ReviewPlayerSummary } from '../../engine/review';
import { getPlayerTheme } from '../playback';

type CurveMetric = 'trueAssets' | 'cash';

interface CapitalCurveChartProps {
  curves: readonly ReviewCurvePoint[];
  players: readonly ReviewPlayerSummary[];
  playerIndexById: ReadonlyMap<string, number>;
  onSeek: (index: number) => void;
}

export function CapitalCurveChart({
  curves,
  players,
  playerIndexById,
  onSeek,
}: CapitalCurveChartProps) {
  const [metric, setMetric] = useState<CurveMetric>('trueAssets');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (curves.length === 0) {
    return null;
  }

  const width = 680;
  const height = 240;
  const padLeft = 56;
  const padRight = 20;
  const padTop = 18;
  const padBottom = 32;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  let maxVal = 10000;
  let minVal = 0;
  for (const point of curves) {
    for (const p of players) {
      const val = point.values[p.id]?.[metric] ?? 0;
      if (val > maxVal) maxVal = val;
      if (val < minVal) minVal = val;
    }
  }
  const yMax = Math.ceil(maxVal / 2000) * 2000 || 12000;
  const yMin = Math.floor(minVal / 1000) * 1000;
  const ySpan = Math.max(1000, yMax - yMin);

  const xOf = (idx: number) =>
    curves.length <= 1 ? padLeft : padLeft + (idx / (curves.length - 1)) * plotW;
  const yOf = (val: number) => padTop + (1 - (val - yMin) / ySpan) * plotH;

  const yTicks = 4;
  const tickValues = Array.from({ length: yTicks + 1 }, (_, i) =>
    Math.round(yMin + (ySpan * i) / yTicks),
  );

  const activeIdx = hoveredIdx ?? curves.length - 1;
  const activePoint = curves[activeIdx];

  return (
    <div className="curve-card">
      <div className="curve-header">
        <div>
          <h4>资金与真实资产变化曲线</h4>
          <span className="muted">每件商品结束时的状态，点击节点可跳回对应时刻</span>
        </div>
        <div className="curve-toggle" role="group" aria-label="切换曲线指标">
          <button
            type="button"
            className={`speed-btn ${metric === 'trueAssets' ? 'active' : ''}`}
            onClick={() => setMetric('trueAssets')}
          >
            真实资产
          </button>
          <button
            type="button"
            className={`speed-btn ${metric === 'cash' ? 'active' : ''}`}
            onClick={() => setMetric('cash')}
          >
            剩余现金
          </button>
        </div>
      </div>

      <div className="curve-legend">
        {players.map((p) => {
          const theme = getPlayerTheme(playerIndexById.get(p.id) ?? 0);
          const val = activePoint?.values[p.id]?.[metric] ?? 0;
          return (
            <span key={p.id} className="legend-item">
              <span className="tag-dot" style={{ backgroundColor: theme.accent }} />
              <span>{p.name}</span>
              <strong className="num">{val}</strong>
            </span>
          );
        })}
        {activePoint && (
          <span className="legend-point muted">当前查看：{activePoint.label}</span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="curve-svg"
        role="img"
        aria-label="AI 资金与真实资产变化折线图"
      >
        {/* 横向网格线 */}
        {tickValues.map((val) => {
          const y = yOf(val);
          return (
            <g key={val}>
              <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#e2e8f0" strokeWidth="1" />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="#64748b"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* 悬停/选中参考线 */}
        {activePoint && (
          <line
            x1={xOf(activeIdx)}
            y1={padTop}
            x2={xOf(activeIdx)}
            y2={height - padBottom}
            stroke="#cbd5e1"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
        )}

        {/* X 轴标签 */}
        {curves.map((point, idx) => (
          <text
            key={point.lotIndex}
            x={xOf(idx)}
            y={height - 10}
            textAnchor="middle"
            fontSize="11"
            fill={idx === activeIdx ? '#0f172a' : '#64748b'}
            fontWeight={idx === activeIdx ? '700' : '400'}
          >
            {point.lotIndex === 0 ? '开赛' : `#${point.lotIndex}`}
          </text>
        ))}

        {/* 4 条折线 */}
        {players.map((p) => {
          const theme = getPlayerTheme(playerIndexById.get(p.id) ?? 0);
          const pts = curves
            .map((pt, idx) => `${xOf(idx)},${yOf(pt.values[p.id]?.[metric] ?? 0)}`)
            .join(' ');
          return (
            <g key={p.id}>
              <polyline
                fill="none"
                stroke={theme.accent}
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={pts}
              />
              {curves.map((pt, idx) => {
                const val = pt.values[p.id]?.[metric] ?? 0;
                return (
                  <circle
                    key={`${p.id}-${pt.lotIndex}`}
                    cx={xOf(idx)}
                    cy={yOf(val)}
                    r={idx === activeIdx ? 4.5 : 3}
                    fill="#ffffff"
                    stroke={theme.accent}
                    strokeWidth="2"
                  />
                );
              })}
            </g>
          );
        })}

        {/* 交互热区 */}
        {curves.map((pt, idx) => {
          const sliceW = plotW / Math.max(1, curves.length - 1);
          const x = xOf(idx) - sliceW / 2;
          return (
            <rect
              key={`hit-${pt.lotIndex}`}
              x={Math.max(padLeft - 10, x)}
              y={padTop}
              width={sliceW}
              height={plotH}
              fill="transparent"
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => onSeek(pt.eventIndex)}
            />
          );
        })}
      </svg>
    </div>
  );
}
