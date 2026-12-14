import type { Types } from 'mongoose';
import { ActivityEventModel } from '../models/ActivityEvent.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { UserModel } from '../models/User.js';
import { VisitModel } from '../models/Visit.js';
import { contentPlanEventTypes } from '../models/contentPlanActivity.js';
import { mskDayStart } from './activityStatsService.js';
import { getFeatureMode, type FeatureMode } from './featureFlags.js';

const DAY_MS = 86_400_000;

type EventRow = { userId: Types.ObjectId; type: string; label?: string; platform?: string; createdAt: Date };
type PostRow = {
  userId: Types.ObjectId;
  platform: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  publishedAt?: Date | null;
};
type ChannelRow = { userId: Types.ObjectId; platform: string; status: string; canPost?: boolean; createdAt: Date };
type VisitRow = { userId: Types.ObjectId; entryPath?: string; paths?: string[]; startedAt: Date };

export type ContentPlanLaunchStats = {
  days: number;
  mode: FeatureMode;
  imageMode: FeatureMode;
  rangeStart: string;
  /** Первое событие контент-плана у обычных пользователей. */
  trackingSince: string | null;
  /** Первый пост в базе: история публикаций может быть длиннее истории событий. */
  historySince: string | null;
  eventDays: number;
  preconditions: {
    publishCapableUsers: number;
    usersWithChannels: number;
    connectedChannels: number;
    channelsNeedingAttention: number;
  };
  activation: {
    viewers: number;
    views: number;
    entries: number;
    visits: number;
    editorStarts: number;
    savedUsers: number;
    savedEvents: number;
    saveBlocked: Array<{ label: string; count: number; users: number }>;
    connectionOpens: number;
    connectionSteps: Array<{ label: string; count: number; users: number }>;
    connectionAttempts: number;
    connectionSuccesses: number;
    publishes: number;
    publishResults: Array<{ label: string; count: number; users: number }>;
    aiEvents: number;
  };
  posts: {
    created: number;
    published: number;
    failed: number;
    drafts: number;
    scheduled: number;
    authorsCreated: number;
    authorsPublished: number;
    byPlatform: Array<{ platform: string; published: number; failed: number; drafts: number }>;
    draftsAged: { over7: number; over14: number; over30: number };
    lastPublishedAt: string | null;
    lastSavedAt: string | null;
  };
  channels: {
    connected: number;
    needsAttention: number;
    newInPeriod: number;
    byPlatform: Array<{ platform: string; connected: number; needsAttention: number }>;
  };
  attention: Array<{ kind: 'feature_off' | 'admins_only' | 'channels' | 'no_channels' | 'failed' | 'no_saves' | 'no_connections' | 'save_blocked' | 'no_data'; count: number }>;
};

function countBy<T>(items: T[], getKey: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = getKey(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([label, count]) => ({ label, count }));
}

function usersBy<T>(items: T[], getKey: (item: T) => string) {
  const users = new Map<string, Set<string>>();
  for (const item of items) {
    const key = getKey(item);
    if (!users.has(key)) users.set(key, new Set());
    users.get(key)!.add((item as { userId: Types.ObjectId }).userId.toString());
  }
  return users;
}

function groupEvents(events: EventRow[]) {
  const rows = countBy(events, (event) => event.label ?? '');
  const users = usersBy(events, (event) => event.label ?? '');
  return rows.map((row) => ({ ...row, users: users.get(row.label)?.size ?? 0 }));
}

function uniqueUserCount(events: EventRow[]) {
  return new Set(events.map((event) => event.userId.toString())).size;
}

/**
 * Пульт запуска контент-плана: предусловия публикации, активация до сохранения/подключения,
 * результат из серверных постов и окно покрытия. Не отдаёт тексты постов и секреты.
 */
export async function getContentPlanLaunchStats(requestedDays: unknown, now = new Date()): Promise<ContentPlanLaunchStats> {
  const parsedDays = Number(requestedDays);
  const days = Number.isFinite(parsedDays) ? Math.min(90, Math.max(7, Math.round(parsedDays))) : 30;
  const rangeStart = mskDayStart(now, -(days - 1));
  const tomorrowStart = mskDayStart(now, 1);

  const adminIds = await UserModel.distinct('_id', { isAdmin: true }) as Types.ObjectId[];
  const notAdmin = { $nin: adminIds };

  const [mode, imageMode] = await Promise.all([
    getFeatureMode('contentPlan'),
    getFeatureMode('contentPlanImages')
  ]);

  const [posts, channels, events, visits, firstEvent, publishCapableUsers] = await Promise.all([
    ContentPlanPostModel.find({ userId: notAdmin })
      .select({ userId: 1, platform: 1, status: 1, createdAt: 1, updatedAt: 1, publishedAt: 1 })
      .lean<PostRow[]>(),
    ContentPlanChannelModel.find({ userId: notAdmin })
      .select({ userId: 1, platform: 1, status: 1, canPost: 1, createdAt: 1 })
      .lean<ChannelRow[]>(),
    ActivityEventModel.find({
      createdAt: { $gte: rangeStart, $lt: tomorrowStart },
      userId: notAdmin,
      type: { $in: contentPlanEventTypes }
    }).select({ userId: 1, type: 1, label: 1, platform: 1, createdAt: 1 }).lean<EventRow[]>(),
    VisitModel.find({
      startedAt: { $gte: rangeStart, $lt: tomorrowStart },
      userId: notAdmin,
      $or: [{ entryPath: '/content-plan' }, { paths: '/content-plan' }]
    }).select({ userId: 1, entryPath: 1, paths: 1, startedAt: 1 }).lean<VisitRow[]>(),
    ActivityEventModel.findOne({ type: { $in: contentPlanEventTypes }, userId: notAdmin })
      .sort({ createdAt: 1 }).select({ createdAt: 1 }).lean<{ createdAt: Date } | null>(),
    mode === 'all'
      ? UserModel.countDocuments({ isAdmin: { $ne: true }, activeTo: { $gt: now } })
      : Promise.resolve(0)
  ]);

  const viewEvents = events.filter((event) => event.type === 'content_plan_view');
  const editorEvents = events.filter((event) => event.type === 'content_plan_editor' && event.label === 'new');
  const saveEvents = events.filter((event) => event.type === 'content_plan_post_save');
  const blockedEvents = events.filter((event) => event.type === 'content_plan_save_blocked');
  const channelOpenEvents = events.filter((event) => event.type === 'content_plan_channels' && event.label === 'open');
  const connectionStepEvents = events.filter((event) => event.type === 'content_plan_connection_step');
  const connectionEvents = events.filter((event) => event.type === 'content_plan_connection');
  const publishEvents = events.filter((event) => event.type === 'content_plan_publish');
  const resultEvents = events.filter((event) => event.type === 'content_plan_publish_result');
  const aiEvents = events.filter((event) => event.type.startsWith('content_plan_ai_'));

  const inPeriod = (date?: Date | null) => Boolean(date && date >= rangeStart && date < tomorrowStart);
  const createdPosts = posts.filter((post) => inPeriod(post.createdAt));
  const publishedPosts = posts.filter((post) => inPeriod(post.publishedAt));
  const currentDrafts = posts.filter((post) => post.status === 'draft' && !post.publishedAt);
  const currentFailed = posts.filter((post) => post.status === 'failed');
  const currentScheduled = posts.filter((post) => post.status === 'scheduled');

  const byPlatform = new Map<string, { platform: string; published: number; failed: number; drafts: number }>();
  for (const post of posts) {
    const row = byPlatform.get(post.platform) ?? { platform: post.platform, published: 0, failed: 0, drafts: 0 };
    if (post.publishedAt) row.published += 1;
    if (post.status === 'failed') row.failed += 1;
    if (post.status === 'draft' && !post.publishedAt) row.drafts += 1;
    byPlatform.set(post.platform, row);
  }

  const channelByPlatform = new Map<string, { platform: string; connected: number; needsAttention: number }>();
  for (const channel of channels) {
    const row = channelByPlatform.get(channel.platform) ?? { platform: channel.platform, connected: 0, needsAttention: 0 };
    if (channel.status === 'connected' && channel.canPost !== false) row.connected += 1;
    else row.needsAttention += 1;
    channelByPlatform.set(channel.platform, row);
  }

  const connectedChannels = channels.filter((channel) => channel.status === 'connected' && channel.canPost !== false).length;
  const channelsNeedingAttention = channels.length - connectedChannels;
  const trackingSince = firstEvent?.createdAt ?? null;
  const historySince = posts.reduce<Date | null>((earliest, post) => !earliest || post.createdAt < earliest ? post.createdAt : earliest, null);
  const lastPublishedAt = posts.reduce<Date | null>((latest, post) => post.publishedAt && (!latest || post.publishedAt > latest) ? post.publishedAt : latest, null);
  const lastSavedAt = posts.reduce<Date | null>((latest, post) => !latest || post.updatedAt > latest ? post.updatedAt : latest, null);
  const aged = (daysAgo: number) => currentDrafts.filter((post) => now.getTime() - post.updatedAt.getTime() > daysAgo * DAY_MS).length;
  const eventDays = trackingSince ? Math.min(days, Math.max(1, Math.ceil((now.getTime() - trackingSince.getTime()) / DAY_MS))) : 0;
  const attempts = connectionEvents.filter((event) => event.label?.endsWith('_start'));
  const successes = connectionEvents.filter((event) => event.label?.endsWith('_success'));
  const viewers = uniqueUserCount(viewEvents);
  const editorStarts = uniqueUserCount(editorEvents);
  const savedUsers = uniqueUserCount(saveEvents);
  const connectionOpens = uniqueUserCount(channelOpenEvents);
  const attention: ContentPlanLaunchStats['attention'] = [];

  if (mode === 'off') attention.push({ kind: 'feature_off', count: 0 });
  else if (mode === 'admins') attention.push({ kind: 'admins_only', count: 0 });
  if (mode === 'all' && connectedChannels === 0) attention.push({ kind: 'no_channels', count: publishCapableUsers });
  if (channelsNeedingAttention > 0) attention.push({ kind: 'channels', count: channelsNeedingAttention });
  if (currentFailed.length > 0) attention.push({ kind: 'failed', count: currentFailed.length });
  if (editorStarts > 0 && savedUsers === 0) attention.push({ kind: 'no_saves', count: editorStarts });
  if (connectionOpens > 0 && attempts.length === 0) attention.push({ kind: 'no_connections', count: connectionOpens });
  if (blockedEvents.length > 0) attention.push({ kind: 'save_blocked', count: blockedEvents.length });
  if (mode === 'all' && events.length === 0 && posts.length === 0) attention.push({ kind: 'no_data', count: 0 });

  return {
    days,
    mode,
    imageMode,
    rangeStart: rangeStart.toISOString(),
    trackingSince: trackingSince?.toISOString() ?? null,
    historySince: historySince?.toISOString() ?? null,
    eventDays,
    preconditions: {
      publishCapableUsers,
      usersWithChannels: new Set(channels.map((channel) => channel.userId.toString())).size,
      connectedChannels,
      channelsNeedingAttention
    },
    activation: {
      viewers,
      views: viewEvents.length,
      entries: visits.filter((visit) => visit.entryPath === '/content-plan').length,
      visits: visits.length,
      editorStarts,
      savedUsers,
      savedEvents: saveEvents.length,
      saveBlocked: groupEvents(blockedEvents),
      connectionOpens,
      connectionSteps: groupEvents(connectionStepEvents),
      connectionAttempts: uniqueUserCount(attempts),
      connectionSuccesses: uniqueUserCount(successes),
      publishes: uniqueUserCount(publishEvents),
      publishResults: groupEvents(resultEvents),
      aiEvents: aiEvents.length
    },
    posts: {
      created: createdPosts.length,
      published: publishedPosts.length,
      failed: currentFailed.length,
      drafts: currentDrafts.length,
      scheduled: currentScheduled.length,
      authorsCreated: new Set(createdPosts.map((post) => post.userId.toString())).size,
      authorsPublished: new Set(publishedPosts.map((post) => post.userId.toString())).size,
      byPlatform: [...byPlatform.values()].sort((a, b) => a.platform.localeCompare(b.platform)),
      draftsAged: { over7: aged(7), over14: aged(14), over30: aged(30) },
      lastPublishedAt: lastPublishedAt?.toISOString() ?? null,
      lastSavedAt: lastSavedAt?.toISOString() ?? null
    },
    channels: {
      connected: connectedChannels,
      needsAttention: channelsNeedingAttention,
      newInPeriod: channels.filter((channel) => inPeriod(channel.createdAt)).length,
      byPlatform: [...channelByPlatform.values()].sort((a, b) => a.platform.localeCompare(b.platform))
    },
    attention
  };
}
