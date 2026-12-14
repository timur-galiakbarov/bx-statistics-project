import { CartesianGrid, Legend, Line, LineChart, XAxis, YAxis } from 'recharts';
import { formatDate } from '../../utils/date';
import type { ReportChartSpec } from '../../utils/reportData';

// Фиксированная ширина и высота: ResponsiveContainer в печати зависит от замера контейнера,
// а здесь отчёт должен печататься одинаково и на экране, и в PDF.
const CHART_WIDTH = 640;
const CHART_HEIGHT = 180;

const OUTLIER_RATIO = 3;
const MAX_OUTLIERS = 2;

function formatNumber(value: number, digits = 0) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value);
}

function plural(value: number, one: string, few: string, many: string) {
  const mod10 = Math.abs(value) % 10;
  const mod100 = Math.abs(value) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

type Outlier = { date: string; current: number };

/**
 * Один вирусный пост растягивает шкалу, и остальные дни прижимаются к нулю.
 * Если выбиваются один-два дня (в 3+ раза выше медианы), убираем их с графика
 * и подписываем значением под ним — так же, как на экране аналитики.
 */
function splitOutliers(spec: ReportChartSpec): { points: typeof spec.data; outliers: Outlier[] } {
  if (spec.key === 'subscribers') return { points: spec.data, outliers: [] };
  const values = spec.data.map((point) => point.current).filter((value): value is number => typeof value === 'number' && value > 0);
  if (values.length < 5) return { points: spec.data, outliers: [] };
  const sorted = [...values].sort((left, right) => left - right);
  const medianValue = sorted[Math.floor(sorted.length / 2)];
  const outliers = spec.data.filter((point): point is Outlier => typeof point.current === 'number' && point.current > medianValue * OUTLIER_RATIO);
  if (!outliers.length || outliers.length > MAX_OUTLIERS) return { points: spec.data, outliers: [] };
  const outlierDates = new Set(outliers.map((point) => point.date));
  return {
    points: spec.data.map((point) => outlierDates.has(point.date) ? { ...point, current: null } : point),
    outliers
  };
}

/**
 * График отчёта без анимации и подсказок: в PDF нужны линии, подписи осей и легенда,
 * а не интерактивность. Выбросы не масштабируют шкалу — они подписаны под графиком.
 */
export function ReportChart({ spec }: { spec: ReportChartSpec }) {
  const hasPrevious = spec.data.some((point) => typeof point.previous === 'number');
  const { points, outliers } = splitOutliers(spec);
  const formatValue = (value: number) => spec.percent ? `${formatNumber(value, 1)}%` : formatNumber(value);

  return (
    <figure className={`report-chart${spec.percent ? ' report-chart-percent' : ''}`}>
      <figcaption className="report-chart-heading">
        <span className="report-chart-title">{spec.title}</span>
        <span className="report-chart-metric">{spec.metric}</span>
      </figcaption>
      <div className="report-chart-body">
        <LineChart data={points} height={CHART_HEIGHT} margin={{ top: 6, right: 12, bottom: 4, left: 0 }} width={CHART_WIDTH}>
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
            dot={spec.connectNulls === false ? { r: 2.2 } : false}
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
              dot={spec.connectNulls === false ? { r: 1.8 } : false}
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
      {outliers.length > 0 && (
        <p className="report-chart-note report-chart-outliers">
          Выше шкалы: {outliers.map((point) => `${formatDate(point.date)} — ${formatValue(point.current)}`).join('; ')} — значение выбивается из периода и не показано на графике.
        </p>
      )}
      {spec.note && <p className="report-chart-note">{spec.note}</p>}
    </figure>
  );
}
