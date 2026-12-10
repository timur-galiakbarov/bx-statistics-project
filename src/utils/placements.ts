import type { ShortlistItem, ShortlistStatus } from '../api/types';

export const placementStatusLabels: Record<ShortlistStatus, string> = {
  new: 'Новая',
  contacted: 'Написал',
  answered: 'Ответили',
  agreed: 'Договорились',
  published: 'Вышла',
  declined: 'Отказ'
};

export const number = (value: number | null, digits = 0) => value === null ? '—' : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value);

/** 7 761 → «7,8 тыс.», 1 250 000 → «1,3 млн»: для диапазонов и подписей, где точное число мешает. */
export const compact = (value: number) => value >= 1_000_000
  ? `${number(value / 1_000_000, 1)} млн`
  : value >= 1_000 ? `${number(value / 1_000, value < 10_000 ? 1 : 0)} тыс.` : number(value);

export const rubles = (value: number | null) => value === null ? '—' : `${number(value, value < 10 ? 2 : 0)} ₽`;

export function plural(value: number, one: string, few: string, many: string) {
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

/** Цена 1 000 просмотров: цена размещения ÷ просмотры снимка × 1 000. */
export const cpmOf = (price: number | null, views: number | null) => price && views ? Math.round(price / views * 1000) : null;

/** «×6,8 к вашей» / «меньше вашей»: сравнение площадки с каналом, который рекламируем. */
export function channelRatio(members: number, ownMembers: number | null) {
  if (!ownMembers || ownMembers <= 0) return null;
  const ratio = members / ownMembers;
  if (ratio >= 1.5) return `×${number(ratio, ratio < 10 ? 1 : 0)} к вашей`;
  if (ratio <= 0.67) return 'меньше вашей';
  return 'как ваша';
}

/** Сумма и просмотры кампании по площадкам, у которых записана цена. */
export function campaignTotals(items: ShortlistItem[]) {
  const live = items.filter((item) => item.status !== 'declined');
  // Бюджет — все площадки с ценой; CPM — только те, у кого известны просмотры.
  const priced = live.filter((item) => item.price !== null);
  const sum = priced.reduce((total, item) => total + item.price!, 0);
  const views = priced.reduce((total, item) => total + (item.views ?? 0), 0);
  const published = items.filter((item) => item.status === 'published');
  const measured = published.filter((item) => item.outcome?.ready);
  const gained = measured.reduce((total, item) => total + (item.outcome?.gained ?? 0), 0);
  // Цена подписчика — по размещениям, где известны и цена, и результат: иначе бесплатные площадки занижают цену.
  const paidMeasured = measured.filter((item) => item.price !== null);
  const spent = paidMeasured.reduce((total, item) => total + (item.price ?? 0), 0);
  const paidGained = paidMeasured.reduce((total, item) => total + (item.outcome?.gained ?? 0), 0);
  return {
    live,
    priced,
    sum,
    views,
    cpm: views ? Math.round(sum / views * 1000) : null,
    published,
    measured,
    gained,
    spent,
    costPerSubscriber: paidGained > 0 && spent > 0 ? Math.round(spent / paidGained * 10) / 10 : null
  };
}

export const isOpenRow = <T extends { locked?: boolean }>(row: T): row is T & { locked?: false } => !row.locked;

const moscowDateFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' });
const moscowKeyFormatter = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Moscow' });

/** Дата в московском дне среза: ночной срез и дата выхода считаются по Москве. */
export const moscowDateKey = (iso: string) => moscowKeyFormatter.format(new Date(iso));
export const todayMoscowKey = () => moscowKeyFormatter.format(new Date());
export const formatPlacementDate = (iso: string | null) => iso ? moscowDateFormatter.format(new Date(iso)) : '';
