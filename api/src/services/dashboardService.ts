import { partnerStatsForUser } from './partnerStatsPause.js';
import { getGroups, getVkAccessToken } from '../repositories/accountRepository.js';
import { DomainError } from '../errors/domainError.js';
import type { SavedGroup, SocialPlatform } from '../store/types.js';
import { describeVkFailure, isVkStatsUnavailableError, VkApiError, vkApiRequest } from './vkClient.js';
import { fetchGeneralStatsByPeriod, fetchGeneralStatsTotal, type PartnerStatsRequest } from './partnerStatsClient.js';
import { TtlCache } from './ttlCache.js';
import { RedisJsonCache } from './redisJsonCache.js';
import { getYoutubeVideos, resolveYoutubeChannel } from './youtubeClient.js';
import { getTelegramChannelAnalytics } from './telegramClient.js';
import { getSnapshotGrowth } from './snapshotService.js';
import { lockSnapshotGrowth, telegramUsernameFromSource, type SnapshotGrowth } from './snapshotUtils.js';
import { CUSTOM_PERIOD_TOO_LONG_MESSAGE, getAnalyticsPeriod, sumPartnerStatsDays } from './analyticsUtils.js';

type DashboardPeriod = 'today' | 'yesterday' | 'last7days' | 'last30days' | 'last90days' | 'currentMonth' | 'custom';

type VkGroupInfo = {
  id: number;
  name: string;
  screen_name?: string;
  photo_100?: string;
  photo_200?: string;
  members_count?: number;
};

type VkGroupsGetResponse = {
  count: number;
  items: Array<number | VkGroupInfo>;
};

type VkWallResponse = {
  count: number;
  items: Array<{
    date: number;
    likes?: { count?: number };
    reposts?: { count?: number };
    comments?: { count?: number };
  }>;
};

export type DashboardSummaryItem = {
  vkStatsLimited?: boolean;
  statsLimited?: boolean;
  activityUnavailable?: boolean;
  cachedMetricsAt?: string;
  savedGroupId: string;
  source: string;
  platform: SocialPlatform;
  group: {
    id: number | string;
    name: string;
    screenName?: string;
    photo?: string;
  };
  membersCount: number | null;
  isManagedByUser: boolean;
  statsAvailable: boolean | null;
  growth: {
    total: number;
    subscribed: number;
    unsubscribed: number;
  };
  traffic: {
    views: number;
  };
  reach: {
    subscribers: number | null;
    total: number | null;
  };
  activity: {
    likes: number;
    reposts: number;
    comments: number;
  };
  /** Subscriber change from daily snapshots: the only growth source for Telegram, YouTube and VK groups without stats access. */
  snapshotGrowth: SnapshotGrowth | null;
  warnings: string[];
  error: null | {
    code: string;
    message: string;
    vkCode?: number;
  };
};

type DashboardSummaryResult = {
  period: {
    key: DashboardPeriod;
    dateFrom: string;
    dateTo: string;
  };
  groups: DashboardSummaryItem[];
};

const DASHBOARD_SUMMARY_CACHE_TTL_MS = 60 * 60 * 1_000;
// Старые записи могут содержать отказ VK или сумму дневных охватов вместо охвата за период.
const dashboardSummaryCache = new RedisJsonCache<DashboardSummaryResult>('dashboard:summary:v2', DASHBOARD_SUMMARY_CACHE_TTL_MS);
const dashboardSummaryItemCache = new RedisJsonCache<DashboardSummaryItem>('dashboard:summary-item:v2', DASHBOARD_SUMMARY_CACHE_TTL_MS);
const lastVkSummary = new RedisJsonCache<{ at: string; item: DashboardSummaryItem }>('dashboard:last-vk:v1', 24 * DASHBOARD_SUMMARY_CACHE_TTL_MS);
const managedGroupIdsCache = new TtlCache<Set<number>>(DASHBOARD_SUMMARY_CACHE_TTL_MS);
const pendingSummaryItems = new Map<string, Promise<DashboardSummaryItem>>();
const pendingManagedGroupIds = new Map<string, Promise<Set<number>>>();

function getPeriod(period: unknown, dateFromValue?: unknown, dateToValue?: unknown) {
  const now = new Date();
  const value = typeof period === 'string' ? period : 'last7days';
  const normalized: DashboardPeriod = ['today', 'yesterday', 'last7days', 'last30days', 'last90days', 'currentMonth', 'custom'].includes(value)
    ? (value as DashboardPeriod)
    : 'last7days';

  if (normalized === 'custom') {
    // The custom range follows the analytics rules, including the shared length cap.
    try {
      const { dateFrom, dateTo, unixFrom, unixTo } = getAnalyticsPeriod('custom', dateFromValue, dateToValue, now);
      return { key: normalized, dateFrom, dateTo, unixFrom, unixTo };
    } catch (error) {
      const code = error instanceof Error ? error.message : 'INVALID_ANALYTICS_PERIOD';
      throw new DomainError(
        code === 'ANALYTICS_PERIOD_TOO_LONG' ? CUSTOM_PERIOD_TOO_LONG_MESSAGE : 'Укажите корректный период без будущих дат.',
        { status: 400, code }
      );
    }
  }

  const start = new Date(now);
  const end = new Date(now);

  if (normalized === 'today') {
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  }

  if (normalized === 'yesterday') {
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() - 1);
    end.setHours(23, 59, 59, 999);
  }

  if (normalized === 'last7days') {
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  }

  if (normalized === 'last30days' || normalized === 'last90days') {
    start.setDate(start.getDate() - (normalized === 'last30days' ? 29 : 89));
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  }

  if (normalized === 'currentMonth') {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  }

  return {
    key: normalized,
    dateFrom: start,
    dateTo: end,
    unixFrom: Math.floor(start.getTime() / 1000),
    unixTo: Math.floor(end.getTime() / 1000)
  };
}

function formatDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

function sumWallActivity(wall: VkWallResponse, unixFrom: number, unixTo: number) {
  return wall.items
    .filter((post) => post.date >= unixFrom && post.date <= unixTo)
    .reduce(
      (acc, post) => ({
        likes: acc.likes + (post.likes?.count ?? 0),
        reposts: acc.reposts + (post.reposts?.count ?? 0),
        comments: acc.comments + (post.comments?.count ?? 0)
      }),
      { likes: 0, reposts: 0, comments: 0 }
    );
}

function emptySummaryItem(savedGroupId: string, source: string, platform: SocialPlatform, groupId: string, name: string, isManagedByUser: boolean): DashboardSummaryItem {
  return {
    savedGroupId,
    source,
    platform,
    group: {
      id: groupId,
      name
    },
    membersCount: null,
    isManagedByUser,
    statsAvailable: null,
    growth: {
      total: 0,
      subscribed: 0,
      unsubscribed: 0
    },
    traffic: {
      views: 0
    },
    reach: {
      subscribers: null,
      total: null
    },
    activity: {
      likes: 0,
      reposts: 0,
      comments: 0
    },
    snapshotGrowth: null,
    warnings: [],
    error: null
  };
}

async function loadSnapshotGrowth(platform: SocialPlatform, externalId: string | null, period: ReturnType<typeof getPeriod>, currentSubscribers: number | null, includePremiumMetrics: boolean) {
  if (!externalId) return null;
  const growth = await getSnapshotGrowth(platform, externalId, formatDate(period.dateFrom), formatDate(period.dateTo), currentSubscribers).catch(() => null);
  return growth && !includePremiumMetrics ? lockSnapshotGrowth(growth) : growth;
}

function formatPeriod(period: ReturnType<typeof getPeriod>) {
  return {
    key: period.key,
    dateFrom: formatDate(period.dateFrom),
    dateTo: formatDate(period.dateTo)
  };
}

// Dates are part of the key: custom ranges share one period key, and presets shift at midnight.
function getPeriodCacheKey(period: ReturnType<typeof getPeriod>) {
  return `${period.key}:${period.unixFrom}-${period.unixTo}`;
}

function getSummaryItemCacheKey(userId: string, savedGroup: SavedGroup, period: ReturnType<typeof getPeriod>, includePremiumMetrics: boolean) {
  return [userId, getPeriodCacheKey(period), savedGroup.id, savedGroup.platform, savedGroup.externalId, savedGroup.source, includePremiumMetrics ? 'full' : 'basic-v2'].join(':');
}

async function getManagedGroupIds(userId: string, accessToken: string, forceRefresh: boolean) {
  if (!forceRefresh) {
    const cached = managedGroupIdsCache.get(userId);
    if (cached) return cached;
  }

  const pending = pendingManagedGroupIds.get(userId);
  if (pending) return pending;

  const request = vkApiRequest<VkGroupsGetResponse>('groups.get', accessToken, {
    extended: 0,
    filter: 'moder',
    count: 1000
  })
    .then((response) => {
      const ids = new Set(response.items.map((group) => typeof group === 'number' ? group : group.id));
      managedGroupIdsCache.set(userId, ids);
      return ids;
    })
    // Ошибку VK не кешируем: иначе после одного сбоя все источники на час станут «чужими».
    .catch(() => new Set<number>())
    .finally(() => pendingManagedGroupIds.delete(userId));

  pendingManagedGroupIds.set(userId, request);
  return request;
}

/** Дневные интервалы восстанавливают просмотры и подписки, но не уникальный охват за период. */
export async function loadVkDashboardStats(accessToken: string, ownerId: number, period: { unixFrom: number; unixTo: number }, fields: string, request: PartnerStatsRequest = vkApiRequest) {
  try {
    const total = await fetchGeneralStatsTotal(accessToken, { ownerId, unixFrom: period.unixFrom, unixTo: period.unixTo, fields }, request);
    return {
      unavailable: false,
      subscribed: total.owner?.subscribe_action ?? 0,
      unsubscribed: total.owner?.unsubscribe_action ?? 0,
      views: total.owner?.views?.all ?? 0,
      reach: total.owner?.reach?.all ?? null,
      reachSubscribers: total.owner?.reach?.subscribers ?? null
    };
  } catch (error) {
    if (!isVkStatsUnavailableError(error)) throw error;
  }

  // Суммарный охват VK может не отдать, даже когда дневные интервалы доступны. Доступ к статистике
  // от этого не пропадает: пробуем интервалы, прежде чем объявлять данные недоступными.
  try {
    const intervals = await fetchGeneralStatsByPeriod(accessToken, { ownerId, unixFrom: period.unixFrom, unixTo: period.unixTo, fields }, request);
    return { unavailable: false, ...sumPartnerStatsDays(intervals), reach: null, reachSubscribers: null };
  } catch (error) {
    if (!isVkStatsUnavailableError(error)) throw error;
    return { unavailable: true, subscribed: 0, unsubscribed: 0, views: 0, reach: null, reachSubscribers: null };
  }
}

async function buildDashboardSummaryItem(
  userId: string,
  savedGroup: SavedGroup,
  period: ReturnType<typeof getPeriod>,
  accessToken: string | undefined,
  managedGroupIds: Set<number>,
  forceRefresh: boolean,
  includePremiumMetrics: boolean
): Promise<DashboardSummaryItem> {
  const groupId = String(savedGroup.externalId);

  if (savedGroup.platform === 'youtube') {
    const fallback = emptySummaryItem(savedGroup.id, savedGroup.source, 'youtube', groupId, savedGroup.name, false);
    try {
      const channel = await resolveYoutubeChannel(groupId, forceRefresh);
      const videos = await getYoutubeVideos(channel, period.dateFrom, period.dateTo, forceRefresh);
      const snapshotGrowth = await loadSnapshotGrowth('youtube', channel.id, period, channel.followersCount, includePremiumMetrics);
      const likes = videos.reduce((sum, video) => sum + (video.likes ?? 0), 0);
      const comments = videos.reduce((sum, video) => sum + (video.comments ?? 0), 0);
      return {
        ...fallback,
        group: { id: channel.id, name: channel.name, screenName: channel.handle, photo: channel.photo },
        membersCount: channel.followersCount,
        statsAvailable: true,
        traffic: { views: videos.reduce((sum, video) => sum + (video.views ?? 0), 0) },
        activity: includePremiumMetrics ? { likes, reposts: 0, comments } : fallback.activity,
        snapshotGrowth,
        warnings: ['Просмотры и реакции YouTube — текущие накопительные показатели видео, опубликованных в выбранном периоде. Репосты недоступны, прирост подписчиков считается по ежедневным срезам Socstat.']
      };
    } catch (error) {
      return { ...fallback, error: { code: error instanceof Error ? error.name : 'YOUTUBE_DASHBOARD_FAILED', message: error instanceof Error ? error.message : 'Не удалось получить данные YouTube-канала.' } };
    }
  }

  if (savedGroup.platform === 'telegram') {
    const fallback = emptySummaryItem(savedGroup.id, savedGroup.source, 'telegram', groupId, savedGroup.name, false);
    try {
      const analytics = await getTelegramChannelAnalytics(
        savedGroup.handle ?? groupId,
        'custom',
        formatDate(period.dateFrom),
        formatDate(period.dateTo),
        forceRefresh
      );
      const snapshotGrowth = await loadSnapshotGrowth('telegram', telegramUsernameFromSource(savedGroup), period, analytics.channel.subscribers, includePremiumMetrics);
      return {
        ...fallback,
        group: {
          id: analytics.channel.id,
          name: analytics.channel.title,
          screenName: analytics.channel.username,
          photo: analytics.channel.photo
        },
        membersCount: analytics.channel.subscribers,
        statsAvailable: true,
        traffic: { views: analytics.summary.views },
        activity: includePremiumMetrics
          ? { likes: analytics.summary.reactions, reposts: analytics.summary.forwards, comments: analytics.summary.comments }
          : fallback.activity,
        snapshotGrowth,
        warnings: ['Telegram показывает текущие публичные счётчики публикаций. Охват подписчиков недоступен, прирост считается по ежедневным срезам Socstat.']
      };
    } catch (error) {
      return {
        ...fallback,
        error: {
          code: error instanceof Error ? error.name : 'TELEGRAM_DASHBOARD_FAILED',
          message: error instanceof Error ? error.message : 'Не удалось получить данные Telegram-канала.'
        }
      };
    }
  }

  const isManagedByUser = managedGroupIds.has(Number(groupId)) || savedGroup.source === 'managed';
  const fallback = emptySummaryItem(savedGroup.id, savedGroup.source, 'vk', groupId, savedGroup.name, isManagedByUser);

  try {
    let limited = false;
    function onLimit(error: unknown) {
      if (!(error instanceof VkApiError) || ![6, 9].includes(error.vkCode ?? 0)) throw error;
      describeVkFailure(error, userId, true);
      limited = true;
    }
    const groupInfoList: VkGroupInfo[] = await vkApiRequest<VkGroupInfo[]>('groups.getById', accessToken!, {
      group_id: groupId,
      fields: 'members_count,counters,description,photo_100,photo_200,screen_name'
    }).catch(error => {
      onLimit(error);
      return [{ id: Number(groupId), name: savedGroup.name, members_count: savedGroup.membersCount ?? undefined } satisfies VkGroupInfo];
    });
    const groupInfo = groupInfoList[0];

    if (!groupInfo) {
      return { ...fallback, error: { code: 'VK_GROUP_NOT_FOUND', message: 'Группа не найдена.' } };
    }

    const partner = partnerStatsForUser(userId);
    let statsLimited = false;
    let denied = false;
    const request: PartnerStatsRequest = async <T>(...args: Parameters<PartnerStatsRequest>) => {
      try {
        return await partner.request<T>(...args);
      } catch (error) {
        if (error instanceof VkApiError) {
          if (error.vkCode === 6 || error.vkCode === 9) statsLimited = true;
          if (error.vkCode === 7 || error.vkCode === 15) denied = true;
        }
        throw error;
      }
    };
    const stats = await loadVkDashboardStats(
      accessToken!,
      groupInfo.id,
      period,
      includePremiumMetrics ? 'reach,views,subscribe_action,unsubscribe_action' : 'views,subscribe_action,unsubscribe_action',
      request
    ).catch(error => {
      onLimit(error);
      return { unavailable: true, subscribed: 0, unsubscribed: 0, views: 0, reach: null, reachSubscribers: null };
    });
    const statsUnavailable = stats.unavailable;

    const wall = includePremiumMetrics
      ? await vkApiRequest<VkWallResponse>('wall.get', accessToken!, {
          owner_id: -groupInfo.id,
          count: 100,
          offset: 0
        }).catch(error => {
          onLimit(error);
          return null;
        })
      : null;
    const stat = {
      subscribed: stats.subscribed,
      unsubscribed: stats.unsubscribed,
      views: stats.views,
      reach: stats.reach,
      reachSubscribers: stats.reachSubscribers
    };
    const membersCount = groupInfo.members_count ?? savedGroup.membersCount ?? null;
    const snapshotGrowth = statsUnavailable ? await loadSnapshotGrowth('vk', String(groupInfo.id), period, membersCount, includePremiumMetrics) : null;
    const activity = wall ? sumWallActivity(wall, period.unixFrom, period.unixTo) : fallback.activity;

    return {
      savedGroupId: savedGroup.id,
      source: savedGroup.source,
      platform: 'vk',
      group: {
        id: groupInfo.id,
        name: groupInfo.name,
        screenName: groupInfo.screen_name,
        photo: groupInfo.photo_100 ?? groupInfo.photo_200
      },
      membersCount,
      // partnerStats доступны только администраторам, поэтому успешная статистика — надёжный признак
      // своего сообщества, даже если VK не вернул is_admin (каналы, владелец без подписки).
      isManagedByUser: isManagedByUser || !statsUnavailable,
      statsAvailable: !statsUnavailable,
      ...((limited || partner.limited) && { vkStatsLimited: true }),
      ...(statsLimited && !denied ? { statsLimited: true } : {}),
      ...(includePremiumMetrics && !wall && { activityUnavailable: true }),
      growth: {
        total: stat.subscribed - stat.unsubscribed,
        subscribed: stat.subscribed,
        unsubscribed: stat.unsubscribed
      },
      traffic: { views: stat.views },
      reach: includePremiumMetrics ? { subscribers: stat.reachSubscribers, total: stat.reach } : fallback.reach,
      activity,
      snapshotGrowth,
      warnings: statsUnavailable ? ['Статистика группы недоступна в VK.'] : [],
      error: null
    };
  } catch (error) {
    if (error instanceof VkApiError) {
      return { ...fallback, error: describeVkFailure(error, userId, true) };
    }
    return { ...fallback, error: { code: 'DASHBOARD_GROUP_FAILED', message: 'Не удалось получить статистику группы.' } };
  }
}

export function isDashboardSummaryItemCacheable(item: DashboardSummaryItem) {
  return !item.vkStatsLimited && !item.error && item.statsAvailable === true &&
    (item.platform !== 'vk' || (item.reach.total !== null && item.reach.subscribers !== null));
}

// Подставляем только отсутствующие поля. Не переносим из кеша права,
// статус владения, ошибки и свежие показатели других частей строки.
function recoverVkMetrics(item: DashboardSummaryItem, previous: DashboardSummaryItem, at: string) {
  if (!item.vkStatsLimited || item.error || !isDashboardSummaryItemCacheable(previous)) return item;
  const recovered = { ...item };
  if (item.statsLimited && !item.statsAvailable) {
    recovered.traffic = previous.traffic;
    recovered.growth = previous.growth;
    recovered.statsAvailable = true;
    recovered.cachedMetricsAt = at;
  }
  if (item.statsLimited && (item.reach.total === null || item.reach.subscribers === null)) {
    recovered.reach = {
      total: item.reach.total ?? previous.reach.total,
      subscribers: item.reach.subscribers ?? previous.reach.subscribers
    };
    recovered.cachedMetricsAt = at;
  }
  if (item.activityUnavailable) {
    recovered.activity = previous.activity;
    recovered.activityUnavailable = false;
    recovered.cachedMetricsAt = at;
  }
  return recovered;
}

async function loadDashboardSummaryItem(
  userId: string,
  savedGroup: SavedGroup,
  period: ReturnType<typeof getPeriod>,
  accessToken: string | undefined,
  managedGroupIds: Set<number>,
  forceRefresh: boolean,
  includePremiumMetrics: boolean
) {
  const cacheKey = getSummaryItemCacheKey(userId, savedGroup, period, includePremiumMetrics);
  if (!forceRefresh) {
    const cached = await dashboardSummaryItemCache.get(cacheKey);
    if (cached && isDashboardSummaryItemCacheable(cached)) return cached;
  }

  const pendingKey = forceRefresh ? `${cacheKey}:refresh` : cacheKey;
  const pending = pendingSummaryItems.get(pendingKey);
  if (pending) return pending;

  const request = buildDashboardSummaryItem(userId, savedGroup, period, accessToken, managedGroupIds, forceRefresh, includePremiumMetrics)
    .then(async (item) => {
      // Отказ VK и неполную статистику повторяем при следующей загрузке, а не через час.
      if (isDashboardSummaryItemCacheable(item)) {
        await dashboardSummaryItemCache.set(cacheKey, item);
        if (item.platform === 'vk') await lastVkSummary.set(cacheKey, { at: new Date().toISOString(), item });
      } else if (item.vkStatsLimited) {
        const previous = await lastVkSummary.get(cacheKey);
        if (previous) return recoverVkMetrics(item, previous.item, previous.at);
      }
      return item;
    })
    .finally(() => pendingSummaryItems.delete(pendingKey));
  pendingSummaryItems.set(pendingKey, request);
  return request;
}

export async function getDashboardSummaryItem(userId: string, savedGroupId: string, periodValue: unknown, forceRefresh = false, includePremiumMetrics = true, dateFrom?: unknown, dateTo?: unknown): Promise<DashboardSummaryResult> {
  const period = getPeriod(periodValue, dateFrom, dateTo);
  const savedGroup = /^[a-f0-9]{24}$/i.test(savedGroupId)
    ? (await getGroups(userId, undefined, [savedGroupId])).find(group => group.id === savedGroupId && group.isTracked)
    : undefined;
  if (!savedGroup) {
    throw new DomainError('Сообщество не найдено в списке отслеживаемых.', { status: 404, code: 'DASHBOARD_GROUP_NOT_FOUND' });
  }

  const accessToken = savedGroup.platform === 'vk' ? await getVkAccessToken(userId) : undefined;
  if (savedGroup.platform === 'vk' && !accessToken) {
    throw new VkApiError('VK token is required', { status: 409, code: 'VK_TOKEN_REQUIRED' });
  }
  // Ownership changes much less frequently than metrics. Reuse it across per-row refreshes
  // so every next worker does not add another groups.get request to VK.
  const managedGroupIds = accessToken ? await getManagedGroupIds(userId, accessToken, false) : new Set<number>();
  const item = await loadDashboardSummaryItem(userId, savedGroup, period, accessToken, managedGroupIds, forceRefresh, includePremiumMetrics);

  return { period: formatPeriod(period), groups: [item] };
}

export async function getDashboardSummary(userId: string, periodValue: unknown, forceRefresh = false, includePremiumMetrics = true, dateFrom?: unknown, dateTo?: unknown): Promise<DashboardSummaryResult> {
  const period = getPeriod(periodValue, dateFrom, dateTo);
  const groups = (await getGroups(userId)).filter((group) => group.isTracked);
  const cacheKey = [userId, getPeriodCacheKey(period), includePremiumMetrics ? 'full' : 'basic-v2', groups.map((group) => `${group.id}:${group.platform}:${group.externalId}:${group.source}`).join(',')].join(':');

  if (!forceRefresh) {
    const cached = await dashboardSummaryCache.get(cacheKey);
    if (cached && cached.groups.every(isDashboardSummaryItemCacheable)) return cached;
  }

  const hasVkGroups = groups.some((group) => group.platform === 'vk');
  const accessToken = hasVkGroups ? await getVkAccessToken(userId) : undefined;

  if (hasVkGroups && !accessToken) {
    throw new VkApiError('VK token is required', {
      status: 409,
      code: 'VK_TOKEN_REQUIRED'
    });
  }

  const managedGroupIds = accessToken ? await getManagedGroupIds(userId, accessToken, forceRefresh) : new Set<number>();
  const summaryGroups: DashboardSummaryItem[] = [];

  for (const savedGroup of groups) {
    summaryGroups.push(await loadDashboardSummaryItem(userId, savedGroup, period, accessToken, managedGroupIds, forceRefresh, includePremiumMetrics));
  }

  const summary = {
    period: formatPeriod(period),
    groups: summaryGroups
  };
  if (summaryGroups.every(isDashboardSummaryItemCacheable)) await dashboardSummaryCache.set(cacheKey, summary);

  return summary;
}
