import { Button } from '@alfalab/core-components-button';
import { ArrowLeft, FileDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, apiGet } from '../api/client';
import type { AnalyticsPeriod, CommunityAnalytics, SubscriberHistory, TelegramAnalytics } from '../api/types';
import { ReportDocumentView } from '../components/report/ReportDocument';
import { buildReportDocument, type ReportDocument, type ReportPlatform } from '../utils/reportData';
import { buildReportFileName } from '../utils/reportFile';
import { trackPdfReportPrint } from '../utils/visit';
import './analytics-report.css';

const PERIODS: AnalyticsPeriod[] = ['week', 'twoWeek', 'month', 'currentMonth', 'previousMonth', 'custom'];

type ReportState =
  | { status: 'loading' }
  | { status: 'locked' }
  | { status: 'error'; message: string }
  | { status: 'ready'; doc: ReportDocument };

function parsePlatform(value: string | null): ReportPlatform {
  return value === 'telegram' || value === 'youtube' ? value : 'vk';
}

function parsePeriod(value: string | null): AnalyticsPeriod {
  return PERIODS.includes(value as AnalyticsPeriod) ? value as AnalyticsPeriod : 'month';
}

/**
 * Предпросмотр PDF-отчёта: тот же ответ API, что у страницы аналитики, но в вёрстке листа A4.
 * Печать запускается кнопкой — так пользователь видит, что попадёт в файл, и разрывы страниц.
 */
export function AnalyticsReportPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const platform = parsePlatform(searchParams.get('platform'));
  const period = parsePeriod(searchParams.get('period'));
  const groupId = searchParams.get('groupId') ?? '';
  const channel = searchParams.get('channel') ?? '';
  const dateFrom = searchParams.get('dateFrom') ?? '';
  const dateTo = searchParams.get('dateTo') ?? '';
  const [state, setState] = useState<ReportState>({ status: 'loading' });

  const backPath = useMemo(() => platform === 'telegram'
    ? `/analytics?platform=telegram&channel=${encodeURIComponent(channel)}&section=summary`
    : `/analytics?groupId=${encodeURIComponent(groupId)}&platform=${platform}&section=summary`, [platform, channel, groupId]);

  useEffect(() => {
    let isActual = true;
    const run = async () => {
      if (platform === 'telegram' ? !channel : !groupId) {
        setState({ status: 'error', message: 'В ссылке нет источника. Откройте отчёт со страницы аналитики.' });
        return;
      }
      setState({ status: 'loading' });
      try {
        const dates = period === 'custom' && dateFrom && dateTo ? `&dateFrom=${dateFrom}&dateTo=${dateTo}` : '';
        const analytics = platform === 'telegram'
          ? await apiGet<TelegramAnalytics>(`/api/telegram/channels/${encodeURIComponent(channel)}/analytics?period=${period}`)
          : await apiGet<CommunityAnalytics>(`/api/analytics/community/${encodeURIComponent(groupId)}?platform=${platform}&period=${period}${dates}`);
        if (!isActual) return;

        // Без тарифа сервер отдаёт краткий отчёт (VK) или 402 (YouTube): PDF закрыт.
        if (platform !== 'telegram' && (analytics as CommunityAnalytics).preview) {
          setState({ status: 'locked' });
          return;
        }

        const source = platform === 'telegram'
          ? { id: (analytics as TelegramAnalytics).channel.username, current: (analytics as TelegramAnalytics).channel.subscribers }
          : { id: String((analytics as CommunityAnalytics).group.id), current: (analytics as CommunityAnalytics).group.membersCount };
        const historyParams = new URLSearchParams({ platform, id: source.id, days: '365', from: analytics.period.dateFrom, to: analytics.period.dateTo });
        if (source.current !== null) historyParams.set('current', String(source.current));
        // История подписчиков не критична для отчёта: без неё просто не будет одного графика.
        const history = await apiGet<SubscriberHistory>(`/api/snapshots/history?${historyParams.toString()}`).catch(() => null);
        if (!isActual) return;

        setState({ status: 'ready', doc: buildReportDocument(analytics, history, platform) });
      } catch (error) {
        if (!isActual) return;
        if (error instanceof ApiError && error.status === 402) {
          setState({ status: 'locked' });
          return;
        }
        setState({ status: 'error', message: error instanceof Error ? error.message : 'Не удалось собрать отчёт.' });
      }
    };
    void run();
    return () => { isActual = false; };
  }, [platform, period, groupId, channel, dateFrom, dateTo]);

  const reportTitle = state.status === 'ready'
    ? buildReportFileName(state.doc.sourceName, state.doc.period.dateFrom, state.doc.period.dateTo)
    : null;

  useEffect(() => {
    if (!reportTitle) return;
    const previous = document.title;
    document.title = reportTitle;
    return () => { document.title = previous; };
  }, [reportTitle]);

  const doc = state.status === 'ready' ? state.doc : null;

  return <section className="report-page">
    <div className="report-toolbar">
      <Link className="report-back" to={backPath}><ArrowLeft size={16} />К аналитике</Link>
      {doc && (
        <div className="report-toolbar-actions">
          <span className="report-toolbar-hint">
            В диалоге печати: «Сохранить как PDF» → «Дополнительные настройки» → снимите «Верхние и нижние колонтитулы», иначе в файл попадёт адрес страницы.
          </span>
          <Button
            className="pdf-download-button"
            client="desktop"
            leftAddons={<FileDown size={16} />}
            onClick={() => {
              trackPdfReportPrint(platform);
              window.print();
            }}
            size={40}
            type="button"
            view="primary"
          >
            Скачать PDF
          </Button>
        </div>
      )}
    </div>

    {state.status === 'loading' && <div aria-live="polite" className="report-state" role="status">
      <h2>Готовим отчёт</h2>
      <p>Загружаем те же данные, что на странице аналитики. Обычно это занимает несколько секунд.</p>
    </div>}

    {state.status === 'locked' && <div className="report-state">
      <h2>PDF-отчёт доступен на тарифе</h2>
      <p>В бесплатном доступе открыт только краткий отчёт за неделю. Полный отчёт и его PDF — на тарифе, по пропуску на один отчёт или для бонусного источника.</p>
      <div className="report-state-actions">
        <Button client="desktop" onClick={() => navigate('/payment')} size={40} type="button" view="primary">Открыть тариф</Button>
        <Link className="report-back" to={backPath}><ArrowLeft size={16} />К аналитике</Link>
      </div>
    </div>}

    {state.status === 'error' && <div className="report-state">
      <h2>Не удалось собрать отчёт</h2>
      <p>{state.message}</p>
      <div className="report-state-actions">
        <Link className="report-back" to={backPath}><ArrowLeft size={16} />К аналитике</Link>
      </div>
    </div>}

    {doc && <ReportDocumentView doc={doc} />}
  </section>;
}
