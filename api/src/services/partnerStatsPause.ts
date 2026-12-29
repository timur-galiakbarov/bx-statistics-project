import { communityCredential } from './vkCommunityAccess.js';
import { vkDiagnostics } from './vkDiagnostics.js';
import type { PartnerStatsRequest } from './partnerStatsClient.js';
import { redis } from './redis.js';
import { TtlCache } from './ttlCache.js';
import { shareVkRead, VkApiError, vkApiRequest } from './vkClient.js';

const delays = [15, 60, 90].map(minutes => minutes * 60_000);
const historyMs = 24 * 60 * 60_000;
type Pause = { until: number; level: number };
const local = new TtlCache<Pause | undefined>(historyMs, () => Date.now(), 10_000);
const queues = new Map<string, Promise<void>>();

async function readPause(key: string) {
  const cached = local.get(key);
  if (!redis.isReady || (cached && cached.until > Date.now())) return cached;
  try {
    const value = await redis.get(key);
    if (!value) return cached;
    const state: Pause = JSON.parse(value);
    if (Number.isFinite(state.until) && Number.isInteger(state.level) && delays[state.level] && (!cached || state.until > cached.until)) {
      local.set(key, state, state.until - delays[state.level] + historyMs - Date.now());
      return state;
    }
  } catch {
    // При сбое Redis отчёт продолжает работать с локальной паузой.
  }
  return cached;
}

async function savePause(key: string, state?: Pause) {
  local.set(key, state);
  if (!redis.isReady) return;
  try {
    if (state) await redis.set(key, JSON.stringify(state), { PX: historyMs });
    else await redis.del(key);
  } catch {
    console.warn('vk_partner_stats_pause_storage_unavailable');
  }
}

// Сравнение и главная запускают запросы параллельно. Проверяем паузу после
// предыдущего ответа этого пользователя, в том числе между страницами одного отчёта.
async function inOrder<T>(key: string, run: () => Promise<T>) {
  const previous = queues.get(key);
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  queues.set(key, current);
  try {
    await previous;
    return await run();
  } finally {
    release();
    if (queues.get(key) === current) queues.delete(key);
  }
}

type Credential = NonNullable<Awaited<ReturnType<typeof communityCredential>>>;

export async function partnerStatsForCommunity(userId: string, groupId: number) {
  const credential = await communityCredential(userId, String(groupId));
  return partnerStatsForUser(userId, vkApiRequest, credential);
}

export function partnerStatsForUser(userId: string, send: PartnerStatsRequest = vkApiRequest, credential?: Credential) {
  const source = credential ? userId + ':community:' + credential.groupId : userId;
  let limited = false;
  let invalid = false;
  const queued: PartnerStatsRequest = <T>(...args: Parameters<PartnerStatsRequest>) => inOrder(userId, async () => {
    const key = `vk:partnerStats:pause:${source}:${args[0]}`;
    if (invalid) throw new VkApiError('Подключите сообщество заново', { vkCode: 15 });
    const state = await readPause(key);
    if (!state || state.until <= Date.now()) {
      try {
        const result = await send<T>(...args);
        if (state) await savePause(key);
        return result;
      } catch (error) {
        if (credential && error instanceof VkApiError && [5, 27].includes(error.vkCode ?? 0)) {
          invalid = true;
          await credential.invalidate();
          throw new VkApiError('Подключите сообщество заново', { vkCode: 15 });
        }
        if (!(error instanceof VkApiError) || error.vkCode !== 9) throw error;
        const level = Math.min((state?.level ?? -1) + 1, delays.length - 1);
        await savePause(key, { level, until: Date.now() + delays[level] });
        console.warn('vk_partner_stats_flood', JSON.stringify({
          userId, groupId: error.groupId ?? null, method: args[0], vkCode: 9, pauseMinutes: delays[level] / 60_000
        }));
      }
    } else {
      vkDiagnostics.record(args[0], 'paused');
    }
    throw new VkApiError('ВКонтакте временно ограничил запросы расширенной статистики', {
      code: 'VK_STATS_PAUSED', status: 429, vkCode: 9
    });
  });
  const request: PartnerStatsRequest = async <T>(...args: Parameters<PartnerStatsRequest>) => {
    if (credential) {
      if (String(args[2].owner_id) !== '-' + credential.groupId) throw new Error('Community owner mismatch');
      args[1] = credential.token;
      args[3] = 'POST';
    }
    const [method, token, params, httpMethod = 'GET'] = args;
    try {
      return await shareVkRead(userId, method, token, { httpMethod, params }, () => queued<T>(...args));
    } catch (error) {
      if (error instanceof VkApiError && error.code === 'VK_STATS_PAUSED') limited = true;
      throw error;
    }
  };
  return { request, get limited() { return limited; } };
}
