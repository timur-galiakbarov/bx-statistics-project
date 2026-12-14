import type { AnalyticsPeriod } from '../api/types';
import { formatDate } from './date';

/** Заголовок документа и имя файла отчёта: «Socstat — канал — 01.11.2026–30.11.2026». */
const MAX_FILE_NAME_LENGTH = 120;

export function sanitizeReportFileName(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FILE_NAME_LENGTH)
    .replace(/[.\s]+$/, '');
}

export function buildReportFileName(sourceName: string, dateFrom: string, dateTo: string): string {
  const name = sourceName.trim() || 'канал';
  const fileName = sanitizeReportFileName(`Socstat — ${name} — ${formatDate(dateFrom)}–${formatDate(dateTo)}`);
  return fileName || 'Socstat — отчёт';
}

export type ReportLinkParams = {
  platform: 'vk' | 'youtube' | 'telegram';
  /** VK/YouTube: id сообщества или канала. Telegram: username. */
  id: string;
  period: AnalyticsPeriod;
  dateFrom?: string;
  dateTo?: string;
};

/** Путь страницы отчёта; для Telegram источник передаётся как `channel`, для остальных — `groupId`. */
export function buildReportPath({ platform, id, period, dateFrom, dateTo }: ReportLinkParams): string {
  const search = new URLSearchParams({ platform, period });
  if (platform === 'telegram') {
    search.set('channel', id);
  } else {
    search.set('groupId', id);
  }
  if (period === 'custom' && dateFrom && dateTo) {
    search.set('dateFrom', dateFrom);
    search.set('dateTo', dateTo);
  }
  return `/analytics/report?${search.toString()}`;
}
