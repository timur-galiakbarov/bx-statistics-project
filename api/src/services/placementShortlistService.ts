import type { Types } from 'mongoose';
import { DomainError } from '../errors/domainError.js';
import { PlacementShortlistModel, shortlistStatuses } from '../models/PlacementShortlist.js';
import { getPlacementOutcomes, type PlacementOutcome } from './placementOutcome.js';

export type ShortlistStatus = (typeof shortlistStatuses)[number];

export type ShortlistSample = { text: string; date: string; comments: number | null; views: number | null; ad: boolean };

export type ShortlistItem = {
  groupId: number;
  channelId: string | null;
  name: string;
  url: string;
  photo: string | null;
  members: number;
  views: number | null;
  viewsToSubscribers: number | null;
  viewsLower: number | null;
  viewsUpper: number | null;
  viewsEarly: boolean;
  sellsAds: 'yes' | 'likely' | 'unknown';
  contacts: Array<{ label: string; url: string }>;
  messageUrl: string;
  task: string;
  reason: string;
  advertisers: string;
  priceHint: string | null;
  promoPosts: number;
  adsPerWeek: number;
  complete: boolean;
  samples: ShortlistSample[];
  status: ShortlistStatus;
  price: number | null;
  note: string;
  priceHistory: Array<{ price: number; at: string }>;
  publishedAt: string | null;
  lastPlacement: {
    publishedAt: string;
    price: number | null;
    gained: number | null;
    costPerSubscriber: number | null;
    measuredAt: string | null;
    views: number | null;
  } | null;
  /** Результат текущего размещения; считается при чтении подборки и не хранится. */
  outcome: PlacementOutcome | null;
  addedAt: string;
  updatedAt: string;
};

/** Enough for any real campaign; protects the collection from scripted floods. */
export const SHORTLIST_LIMIT = 200;
const NOTE_LIMIT = 500;
const MAX_PRICE = 10_000_000;
const PRICE_HISTORY_LIMIT = 20;

const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const vkUrl = (value: unknown) => {
  const url = text(value, 300);
  return /^https:\/\/vk\.(com|ru)\//.test(url) ? url : '';
};

/** Канал кампании: id сообщества ВК строкой или null — подбор по описанию без канала. */
export function sanitizeChannelId(value: unknown): string | null {
  if (value === undefined || value === null || value === '' || value === 'none') return null;
  const id = String(value).trim();
  if (!/^\d+$/.test(id)) throw new DomainError('Неизвестный канал кампании.', { status: 400, code: 'SHORTLIST_CHANNEL_INVALID' });
  return id;
}

/** Канал из query-параметра: undefined — все записи, 'none' или пусто — записи без канала. */
export function channelFilterFromQuery(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  return sanitizeChannelId(typeof value === 'string' ? value : '');
}

function sanitizeSamples(value: unknown): ShortlistSample[] {
  return (Array.isArray(value) ? value : [])
    .map((sample) => {
      const raw = (sample ?? {}) as Record<string, unknown>;
      return {
        text: text(raw.text, 300),
        date: text(raw.date, 40),
        comments: count(raw.comments),
        views: count(raw.views),
        ad: Boolean(raw.ad)
      };
    })
    .filter((sample) => sample.text)
    .slice(0, 3);
}

/** Дата выхода размещения: принимаем YYYY-MM-DD или ISO, будущее не пускаем. */
function sanitizePublishedAt(value: unknown, now = new Date()): Date | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const raw = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T12:00:00+03:00`) : new Date(raw);
  if (!Number.isFinite(date.getTime())) throw new DomainError('Неверная дата размещения.', { status: 400, code: 'SHORTLIST_DATE_INVALID' });
  if (date.getTime() > now.getTime() + 86_400_000) throw new DomainError('Дата размещения не может быть в будущем.', { status: 400, code: 'SHORTLIST_DATE_INVALID' });
  return date;
}

/** What the page sends when a community is added: the row of the search, checked field by field. */
export function sanitizeShortlistItem(body: unknown) {
  const raw = (body ?? {}) as Record<string, unknown>;
  const groupId = Number(raw.groupId);
  const name = text(raw.name, 200);
  const url = vkUrl(raw.url);
  if (!Number.isInteger(groupId) || groupId <= 0 || !name || !url) throw new DomainError('Не удалось добавить площадку в подборку.', { status: 400, code: 'SHORTLIST_ITEM_INVALID' });
  const photo = text(raw.photo, 500);
  return {
    channelId: sanitizeChannelId(raw.channelId),
    groupId,
    name,
    url,
    photo: /^https:\/\//.test(photo) ? photo : null,
    members: count(raw.members) ?? 0,
    views: count(raw.views),
    viewsToSubscribers: count(raw.viewsToSubscribers),
    viewsLower: count(raw.viewsLower),
    viewsUpper: count(raw.viewsUpper),
    viewsEarly: Boolean(raw.viewsEarly),
    sellsAds: raw.sellsAds === 'yes' || raw.sellsAds === 'likely' ? raw.sellsAds : 'unknown' as const,
    contacts: (Array.isArray(raw.contacts) ? raw.contacts : [])
      .map((contact) => ({ label: text((contact as Record<string, unknown>)?.label, 80), url: vkUrl((contact as Record<string, unknown>)?.url) }))
      .filter((contact) => contact.label && contact.url)
      .slice(0, 3),
    messageUrl: `https://vk.com/im?sel=-${groupId}`,
    task: text(raw.task, 200),
    reason: text(raw.reason, 400),
    advertisers: text(raw.advertisers, 300),
    priceHint: text(raw.priceHint, 200) || null,
    promoPosts: count(raw.promoPosts) ?? 0,
    adsPerWeek: count(raw.adsPerWeek) ?? 0,
    complete: raw.complete === undefined ? true : Boolean(raw.complete),
    samples: sanitizeSamples(raw.samples)
  };
}

/** Status, price, note and publication date the user changes; only the fields sent are touched. */
export function sanitizeShortlistPatch(body: unknown) {
  const raw = (body ?? {}) as Record<string, unknown>;
  const patch: { status?: ShortlistStatus; price?: number | null; note?: string; publishedAt?: Date | null } = {};
  if (raw.status !== undefined) {
    if (!shortlistStatuses.includes(raw.status as ShortlistStatus)) throw new DomainError('Неизвестный статус.', { status: 400, code: 'SHORTLIST_STATUS_INVALID' });
    patch.status = raw.status as ShortlistStatus;
  }
  if (raw.price !== undefined) {
    const price = raw.price === null || raw.price === '' ? null : Number(raw.price);
    if (price !== null && (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE)) throw new DomainError('Цена — положительное число.', { status: 400, code: 'SHORTLIST_PRICE_INVALID' });
    patch.price = price === null ? null : Math.round(price * 100) / 100;
  }
  if (raw.note !== undefined) patch.note = text(raw.note, NOTE_LIMIT);
  if (raw.publishedAt !== undefined) patch.publishedAt = sanitizePublishedAt(raw.publishedAt);
  return patch;
}

type ShortlistDoc = Omit<ShortlistItem, 'addedAt' | 'updatedAt' | 'outcome'> & { createdAt: Date; updatedAt: Date };

function toItem(doc: ShortlistDoc): ShortlistItem {
  return {
    groupId: doc.groupId,
    channelId: doc.channelId ?? null,
    name: doc.name,
    url: doc.url,
    photo: doc.photo ?? null,
    members: doc.members,
    views: doc.views ?? null,
    viewsToSubscribers: doc.viewsToSubscribers ?? null,
    viewsLower: doc.viewsLower ?? null,
    viewsUpper: doc.viewsUpper ?? null,
    viewsEarly: Boolean(doc.viewsEarly),
    sellsAds: doc.sellsAds,
    contacts: (doc.contacts ?? []).map(({ label, url }) => ({ label, url })),
    messageUrl: doc.messageUrl,
    task: doc.task ?? '',
    reason: doc.reason ?? '',
    advertisers: doc.advertisers ?? '',
    priceHint: doc.priceHint ?? null,
    promoPosts: doc.promoPosts ?? 0,
    adsPerWeek: doc.adsPerWeek ?? 0,
    complete: doc.complete !== false,
    samples: (doc.samples ?? []).map(({ text: sampleText, date, comments, views, ad }) => ({ text: sampleText, date, comments: comments ?? null, views: views ?? null, ad: Boolean(ad) })),
    status: doc.status,
    price: doc.price ?? null,
    note: doc.note ?? '',
    priceHistory: (doc.priceHistory ?? []).map((entry) => ({ price: entry.price, at: new Date(entry.at).toISOString() })),
    publishedAt: doc.publishedAt ? new Date(doc.publishedAt).toISOString() : null,
    lastPlacement: doc.lastPlacement ? {
      publishedAt: new Date(doc.lastPlacement.publishedAt).toISOString(),
      price: doc.lastPlacement.price ?? null,
      gained: doc.lastPlacement.gained ?? null,
      costPerSubscriber: doc.lastPlacement.costPerSubscriber ?? null,
      measuredAt: doc.lastPlacement.measuredAt ?? null,
      views: doc.lastPlacement.views ?? null
    } : null,
    outcome: null,
    addedAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString()
  };
}

async function attachOutcomes(items: ShortlistItem[]) {
  const byChannel = new Map<string, ShortlistItem[]>();
  for (const item of items) {
    if (!item.publishedAt || !item.channelId) continue;
    const list = byChannel.get(item.channelId) ?? [];
    list.push(item);
    byChannel.set(item.channelId, list);
  }
  for (const [channelId, list] of byChannel) {
    const outcomes = await getPlacementOutcomes(channelId, list.map((item) => ({
      groupId: item.groupId,
      price: item.price,
      views: item.views,
      publishedAt: item.publishedAt
    })));
    for (const item of list) item.outcome = outcomes.get(item.groupId) ?? null;
  }
  return items;
}

/** undefined — все записи пользователя; null — кампания без канала; строка — кампания канала. */
export async function getShortlist(userId: string | Types.ObjectId, channelId?: string | null) {
  const filter: Record<string, unknown> = { userId };
  if (channelId !== undefined) filter.channelId = channelId;
  const docs = await PlacementShortlistModel.find(filter).sort({ createdAt: -1 }).limit(SHORTLIST_LIMIT).lean<ShortlistDoc[]>();
  return attachOutcomes(docs.map(toItem));
}

async function singleItem(doc: ShortlistDoc) {
  const item = toItem(doc);
  return (await attachOutcomes([item]))[0];
}

/** Adds the community or refreshes its snapshot; status, price, notes and the publication are kept. */
export async function addToShortlist(userId: string, body: unknown) {
  const item = sanitizeShortlistItem(body);
  const exists = await PlacementShortlistModel.exists({ userId, channelId: item.channelId, groupId: item.groupId });
  if (!exists && await PlacementShortlistModel.countDocuments({ userId }) >= SHORTLIST_LIMIT) {
    throw new DomainError(`В подборке уже ${SHORTLIST_LIMIT} площадок — удалите лишние.`, { status: 400, code: 'SHORTLIST_FULL' });
  }
  const doc = await PlacementShortlistModel.findOneAndUpdate(
    { userId, channelId: item.channelId, groupId: item.groupId },
    { $set: item, $setOnInsert: { status: 'new', price: null, note: '', priceHistory: [], publishedAt: null, lastPlacement: null } },
    { upsert: true, new: true }
  ).lean<ShortlistDoc>();
  return { item: await singleItem(doc!), created: !exists };
}

/** Статус, цена, заметка и дата выхода. Повтор размещения: publishedAt сбрасывается, результат уходит в lastPlacement. */
export async function updateShortlistItem(userId: string, groupId: number, channelId: string | null, body: unknown) {
  const patch = sanitizeShortlistPatch(body);
  const doc = await PlacementShortlistModel.findOne({ userId, channelId, groupId }).lean<ShortlistDoc>();
  if (!doc) throw new DomainError('Площадки нет в подборке.', { status: 404, code: 'SHORTLIST_ITEM_NOT_FOUND' });

  const update: Record<string, unknown> = {};
  const now = new Date();
  if (patch.note !== undefined) update.note = patch.note;
  if (patch.price !== undefined) {
    update.price = patch.price;
    // Историю пишем только при изменении: цена, сохранённая без правок, не засоряет её.
    const previous = doc.price ?? null;
    if (patch.price !== null && patch.price !== previous) {
      update.priceHistory = [{ price: patch.price, at: now }, ...(doc.priceHistory ?? [])].slice(0, PRICE_HISTORY_LIMIT);
    }
  }
  if (patch.publishedAt !== undefined) update.publishedAt = patch.publishedAt;
  if (patch.status !== undefined) {
    update.status = patch.status;
    if (patch.status === 'published') {
      if (!doc.publishedAt && patch.publishedAt === undefined) update.publishedAt = now;
    } else if (doc.publishedAt) {
      // Уходим из «вышло»: сохраняем цифры текущего размещения, чтобы их увидеть при повторе.
      const outcome = (await getPlacementOutcomes(doc.channelId ?? null, [{ groupId: doc.groupId, price: doc.price ?? null, views: doc.views ?? null, publishedAt: doc.publishedAt }])).get(doc.groupId);
      update.lastPlacement = {
        publishedAt: doc.publishedAt,
        price: doc.price ?? null,
        gained: outcome?.gained ?? null,
        costPerSubscriber: outcome?.costPerSubscriber ?? null,
        measuredAt: outcome?.to ?? null,
        views: doc.views ?? null
      };
      update.publishedAt = null;
    }
  }

  const updated = await PlacementShortlistModel.findOneAndUpdate({ userId, channelId, groupId }, { $set: update }, { new: true }).lean<ShortlistDoc>();
  if (!updated) throw new DomainError('Площадки нет в подборке.', { status: 404, code: 'SHORTLIST_ITEM_NOT_FOUND' });
  return { item: await singleItem(updated), patch };
}

export async function removeFromShortlist(userId: string, groupId: number, channelId: string | null) {
  await PlacementShortlistModel.deleteOne({ userId, channelId, groupId });
}
