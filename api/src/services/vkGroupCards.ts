import { createHash } from 'node:crypto';
import { TtlCache } from './ttlCache.js';
import { vkApiRequest } from './vkClient.js';
import { vkDiagnostics } from './vkDiagnostics.js';

export type VkGroupCard = {
  id: number;
  name: string;
  is_admin?: number | boolean;
  screen_name?: string;
  description?: string;
  photo_100?: string;
  photo_200?: string;
  members_count?: number;
};

const method = 'groups.getById';
const fields = 'members_count,description,photo_100,photo_200,screen_name,is_admin';
const cards = new TtlCache<VkGroupCard>(5 * 60_000, Date.now, 10_000);
const pending = new Map<string, Promise<VkGroupCard | undefined>>();

// Ключ разделяет пользователей, смену токена и резервный сервисный ключ.
// Каждая строка может присоединиться к уже выполняющейся партии по своему ID.
export async function getVkGroupCards(userId: string, token: string, ids: string[], refresh = false) {
  const prefix = userId + ':' + createHash('sha256').update(token).digest('hex') + ':';
  const results = new Map<string, Promise<VkGroupCard | undefined>>();
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    if (!/^[1-9]\d{0,14}$/.test(id)) continue;
    const key = prefix + id;
    const running = pending.get(key);
    const cached = refresh ? undefined : cards.get(key);
    if (running) {
      vkDiagnostics.record(method, 'cardJoined');
      results.set(id, running);
    } else if (cached) {
      vkDiagnostics.record(method, 'cardHit');
      results.set(id, Promise.resolve(cached));
    } else missing.push(id);
  }

  for (let i = 0; i < missing.length; i += 12) {
    const batch = missing.slice(i, i + 12);
    vkDiagnostics.record(method, 'cardsRequested', { count: batch.length });
    const request = vkApiRequest<VkGroupCard[]>(method, token, {
      ...(batch.length === 1 ? { group_id: batch[0] } : { group_ids: batch.join(',') }), fields
    }).then(rows => new Map(rows.map(row => [String(row.id), row])));
    for (const id of batch) {
      const key = prefix + id;
      const result = request.then(rows => {
        const card = rows.get(id);
        if (card?.name && typeof card.members_count === 'number' && Number.isFinite(card.members_count) && card.members_count >= 0) cards.set(key, card);
        return card;
      }).finally(() => pending.delete(key));
      pending.set(key, result);
      results.set(id, result);
    }
  }
  // Ошибка параллельной строки не должна скрыть остальные успешные ответы.
  const settled = await Promise.allSettled(Array.from(results, async ([id, result]) => [id, await result] as const));
  const available = new Map<string, VkGroupCard>();
  for (const row of settled) {
    if (row.status === 'fulfilled' && row.value[1]) available.set(row.value[0], row.value[1]);
  }
  const failure = settled.find(row => row.status === 'rejected');
  if (!available.size && failure) throw failure.reason;
  return available;
}

export async function getVkGroupCard(userId: string, token: string, id: string, refresh: boolean) {
  if (!/^[1-9]\d{0,14}$/.test(id)) {
    const rows = await vkApiRequest<VkGroupCard[]>(method, token, { group_id: id, fields });
    return rows[0];
  }
  return (await getVkGroupCards(userId, token, [id], refresh)).get(id);
}
