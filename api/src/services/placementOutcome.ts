import { ChannelSnapshotModel } from '../models/ChannelSnapshot.js';
import { snapshotDateKey } from './snapshotUtils.js';

/**
 * Результат размещения по ночным срезам канала.
 * ready — срез после выхода уже есть; reason — почему цифры нет: ждём срез, нет истории канала или не с чем сравнить.
 * gained — прирост подписчиков за сутки после выхода за вычетом обычного дневного прироста.
 */
export type PlacementOutcome = {
  ready: boolean;
  reason: 'pending' | 'no-data' | 'no-baseline' | null;
  gained: number | null;
  baseline: number | null;
  baselineKnown: boolean;
  days: number;
  from: string | null;
  to: string | null;
  costPerSubscriber: number | null;
  costPerThousand: number | null;
};

export type OutcomePoint = { date: string; subscribers: number | null };

const DAY_MS = 86_400_000;
const BASELINE_DAYS = 7;
const round = (value: number, digits = 0) => Math.round(value * 10 ** digits) / 10 ** digits;

function dayNumber(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Считает результат размещения по дневным срезам канала.
 * publishedAt — день среза, в который вышло размещение (по Москве).
 * Обычный прирост — медиана суточных приростов за неделю до выхода: без неё gained — сырой прирост,
 * а baselineKnown = false, чтобы интерфейс не выдавал его за чистый результат.
 */
export function computePlacementOutcome(points: OutcomePoint[], publishedAt: string, price: number | null, views: number | null): PlacementOutcome {
  const empty = (reason: PlacementOutcome['reason']): PlacementOutcome => ({
    ready: false, reason, gained: null, baseline: null, baselineKnown: false, days: 0,
    from: null, to: null, costPerSubscriber: null, costPerThousand: null
  });
  const known = points
    .filter((point) => point.subscribers !== null && /^\d{4}-\d{2}-\d{2}$/.test(point.date))
    .map((point) => ({ date: point.date, subscribers: point.subscribers as number }))
    .sort((left, right) => left.date.localeCompare(right.date));
  if (!known.length) return empty('no-data');

  let startIndex = -1;
  for (let index = known.length - 1; index >= 0; index -= 1) {
    if (known[index].date <= publishedAt) { startIndex = index; break; }
  }
  if (startIndex < 0) return empty('no-data');
  const start = known[startIndex];
  const end = known.slice(startIndex + 1).find((point) => point.date > start.date);
  if (!end) return empty('pending');

  const days = Math.max(1, Math.round(dayNumber(end.date) - dayNumber(start.date)));
  // Суточный прирост до выхода: разница между соседними срезами, делённая на пропущенные дни.
  const deltas: number[] = [];
  for (let index = Math.max(1, startIndex - BASELINE_DAYS); index <= startIndex; index += 1) {
    const previous = known[index - 1];
    const current = known[index];
    const step = dayNumber(current.date) - dayNumber(previous.date);
    if (step > 0) deltas.push((current.subscribers - previous.subscribers) / step);
  }
  const baseline = deltas.length >= 2 ? median(deltas.slice(-BASELINE_DAYS)) : null;
  const rawGain = end.subscribers - start.subscribers;
  const gained = Math.round(rawGain - (baseline ?? 0) * days);
  return {
    ready: true,
    reason: null,
    gained,
    baseline: baseline === null ? null : round(baseline, 1),
    baselineKnown: baseline !== null,
    days,
    from: start.date,
    to: end.date,
    costPerSubscriber: price && gained > 0 ? round(price / gained, 2) : null,
    costPerThousand: price && views ? round(price / views * 1000, 0) : null
  };
}

export type OutcomeItem = { groupId: number; price: number | null; views: number | null; publishedAt: Date | string | null };

/** Один запрос срезов на канал: результаты всех вышедших размещений кампании. */
export async function getPlacementOutcomes(channelId: string | null, items: OutcomeItem[], now = new Date()) {
  const result = new Map<number, PlacementOutcome>();
  const published = items.filter((item) => item.publishedAt) as Array<OutcomeItem & { publishedAt: Date | string }>;
  if (!channelId || !/^\d+$/.test(channelId) || !published.length) return result;

  const firstAt = published
    .map((item) => new Date(item.publishedAt).getTime())
    .filter((value) => Number.isFinite(value));
  if (!firstAt.length) return result;
  const from = snapshotDateKey(new Date(Math.min(...firstAt) - 10 * DAY_MS));
  const points = await ChannelSnapshotModel.find(
    { platform: 'vk', externalId: channelId, date: { $gte: from } },
    { _id: 0, date: 1, subscribers: 1 }
  ).sort({ date: 1 }).lean<OutcomePoint[]>();

  for (const item of published) {
    const date = new Date(item.publishedAt);
    if (!Number.isFinite(date.getTime())) continue;
    result.set(item.groupId, computePlacementOutcome(points, snapshotDateKey(date), item.price, item.views));
  }
  return result;
}
