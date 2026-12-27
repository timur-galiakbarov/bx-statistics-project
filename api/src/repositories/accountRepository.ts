import type { Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { ActivityEventModel } from '../models/ActivityEvent.js';
import { NewsModel } from '../models/News.js';
import { SavedGroupModel } from '../models/SavedGroup.js';
import { SessionModel } from '../models/Session.js';
import { UserModel } from '../models/User.js';
import { VkTokenModel } from '../models/VkToken.js';
import type { SavedGroup } from '../store/types.js';
import { DomainError } from '../errors/domainError.js';
import { getPaidUserIds } from '../services/paidUsers.js';
import { redactInvitationTokens } from '../services/invitationPrivacy.js';
import { env } from '../config/env.js';
import type { ReportPassRecord } from '../services/reportPass.js';

export const FREE_GROUP_LIMIT = 1;

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sourceIdentityQuery(userId: string, platform: SavedGroup['platform'], externalId: string, handle?: string | null) {
  const clauses: Record<string, unknown>[] = [];

  if (platform === 'vk') {
    clauses.push(
      { platform: 'vk', externalId },
      { platform: 'vk', vkGroupId: externalId },
      { platform: { $exists: false }, vkGroupId: externalId }
    );
  } else {
    clauses.push({ platform, externalId });
  }

  const normalizedHandle = handle?.trim().replace(/^@/, '');
  if (normalizedHandle) {
    const handlePattern = { $regex: `^@?${escapeRegExp(normalizedHandle)}$`, $options: 'i' };
    if (platform === 'vk') {
      clauses.push(
        { platform: 'vk', externalId: handlePattern },
        { platform: 'vk', vkGroupId: handlePattern },
        { platform: 'vk', handle: handlePattern },
        { platform: { $exists: false }, vkGroupId: handlePattern }
      );
    } else {
      clauses.push(
        { platform, externalId: handlePattern },
        { platform, handle: handlePattern }
      );
    }
  }

  return { userId, $or: clauses };
}

type UserDocument = {
  _id: Types.ObjectId;
  vkId?: string;
  firstName: string;
  lastName: string;
  photo?: string;
  activeTo: Date;
  hasExactAccessEnd?: boolean;
  trialEndsAt?: Date;
  freeGroupsDisabled?: boolean;
  isAdmin: boolean;
  enforceAccessRestrictions?: boolean;
  reportPass?: { platform?: string; sourceId?: string; sourceName?: string; usedAt?: Date };
};

type GroupDocument = {
  _id: Types.ObjectId;
  source: SavedGroup['source'];
  isTracked?: boolean;
  trackedSince?: Date | null;
  createdAt?: Date;
  vkGroupId: string;
  platform?: SavedGroup['platform'];
  externalId?: string | null;
  name: string;
  handle?: string | null;
  url?: string | null;
  photo?: string | null;
  membersCount?: number | null;
  sortOrder?: number | null;
};

export type AccountUser = {
  id: string;
  vkId: string;
  firstName: string;
  lastName: string;
  photo?: string;
  activeTo: string;
  activeToExact?: string;
  trialEndsAt?: string;
  freeGroupsDisabled: boolean;
  isAdmin: boolean;
  enforceAccessRestrictions: boolean;
  reportPass?: ReportPassRecord;
};

export type RecentAdminUser = {
  id: string;
  bitrixId?: number;
  vkId?: string;
  name: string;
  hasActiveAccess: boolean;
  registeredAt: string;
  lastLoginAt: string;
  lastActivityAt: string;
  vkManagement?: {
    managesCommunity: boolean | null;
    checkedAt: string | null;
  };
  activeTo: string;
};

export type ActiveAdminUser = RecentAdminUser & {
  hasPaidPayment: boolean;
};

export type AdminActiveUsers = {
  total: number;
  paid: number;
  withoutPayment: number;
  users: ActiveAdminUser[];
};

export function mapUser(user: UserDocument): AccountUser {
  return {
    id: user._id.toString(),
    vkId: user.vkId ?? '',
    firstName: user.firstName,
    lastName: user.lastName,
    photo: user.photo,
    activeTo: user.activeTo.toISOString().slice(0, 10),
    activeToExact: user.hasExactAccessEnd ? user.activeTo.toISOString() : undefined,
    trialEndsAt: user.trialEndsAt?.toISOString() ?? undefined,
    freeGroupsDisabled: Boolean(user.freeGroupsDisabled),
    isAdmin: user.isAdmin,
    enforceAccessRestrictions: Boolean(user.enforceAccessRestrictions),
    reportPass: user.reportPass?.usedAt && user.reportPass.sourceId && (user.reportPass.platform === 'vk' || user.reportPass.platform === 'youtube')
      ? { platform: user.reportPass.platform, sourceId: user.reportPass.sourceId, sourceName: user.reportPass.sourceName ?? '', usedAt: user.reportPass.usedAt.toISOString() }
      : undefined
  };
}

function mapGroup(group: GroupDocument): SavedGroup {
  const platform = group.platform ?? 'vk';
  const externalId = group.externalId ?? group.vkGroupId;
  const isTracked = group.isTracked !== false;
  const trackedSince = isTracked ? group.trackedSince ?? group.createdAt : undefined;
  return {
    id: group._id.toString(),
    source: group.source,
    isTracked,
    trackedSince: trackedSince?.toISOString(),
    vkGroupId: group.vkGroupId,
    platform,
    externalId,
    name: group.name,
    handle: group.handle ?? undefined,
    url: group.url ?? (platform === 'youtube'
      ? `https://www.youtube.com/channel/${externalId}`
      : platform === 'telegram'
        ? `https://t.me/${group.handle ?? externalId}`
        : `https://vk.com/${externalId}`),
    photo: group.photo ?? undefined,
    membersCount: group.membersCount ?? undefined
  };
}

export async function getUserBySession(sessionId?: string) {
  if (!sessionId) {
    return undefined;
  }

  const session = await SessionModel.findOne({
    token: sessionId,
    expiresAt: { $gt: new Date() }
  })
    .populate<{ userId: UserDocument }>('userId')
    .lean();

  if (!session?.userId) {
    return undefined;
  }

  return mapUser(session.userId);
}

export async function getDemoUser() {
  const user = await UserModel.findOne({ vkId: '1' }).lean<UserDocument>();
  return user ? mapUser(user) : undefined;
}

export async function createSession(userId: string) {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 30);

  await SessionModel.create({ userId, token, expiresAt });
  return { token, expiresAt };
}

export async function removeSession(token?: string) {
  if (!token) {
    return;
  }

  await SessionModel.deleteOne({ token });
}

export type Acquisition = {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  rbClickId?: string;
  yclid?: string;
  referrer?: string;
  landingPath?: string;
  firstVisitAt?: Date;
};

export type PendingGoal = {
  id: string;
  goal: string;
  value?: number;
};

export const acquisitionCookieName = 'socstat_utm';

const acquisitionCookieFields: Record<string, keyof Acquisition> = {
  utm_source: 'utmSource',
  utm_medium: 'utmMedium',
  utm_campaign: 'utmCampaign',
  utm_content: 'utmContent',
  utm_term: 'utmTerm',
  rb_clickid: 'rbClickId',
  yclid: 'yclid',
  referrer: 'referrer',
  path: 'landingPath'
};

// Cookie ставит лендинг при первом заходе с метками: JSON с utm_*, rb_clickid, yclid, referrer, path и ts.
export function parseAcquisitionCookie(raw: unknown): Acquisition | undefined {
  if (typeof raw !== 'string' || !raw) {
    return undefined;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return undefined;
  }

  if (!payload || typeof payload !== 'object') {
    return undefined;
  }

  const acquisition: Acquisition = {};
  for (const [cookieKey, field] of Object.entries(acquisitionCookieFields)) {
    const value = (payload as Record<string, unknown>)[cookieKey];
    if (typeof value === 'string' && value.trim()) {
      const normalized = field === 'landingPath' || field === 'referrer'
        ? redactInvitationTokens(value.trim())
        : value.trim();
      (acquisition as Record<string, string>)[field] = normalized.slice(0, 200);
    }
  }

  const ts = Number((payload as Record<string, unknown>).ts);
  if (Number.isFinite(ts) && ts > 0) {
    acquisition.firstVisitAt = new Date(ts);
  }

  return Object.keys(acquisition).length ? acquisition : undefined;
}

// Источник: UTM, иначе клик-ID рекламной сети, иначе домен referrer.
export function acquisitionSource(acquisition?: Acquisition) {
  if (acquisition?.utmSource) return acquisition.utmSource;
  if (acquisition?.rbClickId) return 'vk_ads';
  if (acquisition?.yclid) return 'yandex_direct';
  return acquisition?.referrer;
}

// Рекламным считаем только переход с метками, а не просто внешний referrer.
export function hasAdMarks(acquisition?: Acquisition) {
  return Boolean(acquisition?.utmSource || acquisition?.rbClickId || acquisition?.yclid);
}

export async function recordAdReturn(userId: string, acquisition: Acquisition) {
  const label = [acquisitionSource(acquisition), acquisition.utmCampaign].filter(Boolean).join(' / ');
  // Приложение шлёт несколько запросов разом, и все несут одну cookie: условие по
  // времени захода (ts из cookie) не даёт записать один возврат дважды.
  const result = await UserModel.updateOne(
    acquisition.firstVisitAt
      ? { _id: userId, 'lastAcquisition.firstVisitAt': { $ne: acquisition.firstVisitAt } }
      : { _id: userId },
    { $set: { lastAcquisition: { ...acquisition, at: new Date() } } }
  );
  if (result.modifiedCount === 0) return;
  // Событие пишем напрямую, без trackActivity: возврат не должен считаться действием визита.
  await ActivityEventModel.create({ userId, type: 'ad_return', label: label.slice(0, 120) });
}

export async function getPendingGoals(userId: string): Promise<PendingGoal[]> {
  const user = await UserModel.findById(userId, { pendingGoals: 1 }).lean();
  return (user?.pendingGoals ?? []).map((item) => ({
    id: item._id.toString(),
    goal: item.goal,
    value: item.value ?? undefined
  }));
}

export async function ackPendingGoals(userId: string, goalIds: string[]) {
  await UserModel.updateOne({ _id: userId }, { $pull: { pendingGoals: { _id: { $in: goalIds } } } });
}

export async function upsertVkUser(profile: {
  vkId: string;
  firstName: string;
  lastName: string;
  photo?: string;
}, acquisition?: Acquisition) {
  const isNew = !(await UserModel.exists({ vkId: profile.vkId }));
  const fallbackActiveTo = new Date();
  fallbackActiveTo.setDate(fallbackActiveTo.getDate() + 7);
  const trialEndsAt = new Date(fallbackActiveTo);
  const isAdmin = env.adminVkIds.includes(profile.vkId);

  const user = await UserModel.findOneAndUpdate(
    { vkId: profile.vkId },
    {
      $set: {
        firstName: profile.firstName,
        lastName: profile.lastName,
        photo: profile.photo,
        lastLoginAt: new Date(),
        ...(isAdmin ? { isAdmin: true } : {})
      },
      $setOnInsert: {
        activeTo: fallbackActiveTo,
        trialEndsAt,
        freeGroupsDisabled: true,
        ...(isAdmin ? {} : { isAdmin: false }),
        ...(acquisition ? { acquisition } : {}),
        pendingGoals: [{ goal: 'registration' }]
      }
    },
    { new: true, upsert: true }
  ).lean<UserDocument>();

  return { user: mapUser(user), isNew };
}

export function hasTrialAccess(user: AccountUser | undefined) {
  return Boolean(user?.trialEndsAt && new Date(user.trialEndsAt).getTime() >= Date.now());
}

export async function saveVkToken(options: {
  userId: string;
  accessToken: string;
  scopes: string[];
  expiresIn?: number;
}) {
  const expiresIn = Number(options.expiresIn);
  const expiresAt = Number.isFinite(expiresIn) && expiresIn > 0
    ? new Date(Date.now() + expiresIn * 1000)
    : undefined;

  await VkTokenModel.findOneAndUpdate(
    { userId: options.userId },
    {
      $set: {
        accessToken: options.accessToken,
        scopes: options.scopes,
        ...(expiresAt ? { expiresAt } : {})
      },
      ...(expiresAt ? {} : { $unset: { expiresAt: 1 } })
    },
    { upsert: true }
  );
}

export async function getVkAccessToken(userId: string) {
  const token = await VkTokenModel.findOne({
    userId,
    $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  })
    .sort({ updatedAt: -1 })
    .lean<{ accessToken: string }>();

  return token?.accessToken;
}

export async function getVkTokenStatus(userId: string) {
  const token = await VkTokenModel.findOne({ userId })
    .sort({ updatedAt: -1 })
    .lean<{
      scopes?: string[];
      expiresAt?: Date | null;
      createdAt?: Date;
      updatedAt?: Date;
    }>();
  const now = Date.now();
  const expiresAt = token?.expiresAt;
  const isExpired = Boolean(expiresAt && expiresAt.getTime() <= now);

  return {
    hasToken: Boolean(token),
    isExpired,
    expiresAt: expiresAt?.toISOString() ?? null,
    scopes: token?.scopes ?? [],
    createdAt: token?.createdAt?.toISOString() ?? null,
    updatedAt: token?.updatedAt?.toISOString() ?? null
  };
}

export async function getGroups(userId: string, source?: SavedGroup['source'], ids?: string[]) {
  const query = {
    userId,
    ...(ids && { _id: { $in: ids } }),
    ...(source ? { source } : {})
  };

  const groups = await SavedGroupModel.find(query).sort({ sortOrder: 1, createdAt: 1 }).lean<GroupDocument[]>();
  return groups.map(mapGroup);
}

export async function reorderGroups(userId: string, groupIds: string[]) {
  const trackedGroups = await SavedGroupModel.find({ userId, isTracked: { $ne: false } }).select('_id').lean<{ _id: Types.ObjectId }[]>();
  const trackedGroupIds = trackedGroups.map((group) => group._id.toString());
  const requestedIds = new Set(groupIds);

  if (requestedIds.size !== groupIds.length || requestedIds.size !== trackedGroupIds.length || trackedGroupIds.some((id) => !requestedIds.has(id))) {
    throw new DomainError('Передан некорректный порядок источников.', { status: 400, code: 'INVALID_GROUP_ORDER' });
  }

  await SavedGroupModel.bulkWrite(groupIds.map((id, sortOrder) => ({
    updateOne: { filter: { _id: id, userId }, update: { $set: { sortOrder } } }
  })));
}

export async function addGroup(
  userId: string,
  group: Partial<SavedGroup>,
  options: { allowBonusGroup?: boolean } = {}
) {
  const source = group.source ?? 'free';
  const platform = group.platform ?? 'vk';
  const externalId = group.externalId ?? group.vkGroupId ?? String(group.name ?? 'unknown');
  // Populate the legacy field for old indexes and old deployments reading the collection.
  const vkGroupId = group.vkGroupId ?? externalId;
  const identityQuery: Record<string, unknown> = platform === 'vk'
    ? { userId, source, $or: [{ platform: 'vk', externalId }, { platform: 'vk', vkGroupId }, { platform: { $exists: false }, vkGroupId }] }
    : { userId, source, platform, externalId };

  const existingGroup = await SavedGroupModel.exists(identityQuery as any);
  const trackedIdentityQuery: Record<string, unknown> = platform === 'vk'
    ? { userId, $or: [{ platform: 'vk', externalId }, { platform: 'vk', vkGroupId }, { platform: { $exists: false }, vkGroupId }] }
    : { userId, platform, externalId };
  const isAlreadyTracked = source === 'free' || source === 'bonus'
    ? await SavedGroupModel.exists({ ...trackedIdentityQuery, isTracked: { $ne: false } } as any)
    : false;

  if (!existingGroup && (source === 'free' || source === 'bonus')
    && await UserModel.exists({ _id: userId, freeGroupsDisabled: true })) {
    throw new DomainError('Бесплатные сообщества недоступны. Оформите тариф, чтобы добавить сообщество.', {
      status: 403,
      code: 'FREE_GROUPS_DISABLED'
    });
  }

  if (!existingGroup && source === 'free') {
    const groupsCount = await SavedGroupModel.countDocuments({ userId, source: 'free' });
    if (groupsCount >= FREE_GROUP_LIMIT) {
      throw new DomainError('Можно добавить только одно бесплатное сообщество.', {
        status: 409,
        code: 'FREE_GROUP_LIMIT_REACHED'
      });
    }
  }

  if (!existingGroup && source === 'bonus') {
    const groupsCount = await SavedGroupModel.countDocuments({ userId, source: 'bonus' });
    if (groupsCount >= FREE_GROUP_LIMIT) {
      throw new DomainError('Бонусное сообщество уже добавлено.', {
        status: 409,
        code: 'BONUS_GROUP_LIMIT_REACHED'
      });
    }
    if (!options.allowBonusGroup) {
      throw new DomainError('Второе сообщество доступно после вступления в сообщество Socstat во ВКонтакте.', {
        status: 403,
        code: 'BONUS_GROUP_SUBSCRIPTION_REQUIRED'
      });
    }
  }

  const createdGroup = await SavedGroupModel.findOneAndUpdate(
    identityQuery as any,
    {
      $set: {
        name: group.name ?? externalId ?? 'Новый источник',
        platform,
        externalId,
        vkGroupId,
        handle: group.handle,
        url: group.url,
        photo: group.photo,
        membersCount: group.membersCount
      },
      $setOnInsert: {
        userId,
        source,
        isTracked: !isAlreadyTracked,
        ...(!isAlreadyTracked ? { trackedSince: new Date() } : {})
      }
    },
    { new: true, upsert: true }
  );

  return mapGroup(createdGroup);
}

export async function removeGroup(userId: string, groupId: string) {
  const group = await SavedGroupModel.findOne({ _id: groupId, userId }).select('source');

  if (!group) return;

  if (group.source === 'free' || group.source === 'bonus') {
    await SavedGroupModel.updateOne({ _id: groupId, userId }, { $set: { isTracked: false }, $unset: { trackedSince: 1 } });
    return;
  }

  await SavedGroupModel.deleteOne({ _id: groupId, userId });
}

/** Добавляет источник в отслеживаемые, переиспользуя уже сохранённую запись, если она есть. */
export async function trackSource(userId: string, group: Partial<SavedGroup>) {
  const platform = group.platform ?? 'vk';
  const externalId = String(group.externalId ?? group.vkGroupId ?? group.id ?? group.name ?? '').trim();
  if (!externalId) {
    throw new DomainError('Не передан идентификатор источника.', { status: 400, code: 'SOCIAL_SOURCE_ID_REQUIRED' });
  }

  const identityQuery = sourceIdentityQuery(userId, platform, externalId, group.handle);
  const active = await SavedGroupModel.findOne({ ...identityQuery, isTracked: { $ne: false } }).sort({ createdAt: 1 });
  if (active) return mapGroup(active);

  const existingBookmark = await SavedGroupModel.findOne({ ...identityQuery, source: 'bookmark' }).sort({ createdAt: 1 });
  const existing = existingBookmark
    ?? await SavedGroupModel.findOne({ ...identityQuery, source: { $in: ['free', 'bonus'] } }).sort({ createdAt: 1 });
  const now = new Date();
  const fallbackUrl = platform === 'youtube'
    ? `https://www.youtube.com/channel/${externalId}`
    : platform === 'telegram'
      ? `https://t.me/${group.handle?.replace(/^@/, '') ?? externalId}`
      : `https://vk.com/${group.handle?.replace(/^@/, '') ?? externalId}`;
  const metadata = {
    name: group.name?.trim() || existing?.name || externalId,
    platform,
    externalId,
    vkGroupId: group.vkGroupId ?? externalId,
    handle: group.handle ?? existing?.handle ?? undefined,
    url: group.url ?? existing?.url ?? fallbackUrl,
    photo: group.photo ?? existing?.photo ?? undefined,
    membersCount: group.membersCount ?? existing?.membersCount ?? null
  };

  if (existing) {
    const updated = await SavedGroupModel.findOneAndUpdate(
      { _id: existing._id, userId },
      { $set: { ...metadata, isTracked: true, trackedSince: now } },
      { returnDocument: 'after' }
    );
    return mapGroup(updated!);
  }

  const created = await SavedGroupModel.create({
    userId,
    source: 'bookmark',
    ...metadata,
    isTracked: true,
    trackedSince: now
  });
  return mapGroup(created);
}

/** Снимает отметку отслеживания со всех записей источника, не отзывая бесплатный доступ. */
export async function untrackSource(userId: string, platform: SavedGroup['platform'], externalId: string, handle?: string | null) {
  const tracked = await SavedGroupModel.find({
    ...sourceIdentityQuery(userId, platform, externalId, handle),
    isTracked: { $ne: false }
  }).select('_id source').lean<{ _id: Types.ObjectId; source: SavedGroup['source'] }[]>();
  if (!tracked.length) return 0;

  const preservedIds = tracked
    .filter((group) => group.source === 'free' || group.source === 'bonus')
    .map((group) => group._id);
  const removableIds = tracked
    .filter((group) => group.source !== 'free' && group.source !== 'bonus')
    .map((group) => group._id);

  if (preservedIds.length) {
    await SavedGroupModel.updateMany(
      { userId, _id: { $in: preservedIds } },
      { $set: { isTracked: false }, $unset: { trackedSince: 1 } }
    );
  }
  if (removableIds.length) {
    await SavedGroupModel.deleteMany({ userId, _id: { $in: removableIds } });
  }

  return tracked.length;
}

export async function removeFreeGroups(userId: string) {
  const result = await SavedGroupModel.deleteMany({ userId, source: { $in: ['free', 'bonus'] } });
  return result.deletedCount;
}

export async function getNews() {
  const news = await NewsModel.find({ isVisible: true }).sort({ publishedAt: -1 }).lean();

  return news.map((item) => ({
    id: item._id.toString(),
    title: item.title,
    date: item.publishedAt.toISOString().slice(0, 10),
    body: item.body
  }));
}

export async function getAdminStat(userId: string) {
  const [users, paidUsers, savedGroups] = await Promise.all([
    UserModel.countDocuments(),
    UserModel.countDocuments({ activeTo: { $gt: new Date() } }),
    SavedGroupModel.countDocuments({ userId })
  ]);

  return { users, paidUsers, savedGroups };
}

/**
 * Sorts by the same date the admin table shows: lastActivityAt (see markUserActive)
 * is written only since 2026-09-13, so older accounts fall back to their last login.
 */
export async function getRecentAdminUsers(limit = 300): Promise<RecentAdminUser[]> {
  const users = await UserModel.aggregate<{
    _id: Types.ObjectId;
    legacy?: { bitrixId?: number };
    vkId?: string;
    firstName?: string;
    lastName?: string;
    createdAt: Date;
    lastLoginAt?: Date;
    lastActivityAt?: Date;
    vkManagement?: { status?: string; managesCommunity?: boolean; checkedAt?: Date };
    activeTo: Date;
  }>([
    {
      $match: {
        isAdmin: { $ne: true },
        $or: [
          { lastActivityAt: { $exists: true, $ne: null } },
          { lastLoginAt: { $exists: true, $ne: null } }
        ]
      }
    },
    { $addFields: { seenAt: { $ifNull: ['$lastActivityAt', '$lastLoginAt'] } } },
    { $sort: { seenAt: -1, _id: -1 } },
    { $limit: Math.min(limit, 300) },
    { $project: { legacy: 1, vkId: 1, firstName: 1, lastName: 1, createdAt: 1, lastLoginAt: 1, lastActivityAt: 1, vkManagement: 1, activeTo: 1 } }
  ]);

  const now = new Date();

  return users.map((user) => ({
    id: user._id.toString(),
    bitrixId: user.legacy?.bitrixId,
    vkId: user.vkId,
    name: [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Без имени',
    hasActiveAccess: user.activeTo > now,
    registeredAt: user.createdAt.toISOString(),
    lastLoginAt: (user.lastLoginAt ?? user.lastActivityAt ?? user.createdAt).toISOString(),
    lastActivityAt: (user.lastActivityAt ?? user.lastLoginAt ?? user.createdAt).toISOString(),
    vkManagement: {
      managesCommunity: user.vkManagement?.status === 'checked' ? user.vkManagement.managesCommunity ?? null : null,
      checkedAt: user.vkManagement?.checkedAt?.toISOString() ?? null
    },
    activeTo: user.activeTo.toISOString().slice(0, 10)
  }));
}

/**
 * Returns accounts whose paid access has not expired yet. Unlike the recent
 * activity list, this includes users even if they have not visited lately.
 */
export async function getActiveAdminUsers(limit = 300): Promise<AdminActiveUsers> {
  const now = new Date();
  const activeAccessQuery = { activeTo: { $gt: now } };
  const [users, activeUserRecords] = await Promise.all([
    UserModel.find(activeAccessQuery)
      .sort({ activeTo: 1, lastActivityAt: -1, lastLoginAt: -1 })
      .limit(Math.min(limit, 300))
      .select({ legacy: 1, vkId: 1, firstName: 1, lastName: 1, createdAt: 1, lastLoginAt: 1, lastActivityAt: 1, vkManagement: 1, activeTo: 1 })
      .lean<
        Array<{
          _id: Types.ObjectId;
          legacy?: { bitrixId?: number };
          vkId?: string;
          firstName?: string;
          lastName?: string;
          createdAt: Date;
          lastLoginAt?: Date;
          lastActivityAt?: Date;
          vkManagement?: { status?: string; managesCommunity?: boolean; checkedAt?: Date };
          activeTo: Date;
        }>
      >(),
    UserModel.find(activeAccessQuery).select({ _id: 1 }).lean<Array<{ _id: Types.ObjectId }>>()
  ]);
  const activeUserIds = activeUserRecords.map((user) => user._id);
  const paidUserIdSet = await getPaidUserIds(activeUserIds);

  return {
    total: activeUserIds.length,
    paid: paidUserIdSet.size,
    withoutPayment: activeUserIds.length - paidUserIdSet.size,
    users: users.map((user) => ({
      id: user._id.toString(),
      bitrixId: user.legacy?.bitrixId,
      vkId: user.vkId,
      name: [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Без имени',
      hasActiveAccess: true,
      hasPaidPayment: paidUserIdSet.has(user._id.toString()),
      registeredAt: user.createdAt.toISOString(),
      lastLoginAt: (user.lastLoginAt ?? user.lastActivityAt ?? user.createdAt).toISOString(),
      lastActivityAt: (user.lastActivityAt ?? user.lastLoginAt ?? user.createdAt).toISOString(),
      vkManagement: {
        managesCommunity: user.vkManagement?.status === 'checked' ? user.vkManagement.managesCommunity ?? null : null,
        checkedAt: user.vkManagement?.checkedAt?.toISOString() ?? null
      },
      activeTo: user.activeTo.toISOString().slice(0, 10)
    }))
  };
}
