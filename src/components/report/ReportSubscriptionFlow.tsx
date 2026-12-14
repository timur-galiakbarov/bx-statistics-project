import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, XAxis, YAxis } from 'recharts';
import { formatDate } from '../../utils/date';
import { summarizeSubscriptionFlow, type FlowDay } from '../../utils/subscriptionFlow';

/** Печатная версия: значения и даты доступны без наведения на столбики. */
export function ReportSubscriptionFlow({ days, periodLabel }: { days: FlowDay[]; periodLabel: string }) {
  const flow = summarizeSubscriptionFlow(days);
  if (!flow.hasData) return null;
  const data = flow.bars.map((bar) => ({ date: bar.date, subscribed: bar.subscribed, unsubscribed: -bar.unsubscribed }));
  const number = (value: number) => new Intl.NumberFormat('ru-RU').format(value);

  return (
    <section className="report-section report-flow">
      <h2>Подписки и отписки по дням</h2>
      <p className="report-section-note">Официальная статистика VK · {periodLabel}</p>
      <div className="report-flow-totals">
        <span>Пришло <strong>{number(flow.subscribed)}</strong></span>
        <span>Ушло <strong>{number(flow.unsubscribed)}</strong></span>
        <span>Чистый прирост <strong>{flow.net > 0 ? '+' : ''}{number(flow.net)}</strong></span>
      </div>
      <div className="report-chart-body" role="img" aria-label={`Пришло ${flow.subscribed}, ушло ${flow.unsubscribed}, чистый прирост ${flow.net}`}>
        <BarChart width={640} height={180} data={data} stackOffset="sign" margin={{ top: 6, right: 12, bottom: 4, left: 0 }}>
          <CartesianGrid stroke="#e5eaf0" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="date" minTickGap={32} tick={{ fill: '#687684', fontSize: 10 }} tickFormatter={(value) => formatDate(String(value)).slice(0, 5)} />
          <YAxis width={56} allowDecimals={false} tick={{ fill: '#687684', fontSize: 10 }} tickFormatter={(value) => number(Math.abs(Number(value)))} />
          <ReferenceLine y={0} stroke="#8a978f" />
          <Legend height={22} verticalAlign="top" wrapperStyle={{ fontSize: 11 }} />
          <Bar dataKey="subscribed" name="Подписки" fill="#4caf50" stackId="flow" isAnimationActive={false} />
          <Bar dataKey="unsubscribed" name="Отписки" fill="#df8888" stackId="flow" isAnimationActive={false} />
        </BarChart>
      </div>
      <p className="report-chart-note">Шкала — человек в день. Вверх — подписки, вниз — отписки. Дни без событий показаны нулями.</p>
    </section>
  );
}
