import { finishCommunityAuth } from './vkCommunities.js';
import { refreshVkManagement } from '../services/vkManagementService.js';
import { randomBytes } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { env } from '../config/env.js';
import { appReturnUrl, safeReturnPath } from '../services/authReturn.js';
import {
  acquisitionCookieName,
  createSession,
  hasAdMarks,
  getDemoUser,
  removeSession,
  parseAcquisitionCookie,
  recordAdReturn,
  saveVkToken,
  upsertVkUser
} from '../repositories/accountRepository.js';
import { trackActivity } from '../services/activityTracking.js';

type VkTokenResponse = {
  access_token: string;
  expires_in?: number;
  user_id: number;
  scope?: string | number;
  email?: string;
  error?: string;
  error_description?: string;
};

type VkUsersResponse = {
  response?: Array<{
    id: number;
    first_name: string;
    last_name: string;
    photo_200?: string;
  }>;
  error?: {
    error_code: number;
    error_msg: string;
  };
};

type VkImplicitCallbackBody = {
  accessToken?: string;
  expiresIn?: number;
  userId?: number;
  state?: string;
  scope?: string | number;
};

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

const sessionCookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: env.nodeEnv === 'production',
  path: '/'
};

const acquisitionCookie = acquisitionCookieName;
const vkPublishingCookie = 'socstat_vk_publishing';
const oauthReturnCookie = 'socstat_oauth_return';

export const authRouter = Router();

function redirectToLoginWithError(res: Response, error: string, details?: string, returnPath?: string | null) {
  const safePath = safeReturnPath(returnPath);
  const inviteUrl = safePath?.startsWith('/invite/') ? appReturnUrl(safePath, env.authSuccessRedirectUrl) : null;
  const redirectUrl = new URL(inviteUrl ?? env.authSuccessRedirectUrl);
  if (!inviteUrl) {
    redirectUrl.pathname = '/app/login';
    redirectUrl.search = '';
    if (safePath) redirectUrl.searchParams.set('next', safePath);
  }
  redirectUrl.searchParams.set('authError', error);

  if (details) {
    redirectUrl.searchParams.set('details', details);
  }

  res.clearCookie(env.oauthStateCookie, { path: '/' });
  res.clearCookie(vkPublishingCookie, { path: '/' });
  res.clearCookie(oauthReturnCookie, { path: '/' });
  res.redirect(redirectUrl.toString());
}

function readOAuthReturnPath(req: Request, state: string) {
  const raw = req.cookies?.[oauthReturnCookie];
  if (typeof raw !== 'string') return null;
  try {
    const stored = JSON.parse(raw) as { state?: unknown; path?: unknown };
    return stored.state === state ? safeReturnPath(stored.path) : null;
  } catch {
    return null;
  }
}

function startVkAuth(req: Request, res: Response, implicit = false) {
  if (implicit && env.nodeEnv === 'production') {
    res.status(404).json({ success: false, error: 'NOT_FOUND' });
    return;
  }

  const state = randomBytes(24).toString('hex');
  const next = safeReturnPath(req.method === 'POST' ? req.body?.next : req.query.next);
  const cookieOptions = { ...sessionCookieOptions, maxAge: 10 * 60 * 1000 };

  res.clearCookie(vkPublishingCookie, { path: '/' });
  res.cookie(env.oauthStateCookie, state, cookieOptions);
  if (next) {
    // Возврат хранится отдельной cookie, привязанной к OAuth state. Подменить
    // адрес возврата в state нельзя, а внешние адреса отбрасывает safeReturnPath.
    res.cookie(oauthReturnCookie, JSON.stringify({ state, path: next }), cookieOptions);
  } else {
    res.clearCookie(oauthReturnCookie, { path: '/' });
  }

  const authorizeUrl = buildVkAuthorizeUrl({
    responseType: implicit ? 'token' : 'code',
    redirectUrl: implicit ? env.vkImplicitRedirectUrl : env.vkPublicRedirectUrl,
    state
  });

  if (req.method === 'POST') {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: { authorizeUrl } });
    return;
  }
  res.redirect(authorizeUrl);
}

class VkUserFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VkUserFetchError';
  }
}

function normalizeVkScopes(scope: string | number | undefined) {
  if (typeof scope === 'number') {
    return Object.entries(vkPermissionBits)
      .filter(([, bit]) => Boolean(scope & bit))
      .map(([permission]) => permission);
  }

  if (typeof scope === 'string' && scope.trim()) {
    if (/^\d+$/.test(scope)) {
      return normalizeVkScopes(Number(scope));
    }

    return scope
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return [];
}

export function buildVkAuthorizeUrl(options: {
  responseType: 'code' | 'token';
  redirectUrl: string;
  state: string;
  scope?: string;
  revoke?: boolean;
}) {
  const params = new URLSearchParams({
    client_id: env.vkClientId,
    redirect_uri: options.redirectUrl,
    response_type: options.responseType,
    scope: options.scope ?? env.vkAuthScope,
    state: options.state,
    v: '5.131'
  });

  if (options.revoke ?? env.vkForceRevoke) {
    params.set('revoke', '1');
  }

  return `https://oauth.vk.com/authorize?${params.toString()}`;
}

function vkPublishingScope() {
  const scopes = env.vkAuthScope.split(',').map((item) => item.trim()).filter(Boolean);
  if (!scopes.includes('wall')) scopes.push('wall');
  return scopes.join(',');
}

function afterVkPublishingRedirect() {
  const url = new URL(env.authSuccessRedirectUrl);
  url.pathname = '/app/content-plan';
  url.search = '';
  return url.toString();
}

async function fetchVkUser(accessToken: string, userId: number) {
  const usersParams = new URLSearchParams({
    access_token: accessToken,
    user_ids: String(userId),
    fields: 'photo_200',
    v: '5.131'
  });
  const usersResponse = await fetch(`https://api.vk.com/method/users.get?${usersParams.toString()}`);
  const usersPayload = (await usersResponse.json()) as VkUsersResponse;
  const vkUser = usersPayload.response?.[0];

  if (!usersResponse.ok || usersPayload.error || !vkUser) {
    throw new VkUserFetchError(usersPayload.error?.error_msg ?? 'VK_USER_FETCH_FAILED');
  }

  return vkUser;
}

async function createVkSession(options: {
  accessToken: string;
  userId: number;
  expiresIn?: number;
  scope?: string | number;
  acquisitionCookie?: unknown;
}) {
  const vkUser = await fetchVkUser(options.accessToken, options.userId);
  const acquisition = parseAcquisitionCookie(options.acquisitionCookie);
  const { user, isNew } = await upsertVkUser({
    vkId: String(vkUser.id),
    firstName: vkUser.first_name,
    lastName: vkUser.last_name,
    photo: vkUser.photo_200
  }, acquisition);

  // Новому пользователю метки уже записаны как первое касание, старому — как возврат.
  if (!isNew && acquisition && hasAdMarks(acquisition)) {
    void recordAdReturn(user.id, acquisition).catch((error) => console.error('Failed to record ad return', error));
  }

  await saveVkToken({
    userId: user.id,
    accessToken: options.accessToken,
    scopes: normalizeVkScopes(options.scope),
    expiresIn: options.expiresIn
  });

  void refreshVkManagement(user.id).catch(() => console.error('Failed to refresh VK management status'));
  trackActivity({ userId: user.id }, 'login');
  return createSession(user.id);
}

authRouter.get('/vk/start', (_req, res) => {
  startVkAuth(_req, res);
});

authRouter.post('/vk/start', (req, res) => {
  startVkAuth(req, res);
});

authRouter.get('/vk/implicit-start', (req, res) => {
  startVkAuth(req, res, true);
});

authRouter.post('/vk/implicit-start', (req, res) => {
  startVkAuth(req, res, true);
});

authRouter.get('/vk/publishing-start', (_req, res) => {
  const state = randomBytes(24).toString('hex');
  const options = { ...sessionCookieOptions, maxAge: 10 * 60 * 1000 };
  res.cookie(env.oauthStateCookie, state, options);
  res.cookie(vkPublishingCookie, '1', options);
  res.clearCookie(oauthReturnCookie, { path: '/' });
  res.redirect(buildVkAuthorizeUrl({
    responseType: 'code',
    redirectUrl: env.vkPublicRedirectUrl,
    state,
    scope: vkPublishingScope(),
    revoke: true
  }));
});

authRouter.get('/vk/callback', finishCommunityAuth, async (req, res, next) => {
  try {
    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const expectedState = req.cookies?.[env.oauthStateCookie];

    if (!code || !state || !expectedState || state !== expectedState) {
      res.status(400).json({
        success: false,
        error: 'INVALID_OAUTH_STATE',
        message:
          'Не совпала OAuth state cookie. Начните вход с того же адреса фронта, куда VK возвращает callback.',
        details: {
          hasCode: Boolean(code),
          hasState: Boolean(state),
          hasExpectedState: Boolean(expectedState),
          stateMatches: Boolean(state && expectedState && state === expectedState),
          callbackHost: req.headers.host,
          expectedCallbackUrl: env.vkPublicRedirectUrl
        }
      });
      return;
    }

    if (!env.vkClientSecret) {
      res.status(500).json({ success: false, error: 'VK_CLIENT_SECRET_REQUIRED' });
      return;
    }

    const returnPath = readOAuthReturnPath(req, state);

    const tokenParams = new URLSearchParams({
      client_id: env.vkClientId,
      client_secret: env.vkClientSecret,
      redirect_uri: env.vkPublicRedirectUrl,
      code
    });

    const tokenResponse = await fetch(`https://oauth.vk.com/access_token?${tokenParams.toString()}`);
    const tokenPayload = (await tokenResponse.json()) as VkTokenResponse;

    if (!tokenResponse.ok || tokenPayload.error) {
      redirectToLoginWithError(
        res,
        'VK_TOKEN_EXCHANGE_FAILED',
        tokenPayload.error_description ?? tokenPayload.error,
        returnPath
      );
      return;
    }

    const session = await createVkSession({
      accessToken: tokenPayload.access_token,
      userId: tokenPayload.user_id,
      expiresIn: tokenPayload.expires_in,
      scope: tokenPayload.scope,
      acquisitionCookie: req.cookies?.[acquisitionCookie]
    });

    const isPublishing = req.cookies?.[vkPublishingCookie] === '1';
    res.clearCookie(env.oauthStateCookie, { path: '/' });
    res.clearCookie(acquisitionCookie, { path: '/' });
    res.clearCookie(vkPublishingCookie, { path: '/' });
    res.clearCookie(oauthReturnCookie, { path: '/' });
    res.cookie(env.sessionCookie, session.token, {
      ...sessionCookieOptions,
      expires: session.expiresAt
    });
    const returnUrl = isPublishing ? afterVkPublishingRedirect() : appReturnUrl(returnPath ?? '', env.authSuccessRedirectUrl);
    res.redirect(returnUrl ?? env.authSuccessRedirectUrl);
  } catch (error) {
    next(error);
  }
});

authRouter.post('/vk/implicit-callback', async (req, res, next) => {
  try {
    const body = req.body as VkImplicitCallbackBody;
    const expectedState = req.cookies?.[env.oauthStateCookie];

    if (!body.accessToken || !body.userId || !body.state || !expectedState || body.state !== expectedState) {
      res.status(400).json({
        success: false,
        error: 'INVALID_OAUTH_STATE',
        message:
          'Не совпала OAuth state cookie для implicit flow. Начните вход с того же адреса фронта, куда VK возвращает callback.',
        details: {
          hasAccessToken: Boolean(body.accessToken),
          hasUserId: Boolean(body.userId),
          hasState: Boolean(body.state),
          hasExpectedState: Boolean(expectedState),
          stateMatches: Boolean(body.state && expectedState && body.state === expectedState),
          callbackHost: req.headers.host,
          expectedCallbackUrl: env.vkImplicitRedirectUrl
        }
      });
      return;
    }

    const returnPath = readOAuthReturnPath(req, body.state);
    const session = await createVkSession({
      accessToken: body.accessToken,
      userId: body.userId,
      expiresIn: body.expiresIn,
      scope: body.scope,
      acquisitionCookie: req.cookies?.[acquisitionCookie]
    });

    res.clearCookie(env.oauthStateCookie, { path: '/' });
    res.clearCookie(acquisitionCookie, { path: '/' });
    res.clearCookie(oauthReturnCookie, { path: '/' });
    res.cookie(env.sessionCookie, session.token, {
      ...sessionCookieOptions,
      expires: session.expiresAt
    });
    res.json({
      success: true,
      data: { redirectUrl: appReturnUrl(returnPath ?? '', env.authSuccessRedirectUrl) ?? env.authSuccessRedirectUrl }
    });
  } catch (error) {
    if (error instanceof VkUserFetchError) {
      res.status(502).json({
        success: false,
        error: 'VK_USER_FETCH_FAILED',
        details: error.message
      });
      return;
    }

    next(error);
  }
});

authRouter.post('/dev', async (_req, res, next) => {
  try {
    if (env.nodeEnv === 'production') {
      res.status(404).json({ success: false, error: 'NOT_FOUND' });
      return;
    }

    const user = await getDemoUser();
    if (!user) {
      res.status(404).json({ success: false, error: 'DEMO_USER_NOT_FOUND' });
      return;
    }

    const session = await createSession(user.id);
    res.cookie(env.sessionCookie, session.token, {
      ...sessionCookieOptions,
      expires: session.expiresAt
    });
    res.json({ success: true, data: { user } });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    await removeSession(req.cookies?.[env.sessionCookie]);
    res.clearCookie(env.sessionCookie, { path: '/' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});
