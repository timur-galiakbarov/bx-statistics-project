import { partnerStatsForUser } from '../services/partnerStatsPause.js';
import { searchVkGroups } from '../services/vkGroupSearch.js';
import { Router } from 'express';
import { env } from '../config/env.js';
import { requireActiveAccess } from '../middleware/access.js';
import { requireUser } from '../middleware/auth.js';
import { getVkAccessToken, getVkTokenStatus } from '../repositories/accountRepository.js';
import { VkApiError, vkApiRequest } from '../services/vkClient.js';
import { fetchContentStatsByPeriod, fetchGeneralStatsByPeriod, fetchGeneralStatsTotal } from '../services/partnerStatsClient.js';
import { buildVkAuthorizeUrl } from './auth.js';
import { trackActivity } from '../services/activityTracking.js';

export const vkRouter = Router();

const vkPermissionBits = {
  notify: 1,
  friends: 2,
  photos: 4,
  video: 16,
  pages: 128,
  status: 1024,
  notes: 2048,
  messages: 4096,
  wall: 8192,
  ads: 32768,
  offline: 65536,
  docs: 131072,
  groups: 262144,
  notifications: 524288,
  stats: 1048576,
  email: 4194304
};

async function getRequiredVkToken(userId: string) {
  const accessToken = await getVkAccessToken(userId);

  if (!accessToken) {
    throw new VkApiError('VK token is required', {
      status: 409,
      code: 'VK_TOKEN_REQUIRED'
    });
  }

  return accessToken;
}

function toUnixTime(value: unknown) {
  if (typeof value !== 'string' || !value) {
    return undefined;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  return Math.floor(date.getTime() / 1000);
}

function toPositiveInt(value: unknown, fallback: number, max: number) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }

  return Math.min(Math.floor(parsed), max);
}

function decodePermissions(mask: number) {
  return Object.fromEntries(
    Object.entries(vkPermissionBits).map(([permission, bit]) => [permission, Boolean(mask & bit)])
  );
}

function getManualAccessToken(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new VkApiError('VK token is required', {
      status: 400,
      code: 'VK_TOKEN_REQUIRED'
    });
  }

  return value.trim();
}

function formatPermissions(mask: number) {
  return {
    mask,
    permissions: decodePermissions(mask),
    requiredForDashboard: {
      groups: Boolean(mask & vkPermissionBits.groups),
      stats: Boolean(mask & vkPermissionBits.stats),
      wall: Boolean(mask & vkPermissionBits.wall)
    }
  };
}

async function optionalVkDebugRequest<T>(
  warnings: string[],
  label: string,
  request: Promise<T>
) {
  try {
    return await request;
  } catch (error) {
    if (error instanceof VkApiError) {
      warnings.push(`${label}: ${error.message}`);
      return null;
    }

    throw error;
  }
}

vkRouter.get('/permissions', requireUser, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const mask = await vkApiRequest<number>('account.getAppPermissions', accessToken, {});

    res.json({ success: true, data: formatPermissions(mask) });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/token-status', requireUser, async (req, res, next) => {
  try {
    const data = await getVkTokenStatus(req.user!.id);

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.post('/debug/permissions', requireUser, async (req, res, next) => {
  try {
    const accessToken = getManualAccessToken(req.body?.accessToken);
    const mask = await vkApiRequest<number>('account.getAppPermissions', accessToken, {});

    res.json({ success: true, data: formatPermissions(mask) });
  } catch (error) {
    next(error);
  }
});

vkRouter.post('/debug/stats', requireUser, async (req, res, next) => {
  try {
    const accessToken = getManualAccessToken(req.body?.accessToken);
    const groupId = String(req.body?.groupId ?? '').trim();

    if (!groupId) {
      throw new VkApiError('VK group id is required', {
        status: 400,
        code: 'VK_GROUP_ID_REQUIRED'
      });
    }

    const ownerId = Number(groupId);

    if (!Number.isInteger(ownerId) || ownerId <= 0) {
      throw new VkApiError('VK group id is invalid', {
        status: 400,
        code: 'VK_GROUP_ID_INVALID'
      });
    }

    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const twoDaysAgo = new Date(now);
    twoDaysAgo.setDate(now.getDate() - 2);

    const data = await fetchGeneralStatsTotal(accessToken, {
      ownerId,
      unixFrom: Math.floor(twoDaysAgo.getTime() / 1000),
      unixTo: Math.floor(yesterday.getTime() / 1000),
      fields: 'reach,views,subscribe_action,unsubscribe_action'
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/app', requireUser, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const data = await vkApiRequest('apps.get', accessToken, {
      app_id: env.vkClientId,
      app_fields: 'id,title,type,author_id,author_url,screen_name,description'
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/oauth-debug', requireUser, (_req, res) => {
  res.json({
    success: true,
    data: {
      clientId: env.vkClientId,
      scope: env.vkAuthScope,
      forceRevoke: env.vkForceRevoke,
      codeRedirectUrl: env.vkPublicRedirectUrl,
      implicitRedirectUrl: env.vkImplicitRedirectUrl,
      codeAuthorizeUrl: buildVkAuthorizeUrl({
        responseType: 'code',
        redirectUrl: env.vkPublicRedirectUrl,
        state: 'debug-state'
      }),
      implicitAuthorizeUrl: buildVkAuthorizeUrl({
        responseType: 'token',
        redirectUrl: env.vkImplicitRedirectUrl,
        state: 'debug-state'
      }),
      productionLegacyAuthorizeUrl:
        'https://oauth.vk.com/authorize?client_id=5358505&scope=stats,groups,photos,video,offline&redirect_uri=https://socstat.ru/login/getCode.php?site=auth&response_type=token'
    }
  });
});

vkRouter.get('/groups/:groupId/channel-debug', requireUser, requireActiveAccess, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const warnings: string[] = [];
    const groupInfo = await vkApiRequest<Array<{ id: number }>>('groups.getById', accessToken, {
      group_id: req.params.groupId,
      fields:
        'activity,can_post,can_see_all_posts,can_subscribe_posts,counters,description,has_group_channel,is_admin,is_member,is_subscribed,members_count,photo_100,photo_200,screen_name,status,type,wall'
    });
    const resolvedGroupId = groupInfo[0]?.id;

    if (!resolvedGroupId) {
      throw new VkApiError('VK group was not found', {
        status: 404,
        code: 'VK_GROUP_NOT_FOUND'
      });
    }

    const wall = await optionalVkDebugRequest(
      warnings,
      'wall.get',
      vkApiRequest<{ count?: number; items?: Array<{ id: number }> }>('wall.get', accessToken, {
        owner_id: -resolvedGroupId,
        count: toPositiveInt(req.query.count, 20, 100),
        offset: toPositiveInt(req.query.offset, 0, 10000)
      })
    );
    const postIds = wall?.items?.map((post) => post.id).slice(0, 30) ?? [];
    const debugUnixTo = toUnixTime(req.query.dateTo) ?? Math.floor(Date.now() / 1000);
    const debugUnixFrom = toUnixTime(req.query.dateFrom) ?? debugUnixTo - 30 * 86_400;
    const postReach = postIds.length
      ? await optionalVkDebugRequest(
          warnings,
          'partnerStats.getContentStatsByPeriod',
          fetchContentStatsByPeriod(accessToken, {
            ownerId: resolvedGroupId,
            contentType: 'post',
            contentIds: postIds,
            unixFrom: debugUnixFrom,
            unixTo: debugUnixTo
          }, partnerStatsForUser(req.user!.id).request)
        )
      : null;
    const stats = await optionalVkDebugRequest(
      warnings,
      'partnerStats.getGeneralStatsByPeriod',
      fetchGeneralStatsByPeriod(accessToken, {
        ownerId: resolvedGroupId,
        unixFrom: debugUnixFrom,
        unixTo: debugUnixTo
      }, partnerStatsForUser(req.user!.id).request)
    );

    res.json({
      success: true,
      data: {
        groupInfo,
        wall,
        postReach,
        stats,
        warnings
      }
    });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/groups/search', requireUser, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const query = typeof req.query.q === 'string' ? req.query.q : '';

    if (!query.trim()) {
      res.status(400).json({ success: false, error: 'QUERY_REQUIRED' });
      return;
    }

    const data = await searchVkGroups(
      accessToken, query, toPositiveInt(req.query.count, 20, 100), toPositiveInt(req.query.offset, 0, 1000)
    );

    trackActivity(req, 'source_search', { platform: 'vk', label: query });
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/groups/subscriptions', requireUser, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const count = 1000;
    const groupFields = 'members_count,counters,description,is_admin,is_member,is_subscribed,photo_50,photo_100,photo_200,screen_name';
    const managedGroups = await vkApiRequest<{ items: Array<Record<string, unknown> & { id: number }> }>('groups.get', accessToken, {
      extended: 1,
      filter: 'moder',
      fields: groupFields,
      count
    });
    const managedGroupIds = new Set(managedGroups.items.map((group) => String(group.id)));
    let offset = 0;
    let total = 0;
    const items: Array<Record<string, unknown>> = [];

    do {
      const data = await vkApiRequest<{ count: number; items: Array<Record<string, unknown>> }>('groups.get', accessToken, {
        extended: 1,
        fields: groupFields,
        count,
        offset
      });

      total = data.count;
      if (!data.items.length) {
        break;
      }

      items.push(
        ...data.items.map((group) => ({
          ...group,
          is_admin: managedGroupIds.has(String(group.id)) || Boolean(group.is_admin)
        }))
      );
      offset += count;
    } while (items.length < total);

    const listedGroupIds = new Set(items.map((group) => String(group.id)));
    for (const group of managedGroups.items) {
      if (!listedGroupIds.has(String(group.id))) {
        items.push({ ...group, is_admin: true });
      }
    }

    res.json({
      success: true,
      data: {
        count: total,
        items
      }
    });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/groups/:groupId', requireUser, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const data = await vkApiRequest('groups.getById', accessToken, {
      group_id: req.params.groupId,
      fields: 'members_count,counters,description,photo_200,screen_name'
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/groups/:groupId/stats', requireUser, requireActiveAccess, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const unixTo = toUnixTime(req.query.dateTo) ?? Math.floor(Date.now() / 1000);
    const unixFrom = toUnixTime(req.query.dateFrom) ?? unixTo - 7 * 86_400;
    const data = await fetchGeneralStatsByPeriod(accessToken, {
      ownerId: Number(req.params.groupId),
      unixFrom,
      unixTo
    }, partnerStatsForUser(req.user!.id).request);

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/groups/:groupId/wall', requireUser, requireActiveAccess, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const data = await vkApiRequest('wall.get', accessToken, {
      owner_id: `-${req.params.groupId}`,
      offset: toPositiveInt(req.query.offset, 0, 10000),
      count: toPositiveInt(req.query.count, 20, 100)
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/groups/:groupId/photos', requireUser, requireActiveAccess, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const data = await vkApiRequest('photos.getAll', accessToken, {
      owner_id: `-${req.params.groupId}`,
      offset: toPositiveInt(req.query.offset, 0, 10000),
      count: toPositiveInt(req.query.count, 20, 200),
      extended: req.query.extended === '1' ? 1 : undefined,
      no_service_albums: 1
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

vkRouter.get('/groups/:groupId/videos', requireUser, requireActiveAccess, async (req, res, next) => {
  try {
    const accessToken = await getRequiredVkToken(req.user!.id);
    const data = await vkApiRequest('video.get', accessToken, {
      owner_id: `-${req.params.groupId}`,
      offset: toPositiveInt(req.query.offset, 0, 10000),
      count: toPositiveInt(req.query.count, 20, 200),
      extended: req.query.extended === '1' ? 1 : undefined
    });

    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});
