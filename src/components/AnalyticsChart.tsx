import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { useState } from 'react';
import { formatDate } from '../utils/date';

type ChartKind = 'reach' | 'activity' | 'views' | 'comments' | 'engagement' | 'subscribers' | 'viewsCurve';

type ChartPoint = {
  date: string;
  current: number | null;
  previous?: number | null;
};

type Props = {
  kind: ChartKind;
  title: string;
  data: ChartPoint[];
  currentPeriodLabel: string;
  previousPeriodLabel?: string;
  connectNulls?: boolean;
  /** Подпись точки по оси X; по умолчанию значение — дата. */
  formatX?: (value: string) => string;
};

const chartTooltipStyle = {
  border: '1px solid #dce3ea',
  borderRadius: 3,
  boxShadow: '0 8px 24px rgba(23, 55, 47, 0.12)'
};

function formatNumber(value: number) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value);
}

function formatPercent(value: number) {
  const absoluteValue = Math.abs(value);
  const maximumFractionDigits = absoluteValue > 0 && absoluteValue < 0.01 ? 4 : absoluteValue > 0 && absoluteValue < 0.1 ? 3 : 1;
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits }).format(value)}%`;
}

function formatTooltipValue(kind: ChartKind, value: unknown) {
  if (value === null || value === undefined) return 'Нет публикаций';
  const numericValue = Number(value);
  return kind === 'engagement' ? formatPercent(numericValue) : formatNumber(numericValue);
}

const OUTLIER_RATIO = 3;
const MAX_OUTLIERS = 2;

type Outlier = {
  date: string;
  value: number;
  series: 'current' | 'previous';
};

function timesWord(count: number) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'раза';
  return 'раз';
}

function roundUpToNice(value: number) {
  if (!Number.isFinite(value) || value <= 0) return value;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const fraction = value / magnitude;
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((candidate) => candidate >= fraction) ?? 10;
  return step * magnitude;
}

// Один вирусный пост растягивает шкалу, и остальные дни прижимаются к нулю. Если выбиваются
// один-два дня (в 3+ раза выше медианы), обрезаем шкалу по обычным дням и подписываем выбросы.
// Проверяем обе линии: пик прошлого периода тоже не должен растягивать шкалу.
function findOutliers(data: ChartPoint[]) {
  const entries: Outlier[] = data.flatMap((point) => [
    ...(typeof point.current === 'number' && point.current > 0 ? [{ date: point.date, value: point.current, series: 'current' as const }] : []),
    ...(typeof point.previous === 'number' && point.previous > 0 ? [{ date: point.date, value: point.previous, series: 'previous' as const }] : [])
  ]);
  if (entries.length < 5) return null;
  const sorted = entries.map((entry) => entry.value).sort((left, right) => left - right);
  const median = sorted[Math.floor(sorted.length / 2)];
  const outliers = entries
    .filter((entry) => entry.value > median * OUTLIER_RATIO)
    .sort((left, right) => left.date.localeCompare(right.date) || left.series.localeCompare(right.series));
  if (!outliers.length || outliers.length > MAX_OUTLIERS) return null;
  const outlierKeys = new Set(outliers.map((entry) => `${entry.series}:${entry.date}`));
  const regularMax = Math.max(...entries
    .filter((entry) => !outlierKeys.has(`${entry.series}:${entry.date}`))
    .map((entry) => entry.value));
  return { outliers, median, cap: roundUpToNice(regularMax * 1.2) };
}

export default function AnalyticsChart({ kind, title, data, currentPeriodLabel, previousPeriodLabel, connectNulls = true, formatX = (value) => formatDate(value) }: Props) {
  const [showFullScale, setShowFullScale] = useState(false);
  const outlierInfo = kind === 'subscribers' || kind === 'viewsCurve' ? null : findOutliers(data);
  const isCapped = Boolean(outlierInfo) && !showFullScale;
  const valueLabel = kind === 'viewsCurve' ? 'Медиана просмотров поста' : kind === 'subscribers' ? 'Подписчики, человек' : kind === 'reach' ? 'Охват, человек' : kind === 'activity' ? 'Реакции' : kind === 'views' ? 'Средние просмотры поста' : kind === 'comments' ? 'Комментарии на пост' : 'ER';

  return (
    <div className="chart-panel">
      <div className="chart-heading">
        <h3>{title}</h3>
        <span>{valueLabel}</span>
      </div>
      <div className="chart-box">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 18, bottom: 8, left: 0 }}>
            <CartesianGrid stroke="#e5eaf0" strokeDasharray="3 3" />
            <XAxis dataKey="date" tick={{ fill: '#687684', fontSize: 12 }} tickFormatter={(value) => formatX(String(value))} />
            <YAxis allowDataOverflow={isCapped} domain={kind === 'subscribers' ? ['auto', 'auto'] : isCapped ? [0, outlierInfo!.cap] : undefined} tick={{ fill: '#687684', fontSize: 12 }} tickFormatter={(value) => kind === 'engagement' ? formatPercent(Number(value)) : formatNumber(Number(value))} width="auto" />
            <Tooltip
              contentStyle={chartTooltipStyle}
              labelFormatter={(label) => formatX(String(label))}
              formatter={(value, name) => [formatTooltipValue(kind, value), String(name)]}
            />
            <Legend verticalAlign="top" height={30} />
            <Line
              connectNulls={connectNulls}
              dataKey="current"
              dot={{ r: 3 }}
              name={currentPeriodLabel}
              stroke="#2f9f7b"
              strokeWidth={2}
              type="monotone"
            />
            {previousPeriodLabel && (
              <Line
                connectNulls={connectNulls}
                dataKey="previous"
                dot={false}
                name={previousPeriodLabel}
                stroke="#597da3"
                strokeDasharray="5 5"
                strokeWidth={2}
                type="monotone"
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {outlierInfo && <p className="chart-outlier-note">
        {isCapped ? 'Шкала обрезана, чтобы были видны обычные дни. Выбивается: ' : 'Выбивается: '}
        {outlierInfo.outliers.map((outlier) => {
          const times = Math.round(outlier.value / outlierInfo.median);
          const line = outlier.series === 'previous' ? 'пунктир, ' : '';
          return `${formatDate(outlier.date)} — ${formatTooltipValue(kind, outlier.value)} (${line}в ${formatNumber(times)} ${timesWord(times)} выше обычного)`;
        }).join('; ')}.
        <button type="button" onClick={() => setShowFullScale((value) => !value)}>{isCapped ? 'Показать целиком' : 'Обрезать выбросы'}</button>
      </p>}
    </div>
  );
}
