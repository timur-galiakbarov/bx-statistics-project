import type { SavedGroup } from '../store/types.js';
import { resolveTelegramChannel } from './telegramClient.js';
import { TtlCache } from './ttlCache.js';
import { vkRequest } from './vkSourceLoader.js';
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
  const groups = await vkRequest<Array<{ id: number; members_count?: number }>>(userId, 'groups.getById', {
    group_id: group.externalId,
    fields: 'members_count'
  });
  return groups.find((item) => String(item.id) === group.externalId)?.members_count;
};

// Обновляем только счётчики в ответе: порядок, права и сохранённые источники не меняются.
export function createSavedSourceRefresher(loader: CountLoader = loadCount) {
  const cache = new TtlCache<number | null>(5 * 60_000, Date.now, 10_000);
  const pending = new Map<string, Promise<number | null | undefined>>();

  async function count(userId: string, group: SavedGroup) {
    const key = `${userId}:${group.platform}:${group.externalId}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let request = pending.get(key);
    if (!request) {
      request = loader(userId, group).then((value) => {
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
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, groups.length) }, async () => {
      while (next < groups.length) {
        const index = next++;
        const group = groups[index];
        const value = await count(userId, group);
        if (value !== undefined) result[index] = { id: group.id, membersCount: value };
      }
    }));
    return result.filter(Boolean);
  };
}

export const refreshSavedSourceCounts = createSavedSourceRefresher();
