import { contentPlanSharingRouter } from './contentPlanSharing.js';
import { listContentPlanCabinets } from '../services/contentPlanSharing.js';
import { contentPlanUiLabels } from '../models/contentPlanActivity.js';
import { Router, type Request } from 'express';
import { getServerMetrics } from '../services/serverMetrics.js';
import { isValidObjectId } from 'mongoose';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  ackPendingGoals,
  addGroup,
  getActiveAdminUsers,
  getRecentAdminUsers,
  getAdminStat,
  getGroups,
  getNews,
  getPendingGoals,
  reorderGroups,
  removeGroup,
  removeFreeGroups,
  removeSession,
  trackSource,
  untrackSource
} from '../repositories/accountRepository.js';
import { requireAdmin, requireUser } from '../middleware/auth.js';
import { getUserReportPassState } from '../middleware/access.js';
import { getFeatureMode, getFeatureModes, isFeatureEnabledFor, isFeatureKey, isFeatureMode, setFeatureMode } from '../services/featureFlags.js';
import { getNotificationSettings } from './notifications.js';
import { env } from '../config/env.js';
import { subscribeToAccountEvents } from '../services/accountEvents.js';
import { publishAccountUpdated } from '../services/accountEvents.js';
import { ActivityEventModel, type ActivityEventType } from '../models/ActivityEvent.js';
import { UserModel } from '../models/User.js';
import { getVkAccessToken } from '../repositories/accountRepository.js';
import { VkApiError, vkApiRequest } from '../services/vkClient.js';
import { DomainError } from '../errors/domainError.js';
import { ComparisonCollectionModel } from '../models/ComparisonCollection.js';
import { parseVisitId, recordVisitHit, trackActivity } from '../services/activityTracking.js';
import { getAdminActivityFeed, getAdminActivityStats, getAdminUserActivity, mskDayKey } from '../services/activityStatsService.js';
import { getContentPlanLaunchStats } from '../services/contentPlanLaunchStats.js';
import { getAdminDayPlanOfferStats } from '../services/dayPlanOfferStatsService.js';
import { getAdminExport } from '../services/adminExportService.js';
import { SurveyResponseModel, surveyOutcomes, surveyPlaces } from '../models/SurveyResponse.js';
import { getAdminPlacementStats } from '../services/placementStatsService.js';
import { refreshSavedSourceCounts } from '../services/savedSourceService.js';
import { canConnectCommunities } from '../services/vkCommunityAccess.js';
import { communityRouter } from './vkCommunities.js';

export const accountRouter = Router();
accountRouter.use('/vk-communities', requireUser, communityRouter);
accountRouter.use('/content-plan-access', requireUser, contentPlanSharingRouter);

function savedSourceFromBody(body: any, source: 'free' | 'bonus' | 'bookmark' | 'managed') {
  const requestedPlatform = body?.platform ?? body?.group?.platform;
  const platform = requestedPlatform === 'youtube' || requestedPlatform === 'telegram' ? requestedPlatform : 'vk' as const;
  const group = body?.group ?? body;
  const externalId = String(typeof group === 'string' || typeof group === 'number' ? group : group?.externalId ?? group?.id ?? group?.screen_name ?? '').trim();
  if (!externalId) {
    throw new DomainError('Не передан идентификатор источника.', { status: 400, code: 'SOCIAL_SOURCE_ID_REQUIRED' });
  }
  return {
    source,
    platform,
    externalId,
    vkGroupId: externalId,
    name: (typeof group === 'object' ? group?.name ?? group?.title ?? group?.screen_name : undefined) ?? externalId,
    handle: group?.handle ?? group?.screenName ?? group?.screen_name,
    url: group?.url ?? (platform === 'youtube'
      ? `https://www.youtube.com/channel/${externalId}`
      : platform === 'telegram'
        ? `https://t.me/${group?.handle ?? group?.username ?? externalId}`
        : `https://vk.com/${group?.screen_name ?? externalId}`),
    photo: group?.photo ?? group?.photo_100 ?? group?.photo_50,
    membersCount: group?.followersCount ?? group?.membersCount ?? group?.members_count ?? null
  };
}

accountRouter.get('/auth/status', (req, res) => {
  res.json({ success: Boolean(req.user), data: { isAuth: Boolean(req.user) } });
});

accountRouter.get('/me', requireUser, async (req, res, next) => {
  const user = req.user!;
  try {
    const contentPlanMode = await getFeatureMode('contentPlan');
    res.json({
      success: true,
      data: {
        user: {
          id: user.id,
          vkId: user.vkId,
          first_name: user.firstName,
          last_name: user.lastName,
          userFullName: `${user.firstName} ${user.lastName}`,
          photo_200: user.photo,
          activeTo: user.activeTo,
          activeToExact: user.activeToExact,
          trialEndsAt: user.trialEndsAt,
          freeGroupsDisabled: user.freeGroupsDisabled,
          isAdmin: user.isAdmin,
          vkCommunityPilot: canConnectCommunities(user),
          enforceAccessRestrictions: user.enforceAccessRestrictions,
          reportPass: getUserReportPassState(user),
          vkReports: await getNotificationSettings(user),
          placementsEnabled: await isFeatureEnabledFor('placements', user),
          contentPlanEnabled: (await listContentPlanCabinets(user)).length > 0,
          contentPlanMode
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/server-metrics', requireUser, requireAdmin, async (_req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await getServerMetrics() });
  } catch (error) { next(error); }
});

accountRouter.get('/admin/features', requireUser, requireAdmin, async (_req, res, next) => {
  try {
    res.json({ success: true, data: await getFeatureModes() });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/day-plan-offer-stats', requireUser, requireAdmin, async (_req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await getAdminDayPlanOfferStats() });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/admin/features', requireUser, requireAdmin, async (req, res, next) => {
  const { key, mode } = req.body ?? {};
  if (!isFeatureKey(key) || !isFeatureMode(mode)) {
    res.status(400).json({ success: false, error: 'INVALID_FEATURE_FLAG' });
    return;
  }
  try {
    await setFeatureMode(key, mode, req.user!.id);
    res.json({ success: true, data: await getFeatureModes() });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/survey', requireUser, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await isFeatureEnabledFor('survey', req.user!) });
  } catch (error) { next(error); }
});

accountRouter.post('/survey', requireUser, async (req, res, next) => {
  const { submissionId, place, goal, outcome, suggestion = '' } = req.body ?? {};
  if (!req.is('application/json')
    || typeof submissionId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(submissionId)
    || !surveyPlaces.includes(place)
    || !surveyOutcomes.includes(outcome)
    || typeof goal !== 'string' || !goal.trim() || goal.length > 500
    || typeof suggestion !== 'string' || suggestion.length > 1000) {
    res.status(400).json({ success: false, message: 'Проверьте ответы и попробуйте ещё раз.' });
    return;
  }

  try {
    if (!await isFeatureEnabledFor('survey', req.user!)) {
      res.status(403).json({ success: false, message: 'Опрос уже закрыт.' });
      return;
    }

    // Храним случайный ключ отправки для повторных запросов, без привязки к аккаунту или визиту.
    await SurveyResponseModel.updateOne({ _id: submissionId }, {
      $setOnInsert: { place, goal: goal.trim(), outcome, suggestion: suggestion.trim(), day: mskDayKey(new Date()) }
    }, { upsert: true });
    res.json({ success: true, data: null });
  } catch (error) { next(error); }
});

accountRouter.get('/admin/survey', requireUser, requireAdmin, async (req, res, next) => {
  const page = Number(req.query.page ?? 1);
  const place = req.query.place || undefined;
  if (!Number.isSafeInteger(page) || page < 1 || page > 10_000
    || (place !== undefined && place !== 'report' && place !== 'access-ended')) {
    res.status(400).json({ success: false, message: 'Проверьте параметры списка.' });
    return;
  }
  try {
    const pageSize = 50;
    const responses = await SurveyResponseModel.find(place ? { place } : {})
      .sort({ day: -1, _id: -1 }).skip((page - 1) * pageSize).limit(pageSize + 1).lean();
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { responses: responses.slice(0, pageSize), hasMore: responses.length > pageSize } });
  } catch (error) { next(error); }
});

accountRouter.get('/goals', requireUser, async (req, res, next) => {
  try {
    res.json({ success: true, data: await getPendingGoals(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/goals/ack', requireUser, async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.filter((id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id))
      : [];
    await ackPendingGoals(req.user!.id, ids);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/activity', requireUser, async (req, res, next) => {
  const visitId = parseVisitId(req.body?.visitId);
  const type = req.body?.type;

  if (!visitId || (type !== 'page_view' && type !== 'heartbeat')) {
    res.status(400).json({ success: false, error: 'INVALID_ACTIVITY' });
    return;
  }

  try {
    await recordVisitHit({ userId: req.user!.id, visitId, type, path: req.body?.path, userAgent: req.header('user-agent') });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

// События интерфейса, которые не порождают серверного запроса. Метки — из закрытого списка.
const uiEventLabels: Partial<Record<ActivityEventType, readonly string[]>> = {
  ...contentPlanUiLabels,
  competitors_widget: ['open', 'add', 'other', 'expand', 'teaser'],
  preview_unlock: ['banner', 'kpi', 'chart', 'insights', 'posts', 'section', 'period', 'refresh', 'compare', 'posts_page'],
  pdf_report_open: ['vk', 'youtube', 'telegram'],
  pdf_report_print: ['vk', 'youtube', 'telegram'],
  access_lock: ['youtube', 'telegram'],
  vk_report_connect: ['banner', 'dashboard', 'competitors', 'profile'],
  placement_open: ['vk', 'contact', 'message', 'vk_match', 'contact_match', 'message_match'],
  placement_price: ['entered'],
  placement_filter: ['small', 'medium', 'large', 'sells'],
  placement_paywall_click: ['rows', 'limit'],
  day_plan_offer_shown: ['account', 'telegram', 'competitors']
};
accountRouter.post('/ui-event', requireUser, async (req, res, next) => {
  const event = req.body?.event;
  const label = req.body?.label;
  // Object.hasOwn: «constructor» и прочие ключи прототипа не должны проходить проверку.
  if (typeof event !== 'string' || !Object.hasOwn(uiEventLabels, event) || !uiEventLabels[event as ActivityEventType]!.includes(label)) {
    res.status(400).json({ success: false, error: 'INVALID_UI_EVENT' });
    return;
  }
  try {
    if (event === 'day_plan_offer_shown') {
      // Показ предложения не продлевает визит и не считается действием пользователя.
      if (!req.user!.isAdmin) {
        await ActivityEventModel.create({ userId: req.user!.id, type: event, label });
      }
    } else if (event === 'pdf_report_open' || event === 'pdf_report_print') {
      // Для PDF-отчётов в label приходит площадка; храним её в platform,
      // чтобы не дублировать в ленте и удобно группировать в статистике.
      trackActivity(req, event as ActivityEventType, { platform: label });
    } else {
      const passive = (event === 'content_plan_ai_text' || event === 'content_plan_ai_image') && label === 'blocked';
      trackActivity(req, event as ActivityEventType, { label }, !passive);
    }
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/events', requireUser, (req, res) => {
  subscribeToAccountEvents(req.user!.id, res);
});

accountRouter.post('/admin/access-restrictions', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  if (typeof req.body?.enabled !== 'boolean') {
    res.status(400).json({ success: false, error: 'INVALID_ACCESS_RESTRICTIONS_VALUE' });
    return;
  }

  try {
    const user = await UserModel.findByIdAndUpdate(
      req.user!.id,
      { enforceAccessRestrictions: req.body.enabled },
      { new: true }
    );

    if (!user) {
      res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
      return;
    }

    publishAccountUpdated(user.id);
    res.json({ success: true, data: { enforceAccessRestrictions: user.enforceAccessRestrictions } });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/admin/users/:userId/groups/reset', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  try {
    const user = await UserModel.findById(req.params.userId).select({ _id: 1 }).lean();
    if (!user) {
      res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
      return;
    }

    const deletedCount = await removeFreeGroups(req.params.userId);
    publishAccountUpdated(req.params.userId);
    res.json({ success: true, data: { deletedCount } });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/admin/users', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  const vkId = typeof req.body?.vkId === 'string' ? req.body.vkId.trim() : '';
  const firstName = typeof req.body?.firstName === 'string' ? req.body.firstName.trim() : '';
  const lastName = typeof req.body?.lastName === 'string' ? req.body.lastName.trim() : '';
  const activeTo = typeof req.body?.activeTo === 'string' ? new Date(`${req.body.activeTo}T00:00:00.000Z`) : null;

  if (!/^\d+$/.test(vkId) || !firstName || !lastName || !activeTo || Number.isNaN(activeTo.getTime())) {
    res.status(400).json({ success: false, error: 'INVALID_USER_DATA' });
    return;
  }

  try {
    const exists = await UserModel.exists({ vkId });
    if (exists) {
      res.status(409).json({ success: false, error: 'VK_USER_ALREADY_EXISTS' });
      return;
    }

    const createdAt = new Date();
    const user = await UserModel.create({
      vkId,
      firstName,
      lastName,
      activeTo,
      trialEndsAt: activeTo,
      isAdmin: false,
      lastLoginAt: createdAt
    });

    res.status(201).json({
      success: true,
      data: {
        user: {
          id: user.id,
          vkId: user.vkId,
          name: `${user.firstName} ${user.lastName}`,
          hasActiveAccess: activeTo.getTime() >= Date.now(),
          lastLoginAt: createdAt.toISOString(),
          activeTo: activeTo.toISOString().slice(0, 10)
        }
      }
    });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/logout', async (req, res, next) => {
  try {
    await removeSession(req.cookies?.[env.sessionCookie]);
    res.clearCookie(env.sessionCookie, { path: '/' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/news', async (_req, res, next) => {
  try {
    res.json({ success: true, data: await getNews() });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/groups', requireUser, async (req, res, next) => {
  try {
    const groups = await getGroups(req.user!.id);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: groups });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/groups/counts', requireUser, async (req, res, next) => {
  const ids = typeof req.query.ids === 'string' ? req.query.ids.split(',') : [];
  if (!ids.length || ids.length > 12 || !ids.every(id => isValidObjectId(id))) {
    res.status(400).json({ success: false, error: 'INVALID_GROUP_IDS' });
    return;
  }
  try {
    const groups = await getGroups(req.user!.id, undefined, ids);
    const counts = await refreshSavedSourceCounts(req.user!.id, groups);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: counts });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/groups/free', requireUser, async (req, res, next) => {
  try {
    res.json({ success: true, data: await getGroups(req.user!.id, 'free') });
  } catch (error) {
    next(error);
  }
});

function comparisonCollectionFromBody(body: any) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const period = body?.period;
  const purpose: 'comparison' | 'posts' = body?.purpose === 'posts' ? 'posts' : 'comparison';
  const sources = Array.isArray(body?.sources) ? body.sources : [];
  if (!name || name.length > 80 || sources.length < 2 || sources.length > 10 || !sources.every((source: any) =>
    source && ['vk', 'youtube', 'telegram'].includes(source.platform) && typeof source.externalId === 'string' && source.externalId.trim() && typeof source.name === 'string' && source.name.trim()
  )) throw new DomainError('Проверьте название и состав подборки.', { status: 400, code: 'INVALID_COMPARISON_COLLECTION' });
  if (period !== 'week' && period !== 'twoWeek' && period !== 'month') throw new DomainError('Передан некорректный период.', { status: 400, code: 'INVALID_COMPARISON_PERIOD' });
  return { purpose, name, period, sources: sources.map((source: any) => ({ platform: source.platform, externalId: source.externalId.trim(), name: source.name.trim(), handle: typeof source.handle === 'string' ? source.handle : undefined, photo: typeof source.photo === 'string' ? source.photo : undefined, membersCount: typeof source.membersCount === 'number' ? source.membersCount : undefined })) };
}

function comparisonCollectionFilter(userId: string, purposeValue: unknown) {
  if (purposeValue === 'posts') return { userId, purpose: 'posts' as const };
  return { userId, $or: [{ purpose: 'comparison' as const }, { purpose: { $exists: false } }] };
}

function comparisonCollectionData(collection: any) {
  return { id: collection._id.toString(), purpose: collection.purpose ?? 'comparison', name: collection.name, period: collection.period, sources: collection.sources, updatedAt: collection.updatedAt.toISOString() };
}

accountRouter.get('/comparison-collections', requireUser, async (req, res, next) => {
  try {
    const collections = await ComparisonCollectionModel.find(comparisonCollectionFilter(req.user!.id, req.query.purpose)).sort({ updatedAt: -1 }).lean();
    res.json({ success: true, data: collections.map(comparisonCollectionData) });
  } catch (error) { next(error); }
});

accountRouter.post('/comparison-collections', requireUser, async (req, res, next) => {
  try {
    const collection = await ComparisonCollectionModel.create({ userId: req.user!.id, ...comparisonCollectionFromBody(req.body) });
    trackActivity(req, 'collection_saved', { label: collection.purpose ?? 'comparison' });
    res.status(201).json({ success: true, data: comparisonCollectionData(collection) });
  } catch (error) { next(error); }
});

// Тело только с name — переименование; с sources — обновление состава и периода (назначение подборки не меняется).
accountRouter.patch('/comparison-collections/:collectionId', requireUser, async (req, res, next) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 80) {
    res.status(400).json({ success: false, error: 'INVALID_COMPARISON_COLLECTION_NAME' });
    return;
  }
  try {
    const update = req.body?.sources === undefined ? { name } : (({ name: nextName, period, sources }) => ({ name: nextName, period, sources }))(comparisonCollectionFromBody(req.body));
    const collection = await ComparisonCollectionModel.findOneAndUpdate({ _id: req.params.collectionId, ...comparisonCollectionFilter(req.user!.id, req.query.purpose) }, { $set: update }, { new: true });
    if (!collection) { res.status(404).json({ success: false, error: 'COMPARISON_COLLECTION_NOT_FOUND' }); return; }
    res.json({ success: true, data: comparisonCollectionData(collection) });
  } catch (error) { next(error); }
});

accountRouter.delete('/comparison-collections/:collectionId', requireUser, async (req, res, next) => {
  try {
    await ComparisonCollectionModel.deleteOne({ _id: req.params.collectionId, ...comparisonCollectionFilter(req.user!.id, req.query.purpose) });
    res.json({ success: true });
  } catch (error) { next(error); }
});

accountRouter.post('/groups/free', requireUser, async (req, res, next) => {
  try {
    const group = await addGroup(
      req.user!.id,
      savedSourceFromBody(req.body, 'free'),
      {}
    );
    trackActivity(req, 'group_added', { platform: group.platform, label: group.name });

    res.status(201).json({ success: true, data: group, id: group.id });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/groups/bonus', requireUser, async (req, res, next) => {
  try {
    const accessToken = await getVkAccessToken(req.user!.id);
    if (!accessToken) {
      throw new VkApiError('Для проверки участия в сообществе подключите аккаунт ВКонтакте.', {
        status: 409,
        code: 'VK_TOKEN_REQUIRED'
      });
    }

    const isMember = await vkApiRequest<0 | 1>('groups.isMember', accessToken, {
      group_id: env.socstatVkGroupId,
      user_id: req.user!.vkId
    });
    if (!isMember) {
      throw new DomainError('Подпишитесь на сообщество Socstat во ВКонтакте, чтобы добавить второе сообщество.', {
        status: 403,
        code: 'BONUS_GROUP_SUBSCRIPTION_REQUIRED'
      });
    }

    const group = await addGroup(
      req.user!.id,
      savedSourceFromBody(req.body, 'bonus'),
      { allowBonusGroup: true }
    );
    trackActivity(req, 'group_added', { platform: group.platform, label: group.name });

    res.status(201).json({ success: true, data: group, id: group.id });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/groups', requireUser, async (req, res, next) => {
  try {
    const source = req.body?.source;

    if (source !== 'managed' && source !== 'bookmark') {
      res.status(400).json({ success: false, error: 'INVALID_GROUP_SOURCE' });
      return;
    }

    const group = await addGroup(req.user!.id, savedSourceFromBody(req.body, source));
    trackActivity(req, 'group_added', { platform: group.platform, label: group.name });

    res.status(201).json({ success: true, data: group, id: group.id });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/groups/track', requireUser, async (req, res, next) => {
  try {
    const group = await trackSource(req.user!.id, savedSourceFromBody(req.body, 'bookmark'));
    trackActivity(req, 'group_added', { platform: group.platform, label: group.name });
    res.json({ success: true, data: group });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/groups/order', requireUser, async (req, res, next) => {
  if (!Array.isArray(req.body?.groupIds) || !req.body.groupIds.every((id: unknown) => typeof id === 'string')) {
    res.status(400).json({ success: false, error: 'INVALID_GROUP_ORDER' });
    return;
  }

  try {
    await reorderGroups(req.user!.id, req.body.groupIds);
    publishAccountUpdated(req.user!.id);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

accountRouter.post('/groups/:source', requireUser, async (req, res, next) => {
  try {
    const group = await addGroup(req.user!.id, {
      source: req.params.source === 'favorites' ? 'favorite' : 'bookmark',
      vkGroupId: req.body.vkGroupId ?? req.body.group_id ?? req.body.id,
      name: req.body.name ?? req.body.title ?? String(req.body.vkGroupId ?? req.body.id ?? 'Новая группа')
    });

    res.status(201).json({ success: true, data: group });
  } catch (error) {
    next(error);
  }
});

accountRouter.delete('/groups/tracked/:platform/:externalId', requireUser, async (req, res, next) => {
  const platform = req.params.platform;
  if (platform !== 'vk' && platform !== 'youtube' && platform !== 'telegram') {
    res.status(400).json({ success: false, error: 'INVALID_SOURCE_PLATFORM' });
    return;
  }

  try {
    const handle = typeof req.query.handle === 'string' ? req.query.handle : undefined;
    const removed = await untrackSource(req.user!.id, platform, req.params.externalId, handle);
    if (removed) trackActivity(req, 'group_removed');
    res.json({ success: true, data: { isTracked: false, removed } });
  } catch (error) {
    next(error);
  }
});

accountRouter.delete('/groups/:groupId', requireUser, async (req, res, next) => {
  try {
    await removeGroup(req.user!.id, req.params.groupId);
    trackActivity(req, 'group_removed');
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/stat', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  try {
    res.json({ success: true, data: await getAdminStat(req.user!.id) });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/activity/stats', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  try {
    res.json({ success: true, data: await getAdminActivityStats(req.query.days) });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/content-plan/stats', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  try {
    res.json({ success: true, data: await getContentPlanLaunchStats(req.query.days) });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/activity/feed', requireUser, requireAdmin, async (req, res, next) => {
  const { userId } = req.query;
  if (userId !== undefined && (typeof userId !== 'string' || !isValidObjectId(userId))) {
    res.status(400).json({ success: false, error: 'INVALID_USER_ID' });
    return;
  }

  try {
    res.json({ success: true, data: await getAdminActivityFeed(userId) });
  } catch (error) {
    next(error);
  }
});

// Сравниваем хеши, чтобы длина и содержимое токена не утекали по времени ответа.
function hasAdminExportToken(req: Request) {
  const token = req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!env.adminExportToken || !token) return false;
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(token), digest(env.adminExportToken));
}

accountRouter.get('/admin/export', async (req, res, next) => {
  // С заголовком Authorization пускаем только по верному токену, без него — администратора по сессии.
  if (req.header('authorization') ? !hasAdminExportToken(req) : !req.user) {
    res.status(401).json({ success: false, error: 'UNAUTHORIZED' });
    return;
  }
  if (!req.header('authorization') && !req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  try {
    res.json({ success: true, data: await getAdminExport(req.query.days) });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/placements/stats', requireUser, requireAdmin, async (req, res, next) => {
  try {
    res.json({ success: true, data: await getAdminPlacementStats(req.query.days) });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/users/recent', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  try {
    res.json({ success: true, data: await getRecentAdminUsers(300) });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/users/active', requireUser, async (req, res, next) => {
  if (!req.user!.isAdmin) {
    res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return;
  }

  try {
    res.json({ success: true, data: await getActiveAdminUsers(300) });
  } catch (error) {
    next(error);
  }
});

accountRouter.get('/admin/users/:userId/activity', requireUser, requireAdmin, async (req, res, next) => {
  if (!isValidObjectId(req.params.userId)) {
    res.status(400).json({ success: false, error: 'INVALID_USER_ID' });
    return;
  }

  try {
    const activity = await getAdminUserActivity(req.params.userId, req.query.days);
    if (!activity) {
      res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
      return;
    }
    res.json({ success: true, data: activity });
  } catch (error) {
    next(error);
  }
});
