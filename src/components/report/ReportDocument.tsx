import { BarChart3, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { formatDate } from '../../utils/date';
import type { ReportDocument } from '../../utils/reportData';
import { AnalyticsKpi } from '../AnalyticsKpi';
import { FormatRankingPanel } from '../FormatRankingPanel';
import { PostingTimesPanel } from '../PostingTimesPanel';
import { SubscriptionFlowPanel } from '../SubscriptionFlowPanel';
import { TelegramLogo } from '../TelegramLogo';
import { ReportChart } from './ReportChart';

const METHODOLOGY = [
  'Охват — уникальные люди, видевшие записи за период; просмотры — сумма показов. Это разные метрики, и одна не выводится из другой.',
  'ER — реакции, комментарии и репосты относительно текущего числа подписчиков (VK) или просмотров (Telegram, YouTube).',
  'Сравнение периодов описывает две группы публикаций разного возраста, а не чистый прирост взаимодействий за эти периоды.',
  'Прочерк означает «нет данных», а не ноль. Ноль показывается только там, где платформа действительно вернула ноль.',
  'Рекламные публикации помечены в списке и не участвуют в выводах о форматах и лучшем времени публикации.',
  'Источники: статистика VK (partnerStats), публичные счётчики Telegram и YouTube, ночные срезы подписчиков Socstat.'
];

const INSIGHT_ICONS = { good: TrendingUp, warn: TrendingDown, neutral: BarChart3 } as const;

function generatedLabel(date: Date) {
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeStyle: 'short' }).format(date);
}

function reportPeriodLabel(period: { dateFrom: string; dateTo: string }) {
  return `${formatDate(period.dateFrom)} — ${formatDate(period.dateTo)}`;
}

function ReportCover({ doc }: { doc: ReportDocument }) {
  const [isPhotoBroken, setIsPhotoBroken] = useState(false);
  const hasPhoto = Boolean(doc.sourcePhoto) && !isPhotoBroken;
  const sourceLine = [doc.sourceHandle, doc.sourceMeta].filter(Boolean).join(' · ');

  return (
    <header className="report-cover">
      <div className="report-cover-bar">
        <img alt="Socstat" className="report-cover-logo" src="/socstat-logo.svg" />
        <span className="report-cover-platform">
          {doc.platform === 'telegram'
            ? <TelegramLogo size={14} />
            : <img alt="" className="report-cover-platform-icon" src={doc.platform === 'youtube' ? '/youtube-logo.png' : '/vk-network-logo.png'} />}
          {doc.platformLabel}
        </span>
      </div>

      <div className="report-cover-head">
        {hasPhoto
          ? <img alt="" className="report-cover-avatar" onError={() => setIsPhotoBroken(true)} src={doc.sourcePhoto ?? ''} />
          : <span aria-hidden="true" className="report-cover-avatar report-cover-avatar-empty">{doc.sourceName.slice(0, 1).toUpperCase()}</span>}
        <div>
          <h1>{doc.sourceName}</h1>
          {sourceLine && <p className="report-cover-source">{sourceLine}</p>}
        </div>
      </div>

      <dl className="report-cover-meta">
        <div>
          <dt>Период</dt>
          <dd>{reportPeriodLabel(doc.period)}</dd>
        </div>
        {doc.comparison && (
          <div>
            <dt>Сравнение</dt>
            <dd>{reportPeriodLabel(doc.comparison)}</dd>
          </div>
        )}
        <div>
          <dt>Сформирован</dt>
          <dd>{generatedLabel(doc.generatedAt)}</dd>
        </div>
      </dl>

      {doc.headline && <p className="report-cover-headline">{doc.headline}</p>}

      <div className="report-cover-figures">
        {doc.coverFigures.map((figure) => (
          <div key={figure.label}>
            <strong>{figure.value}</strong>
            <span>{figure.label}</span>
          </div>
        ))}
      </div>

      <nav aria-label="Содержание отчёта" className="report-cover-contents">
        <span>В отчёте</span>
        <ol>
          <li>Главное за период</li>
          <li>Динамика</li>
          <li>Публикации</li>
          <li>Что делать</li>
          <li>Методика и ограничения</li>
        </ol>
      </nav>
    </header>
  );
}

function ReportPosts({ doc }: { doc: ReportDocument }) {
  const { posts } = doc;
  return (
    <section className="report-section report-posts">
      <h2>{posts.title}</h2>
      <p className="report-section-note">{posts.note}</p>
      {posts.rows.length ? (
        <table className="report-table">
          <thead>
            <tr>
              <th scope="col">Дата</th>
              <th scope="col">Публикация</th>
              {posts.columns.map((column) => <th className={column.numeric ? 'num' : undefined} key={column.key} scope="col">{column.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {posts.rows.map((row) => (
              <tr key={row.id}>
                <td className="report-table-date">{formatDate(row.date)}</td>
                <td className="report-table-title">
                  {row.title}
                  {row.isAd && <span className="report-ad-badge">реклама</span>}
                </td>
                {posts.columns.map((column) => <td className={column.numeric ? 'num' : undefined} key={column.key}>{row.values[column.key] ?? '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="report-empty">{posts.empty}</p>}
    </section>
  );
}

function ReportInsights({ doc }: { doc: ReportDocument }) {
  if (!doc.insights.length) return null;
  return (
    <section className="report-section report-insights-section">
      <h2>Что делать</h2>
      <div className="report-insights">
        {doc.insights.map((insight) => {
          const Icon = INSIGHT_ICONS[insight.tone];
          return (
            <article className={`report-insight ${insight.tone}`} key={insight.title}>
              <Icon aria-hidden="true" size={18} />
              <div>
                <strong>{insight.title}</strong>
                <p>{insight.fact}</p>
                {insight.action && <p className="report-insight-action">{insight.action}</p>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Печатный отчёт: обложка, KPI, динамика, панели платформы, публикации, выводы и методика.
 * На экране он выглядит как лист A4, при печати интерфейс приложения скрывается стилями.
 */
export function ReportDocumentView({ doc }: { doc: ReportDocument }) {
  return (
    <article className="report-doc">
      <ReportCover doc={doc} />

      <section className="report-section">
        <h2>Главное за период</h2>
        <div className="report-kpi-grid">
          {doc.kpis.map((kpi) => <AnalyticsKpi className="report-kpi" key={kpi.label} {...kpi} />)}
        </div>
      </section>

      <section className="report-section report-dynamics">
        <h2>Динамика</h2>
        {doc.charts.length
          ? doc.charts.map((spec) => <ReportChart key={spec.key} spec={spec} />)
          : <p className="report-empty">Дневных данных за период нет: публикаций или срезов не хватило для графика.</p>}
      </section>

      {doc.extras.subscriptionFlow && (
        <div className="report-panel">
          <SubscriptionFlowPanel days={doc.extras.subscriptionFlow.days} periodLabel={doc.extras.subscriptionFlow.periodLabel} />
        </div>
      )}
      {doc.extras.formats && (
        <div className="report-panel">
          <FormatRankingPanel periodLabel={doc.extras.formats.periodLabel} posts={doc.extras.formats.posts} />
        </div>
      )}
      {doc.extras.postingTimes && (
        <div className="report-panel">
          <PostingTimesPanel periodLabel={doc.extras.postingTimes.periodLabel} posts={doc.extras.postingTimes.posts} />
        </div>
      )}

      <ReportPosts doc={doc} />
      <ReportInsights doc={doc} />

      <section className="report-section report-methodology">
        <h2>Методика и ограничения</h2>
        <ul className="report-note-list">
          {doc.notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
        <h3>Как считаем</h3>
        <ul className="report-note-list">
          {METHODOLOGY.map((note) => <li key={note}>{note}</li>)}
        </ul>
        {doc.sourceUrl && <p className="report-source-link">Источник: {doc.sourceUrl}</p>}
      </section>
    </article>
  );
}
