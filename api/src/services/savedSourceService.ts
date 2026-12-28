import type { SavedGroup } from '../store/types.js';
import { resolveTelegramChannel } from './telegramClient.js';
import { TtlCache } from './ttlCache.js';
import { getVkGroupCards } from './vkGroupCards.js';
import { withVkReadToken } from './vkSourceLoader.js';
import { resolveYoutubeChannel } from './youtubeClient.js';

type SourceCount = { id: string; membersCount: number | null };
type CountLoader = (userId: string, group: SavedGroup) => Promise<number | null | undefined>;

const loadCount: CountLoader = async (userId, group) => {
  if (group.platform === 'telegram') {
    return (await resolveTelegramChannel(group.handle ?? group.externalId)).subscribers;
  }
  if (group.platform === 'youtube') {
    return (await resolveYoutubeChannel(group.externalId)).followersCount;
  }
  return undefined;
};

async function loadVkCounts(userId: string, groups: SavedGroup[], result: SourceCount[]) {
  const ids = groups.filter(group => group.platform === 'vk').map(group => group.externalId);
  if (!ids.length) return;
  const cards = await withVkReadToken(userId, token => getVkGroupCards(userId, token, ids));
  groups.forEach((group, index) => {
    if (group.platform !== 'vk') return;
    const value = cards.get(group.externalId)?.members_count;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      result[index] = { id: group.id, membersCount: value };
    }
  });
}

// Обновляем только счётчики в ответе: порядок, права и сохранённые источники не меняются.
export function createSavedSourceRefresher(loader?: CountLoader) {
  const load = loader ?? loadCount;
  const cache = new TtlCache<number | null>(5 * 60_000, Date.now, 10_000);
  const pending = new Map<string, Promise<number | null | undefined>>();

  async function count(userId: string, group: SavedGroup) {
    const key = `${userId}:${group.platform}:${group.externalId}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let request = pending.get(key);
    if (!request) {
      request = load(userId, group).then((value) => {
        if (value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0)) {
          cache.set(key, value);
          return value;
        }
        return undefined;
      }).catch(() => undefined).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return request;
  }

  return async (userId: string, groups: SavedGroup[]): Promise<SourceCount[]> => {
    const result: SourceCount[] = [];
    const batchVk = !loader;
    const vk = batchVk ? loadVkCounts(userId, groups, result).catch(() => undefined) : undefined;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, groups.length) }, async () => {
      while (next < groups.length) {
        const index = next++;
        const group = groups[index];
        if (batchVk && group.platform === 'vk') continue;
        const value = await count(userId, group);
        if (value !== undefined) result[index] = { id: group.id, membersCount: value };
      }
    }));
    await vk;
    return result.filter(Boolean);
  };
}

export const refreshSavedSourceCounts = createSavedSourceRefresher();
