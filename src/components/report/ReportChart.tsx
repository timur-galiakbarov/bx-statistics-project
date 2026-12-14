import { CartesianGrid, Legend, Line, LineChart, XAxis, YAxis } from 'recharts';
import { formatDate } from '../../utils/date';
import type { ReportChartSpec } from '../../utils/reportData';

// Фиксированная ширина и высота: ResponsiveContainer в печати зависит от замера контейнера,
// а здесь отчёт должен печататься одинаково и на экране, и в PDF.
const CHART_WIDTH = 640;
const CHART_HEIGHT = 220;

function formatNumber(value: number, digits = 0) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value);
}

/**
 * График отчёта без анимации и подсказок: в PDF нужны линии, подписи осей и легенда,
 * а не интерактивность. Выбросы не обрезаются — в отчёте важно видеть реальный масштаб.
 */
export function ReportChart({ spec }: { spec: ReportChartSpec }) {
  const hasPrevious = spec.data.some((point) => typeof point.previous === 'number');

  return (
    <figure className={`report-chart${spec.percent ? ' report-chart-percent' : ''}`}>
      <figcaption className="report-chart-heading">
        <span className="report-chart-title">{spec.title}</span>
        <span className="report-chart-metric">{spec.metric}</span>
      </figcaption>
      <div className="report-chart-body">
        <LineChart data={spec.data} height={CHART_HEIGHT} margin={{ top: 6, right: 12, bottom: 4, left: 0 }} width={CHART_WIDTH}>
          <CartesianGrid stroke="#e5eaf0" strokeDasharray="3 3" />
          <XAxis
            dataKey="date"
            minTickGap={24}
            tick={{ fill: '#687684', fontSize: 10 }}
            tickFormatter={(value) => formatDate(String(value)).slice(0, 5)}
          />
          <YAxis
            tick={{ fill: '#687684', fontSize: 10 }}
            tickFormatter={(value) => spec.percent ? `${formatNumber(Number(value), 1)}%` : formatNumber(Number(value))}
            width={56}
          />
          <Legend height={22} verticalAlign="top" wrapperStyle={{ fontSize: 11 }} />
          <Line
            connectNulls={spec.connectNulls ?? true}
            dataKey="current"
            dot={spec.connectNulls === false ? { r: 1.6 } : false}
            isAnimationActive={false}
            name={spec.currentLabel}
            stroke="#2f9f7b"
            strokeWidth={2}
            type="monotone"
          />
          {hasPrevious && (
            <Line
              connectNulls={spec.connectNulls ?? true}
              dataKey="previous"
              dot={spec.connectNulls === false ? { r: 1.4 } : false}
              isAnimationActive={false}
              name={spec.previousLabel ?? 'Предыдущий период'}
              stroke="#597da3"
              strokeDasharray="5 5"
              strokeWidth={2}
              type="monotone"
            />
          )}
        </LineChart>
      </div>
      {spec.note && <p className="report-chart-note">{spec.note}</p>}
    </figure>
  );
}
