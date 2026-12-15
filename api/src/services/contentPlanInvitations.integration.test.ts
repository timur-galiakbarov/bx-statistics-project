import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type ErrorRequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import mongoose, { Types } from 'mongoose';
import { env } from '../config/env.js';
import { attachUser, requireUser } from '../middleware/auth.js';
import { ContentPlanInvitationModel } from '../models/ContentPlanInvitation.js';
import { ContentPlanMemberModel } from '../models/ContentPlanMember.js';
import { FeatureFlagModel } from '../models/FeatureFlag.js';
import { SessionModel } from '../models/Session.js';
import { UserModel } from '../models/User.js';
import { mapUser } from '../repositories/accountRepository.js';
import { authRouter } from '../routes/auth.js';
import { contentPlanInvitationsRouter } from '../routes/contentPlanInvitations.js';
import { contentPlanSharingRouter } from '../routes/contentPlanSharing.js';
import { DomainError } from '../errors/domainError.js';
import { listContentPlanCabinets } from './contentPlanSharing.js';
import { setFeatureMode } from './featureFlags.js';
import { hashInvitationToken } from './contentPlanInvitations.js';

const TEST_MONGO_URI = process.env.CONTENT_PLAN_INVITATION_TEST_MONGO_URI;

type AppUser = {
  user: { _id: Types.ObjectId; firstName: string; lastName: string; isAdmin: boolean };
  cookie: string;
};

async function connectTestDatabase(name: string) {
  const uri = new URL(TEST_MONGO_URI!);
  const dbName = `socstat_invitation_test_${name}_${new Types.ObjectId().toString()}`;
  await mongoose.connect(uri.href, { dbName });
  await Promise.all([
    ContentPlanInvitationModel.init(),
    ContentPlanMemberModel.init(),
    FeatureFlagModel.init(),
    SessionModel.init(),
    UserModel.init()
  ]);
}

async function createUser(vkId: string, firstName: string, lastName: string, isAdmin = false): Promise<AppUser> {
  const user = await UserModel.create({
    vkId,
    firstName,
    lastName,
    activeTo: new Date('2099-01-01'),
    isAdmin,
    enforceAccessRestrictions: true
  });
  const token = randomBytes(18).toString('hex');
  await SessionModel.create({ userId: user._id, token, expiresAt: new Date('2099-01-01') });
  return { user, cookie: `${env.sessionCookie}=${token}` };
}

function createInvitationApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(attachUser);
  app.use('/api/account/content-plan-access', requireUser, contentPlanSharingRouter);
  app.use('/api/content-plan-invitations', contentPlanInvitationsRouter);
  app.use(((error, _req, res, _next) => res.status(error instanceof DomainError ? error.status : 500).json({
    success: false,
    code: error instanceof DomainError ? error.code : 'INTERNAL_SERVER_ERROR',
    message: error instanceof DomainError ? error.message : 'Internal error'
  })) as ErrorRequestHandler);
  return app;
}

function setCookies(response: Response) {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return headers.getSetCookie?.() ?? (headers.get('set-cookie') ? [headers.get('set-cookie')!] : []);
}

test('приглашения: права, срок, отзыв, повтор, гонки и недоступность владельца', {
  skip: !TEST_MONGO_URI
}, async (t) => {
  await connectTestDatabase('access');
  t.after(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });

  const app = createInvitationApp();
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const localFetch = globalThis.fetch;
  const call = async (path: string, method = 'GET', cookie?: string, body?: unknown) => {
    const response = await localFetch(base + path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json = await response.json().catch(() => null) as { data?: any; code?: string; message?: string } | null;
    return { status: response.status, data: json?.data, json };
  };

  const owner = await createUser('900001', 'Анна', 'Морозова', true);
  await setFeatureMode('contentPlan', 'all', String(owner.user._id));
  const newUser = await createUser('900002', 'Иван', 'Петров');
  const existing = await createUser('900003', 'Мария', 'Соколова');
  const other = await createUser('900004', 'Павел', 'Орлов');
  const partial = await createUser('900005', 'Ольга', 'Лебедева');
  const repeat = await createUser('900006', 'Сергей', 'Волков');
  const raceA = await createUser('900007', 'Алексей', 'Зайцев');
  const raceB = await createUser('900008', 'Дарья', 'Медведева');

  const createInvite = async () => {
    const response = await call('/api/account/content-plan-access/invitations', 'POST', owner.cookie);
    assert.equal(response.status, 200);
    const url = new URL(response.data.url);
    const token = url.pathname.split('/').pop()!;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(response.data.message.includes(url.toString()));
    assert.ok(Math.abs(new Date(response.data.expiresAt).getTime() - Date.now() - 7 * 86_400_000) < 60_000);
    const stored = await ContentPlanInvitationModel.findById(response.data.id).lean();
    assert.ok(stored);
    assert.notEqual(stored.tokenHash, token);
    assert.equal(stored.tokenHash, hashInvitationToken(token));
    return { token, id: response.data.id as string, url: url.toString() };
  };
  const preview = (token: string, cookie?: string) => call('/api/content-plan-invitations/' + token, 'GET', cookie);
  const accept = (token: string, cookie: string) => call('/api/content-plan-invitations/' + token + '/accept', 'POST', cookie);
  const memberCount = () => ContentPlanMemberModel.countDocuments({ ownerId: owner.user._id });

  const first = await createInvite();
  const pendingList = await call('/api/account/content-plan-access', 'GET', owner.cookie);
  assert.equal(pendingList.status, 200);
  assert.ok(pendingList.data.invitations.some((item: any) => item.id === first.id));

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const publicPreview = await preview(first.token);
    assert.equal(publicPreview.status, 200);
    assert.equal(publicPreview.data.status, 'pending');
    assert.equal(publicPreview.data.inviter.name, 'Анна Морозова');
    assert.equal(publicPreview.data.role, 'editor');
    assert.equal(publicPreview.data.viewer, null);
    assert.equal(publicPreview.data.canAccept, false);
  }
  assert.equal(await memberCount(), 0, 'Просмотр ссылки не добавляет участника');
  assert.equal((await ContentPlanInvitationModel.findById(first.id).lean())?.acceptedAt, null);

  const authedPreview = await preview(first.token, newUser.cookie);
  assert.equal(authedPreview.data.status, 'pending');
  assert.equal(authedPreview.data.viewer.name, 'Иван Петров');
  assert.equal(authedPreview.data.canAccept, true);
  assert.equal((await accept(first.token, newUser.cookie)).status, 200);
  assert.equal(await memberCount(), 1);
  assert.equal((await accept(first.token, newUser.cookie)).status, 200, 'Повтор того же человека идемпотентен');
  assert.equal(await memberCount(), 1, 'Повтор не создаёт второго участника');
  assert.equal((await accept(first.token, other.cookie)).status, 409, 'Ссылка не достаётся другому человеку');
  assert.equal((await preview(first.token, other.cookie)).data.status, 'used');
  assert.equal((await preview(first.token, newUser.cookie)).data.status, 'accepted');
  assert.equal((await preview(first.token, newUser.cookie)).data.canOpenCabinet, true);
  const approvedList = await call('/api/account/content-plan-access', 'GET', owner.cookie);
  assert.equal(approvedList.data.invitations.some((item: any) => item.id === first.id), false);
  assert.equal(approvedList.data.members.some((item: any) => item.id === String(newUser.user._id)), true);
  const cabinets = await listContentPlanCabinets(mapUser(await UserModel.findById(newUser.user._id).lean() as any));
  assert.equal(cabinets.some((cabinet) => cabinet.id === String(owner.user._id) && cabinet.role === 'editor'), true);
  assert.equal(cabinets.some((cabinet) => cabinet.id === String(newUser.user._id) && cabinet.role === 'owner'), true, 'Личный кабинет остаётся отдельным');
  assert.equal((await call('/api/account/content-plan-access/invitations', 'POST', newUser.cookie)).status, 403);

  const alreadyMember = await call('/api/account/content-plan-access/members', 'POST', owner.cookie, { id: String(existing.user._id) });
  assert.equal(alreadyMember.status, 200);
  const second = await createInvite();
  const beforeExisting = await memberCount();
  assert.equal((await accept(second.token, existing.cookie)).status, 200);
  assert.equal(await memberCount(), beforeExisting, 'Добавление по ID и приглашение не создают дубликат');
  assert.equal((await preview(second.token, existing.cookie)).data.canOpenCabinet, true);

  const expired = await createInvite();
  await ContentPlanInvitationModel.updateOne({ _id: expired.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await preview(expired.token)).data.status, 'expired');
  assert.equal((await accept(expired.token, other.cookie)).status, 410);
  assert.equal(await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: other.user._id }), null);
  assert.equal((await call('/api/account/content-plan-access', 'GET', owner.cookie)).data.invitations.some((item: any) => item.id === expired.id), false);

  const revoked = await createInvite();
  assert.equal((await call('/api/account/content-plan-access/invitations/' + revoked.id, 'DELETE', owner.cookie)).status, 200);
  assert.equal((await preview(revoked.token)).data.status, 'revoked');
  assert.equal((await accept(revoked.token, other.cookie)).status, 410);
  assert.equal((await call('/api/account/content-plan-access', 'GET', owner.cookie)).data.invitations.some((item: any) => item.id === revoked.id), false);

  const unavailable = await createInvite();
  await UserModel.updateOne({ _id: owner.user._id }, { $set: { isActive: false } });
  assert.equal((await preview(unavailable.token)).data.status, 'unavailable');
  assert.equal((await accept(unavailable.token, other.cookie)).status, 409);
  assert.equal(await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: other.user._id }), null);
  await UserModel.updateOne({ _id: owner.user._id }, { $set: { isActive: true } });

  const own = await createInvite();
  assert.equal((await preview(own.token, owner.cookie)).data.status, 'self');
  assert.equal((await accept(own.token, owner.cookie)).status, 400);

  const invalid = 'a'.repeat(43);
  assert.equal((await preview(invalid)).status, 404);
  assert.equal((await accept(invalid, other.cookie)).status, 404);

  const revokedAccess = await createInvite();
  assert.equal((await accept(revokedAccess.token, other.cookie)).status, 200);
  assert.ok(await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: other.user._id }));
  assert.equal((await call('/api/account/content-plan-access/members/' + other.user._id, 'DELETE', owner.cookie)).status, 200);
  assert.ok((await ContentPlanInvitationModel.findById(revokedAccess.id).lean())?.accessRevokedAt);
  const afterRevoke = await preview(revokedAccess.token, other.cookie);
  assert.equal(afterRevoke.data.status, 'accepted');
  assert.equal(afterRevoke.data.accessActive, false);
  assert.equal(afterRevoke.data.canOpenCabinet, false);
  assert.equal((await accept(revokedAccess.token, other.cookie)).status, 409);
  assert.equal(await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: other.user._id }), null, 'Отозванный доступ не восстанавливается');

  const partialInvite = await createInvite();
  await ContentPlanInvitationModel.updateOne({ _id: partialInvite.id }, {
    $set: { acceptedAt: new Date(), acceptedById: partial.user._id, grantedAt: null, accessRevokedAt: null }
  });
  assert.equal((await accept(partialInvite.token, partial.cookie)).status, 200, 'Незавершённое принятие можно безопасно повторить');
  assert.ok(await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: partial.user._id }));

  const race = await createInvite();
  const beforeRace = await memberCount();
  const raceResults = await Promise.all([accept(race.token, raceA.cookie), accept(race.token, raceB.cookie)]);
  assert.deepEqual(raceResults.map((result) => result.status).sort(), [200, 409]);
  assert.equal(await memberCount(), beforeRace + 1);
  assert.equal((await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: raceA.user._id })) !== null
    || (await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: raceB.user._id })) !== null, true);
  assert.equal((await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: raceA.user._id })) !== null
    && (await ContentPlanMemberModel.exists({ ownerId: owner.user._id, memberId: raceB.user._id })) !== null, false);

  const repeated = await createInvite();
  const beforeRepeat = await memberCount();
  const repeatResults = await Promise.all([accept(repeated.token, repeat.cookie), accept(repeated.token, repeat.cookie)]);
  assert.deepEqual(repeatResults.map((result) => result.status), [200, 200]);
  assert.equal(await memberCount(), beforeRepeat + 1);
  assert.equal(await ContentPlanMemberModel.countDocuments({ ownerId: owner.user._id, memberId: repeat.user._id }), 1);
});

test('возврат после VK: основной и implicit поток сохраняют приглашение и проверяют state', {
  skip: !TEST_MONGO_URI
}, async (t) => {
  await connectTestDatabase('auth');
  const originalFetch = globalThis.fetch;
  const originalEnv = {
    authSuccessRedirectUrl: env.authSuccessRedirectUrl,
    nodeEnv: env.nodeEnv,
    vkClientSecret: env.vkClientSecret
  };
  env.authSuccessRedirectUrl = 'http://127.0.0.1:5999/app/dashboard';
  env.nodeEnv = 'development';
  env.vkClientSecret = 'test-secret';
  let vkUser = { id: 777001, first_name: 'Новый', last_name: 'Пользователь', photo_200: '' };
  let failTokenExchange = false;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith('https://oauth.vk.com/access_token')) {
      if (failTokenExchange) return Response.json({ error: 'invalid_grant', error_description: 'Code expired' });
      return Response.json({ access_token: 'vk-test-token', user_id: vkUser.id, expires_in: 0, scope: 'groups,offline' });
    }
    if (url.startsWith('https://api.vk.com/method/users.get')) return Response.json({ response: [vkUser] });
    if (url.startsWith('https://api.vk.com/method/')) return Response.json({ response: { count: 0, items: [] } });
    return originalFetch(input, init);
  };

  t.after(async () => {
    globalThis.fetch = originalFetch;
    env.authSuccessRedirectUrl = originalEnv.authSuccessRedirectUrl;
    env.nodeEnv = originalEnv.nodeEnv;
    env.vkClientSecret = originalEnv.vkClientSecret;
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(attachUser);
  app.use('/api/account/content-plan-access', requireUser, contentPlanSharingRouter);
  app.use('/api/content-plan-invitations', contentPlanInvitationsRouter);
  app.use('/api/auth', authRouter);
  app.use(((error, _req, res, _next) => res.status(error instanceof DomainError ? error.status : 500).json({
    success: false,
    code: error instanceof DomainError ? error.code : 'INTERNAL_SERVER_ERROR'
  })) as ErrorRequestHandler);
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, method = 'GET', cookie?: string, body?: unknown) => {
    const response = await originalFetch(base + path, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const json = await response.json().catch(() => null) as { data?: any } | null;
    return { status: response.status, data: json?.data, response };
  };
  const cookieHeader = (response: Response) => {
    const cookies = new Map<string, string>();
    for (const value of setCookies(response)) {
      const pair = value.split(';')[0];
      cookies.set(pair.slice(0, pair.indexOf('=')), pair);
    }
    return [...cookies.values()].join('; ');
  };
  const stateFrom = (url: string) => new URL(url).searchParams.get('state')!;
  const inviteUrlFor = (token: string) => `http://127.0.0.1:5999/app/invite/${token}`;

  const owner = await createUser('777000', 'Анна', 'Морозова', true);
  await setFeatureMode('contentPlan', 'all', String(owner.user._id));
  const createdInvite = await call('/api/account/content-plan-access/invitations', 'POST', owner.cookie);
  assert.equal(createdInvite.status, 200);
  const inviteToken = new URL(createdInvite.data.url).pathname.split('/').pop()!;
  const invitePath = `/invite/${inviteToken}`;

  const start = await fetch(base + '/api/auth/vk/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ next: invitePath })
  });
  assert.equal(start.status, 200);
  const startData = await start.json() as { data: { authorizeUrl: string } };
  const state = stateFrom(startData.data.authorizeUrl);
  assert.equal(startData.data.authorizeUrl.includes(inviteToken), false, 'Токен не попадает в адрес VK');
  const stateCookie = cookieHeader(start);
  assert.match(stateCookie, new RegExp(`${env.oauthStateCookie}=`));

  const callback = await originalFetch(base + `/api/auth/vk/callback?code=test-code&state=${state}`, {
    redirect: 'manual',
    headers: { Cookie: stateCookie }
  });
  assert.equal(callback.status, 302);
  assert.equal(callback.headers.get('location'), inviteUrlFor(inviteToken), 'После входа возвращаем не на дашборд');
  const newUser = await UserModel.findOne({ vkId: String(vkUser.id) }).lean();
  assert.ok(newUser, 'Новый пользователь создаётся при входе через VK');
  assert.equal(newUser.isAdmin, false);
  assert.equal(await UserModel.countDocuments({ vkId: String(vkUser.id) }), 1);
  const sessionCookie = setCookies(callback).map((value) => value.split(';')[0]).find((value) => value.startsWith(env.sessionCookie + '='));
  assert.ok(sessionCookie);

  const previewAfterLogin = await call('/api/content-plan-invitations/' + inviteToken, 'GET', sessionCookie);
  assert.equal(previewAfterLogin.status, 200);
  assert.equal(previewAfterLogin.data.status, 'pending');
  assert.equal(previewAfterLogin.data.viewer.name, 'Новый Пользователь');
  assert.equal(previewAfterLogin.data.canAccept, true, 'Вход не расходует приглашение');

  const badState = await originalFetch(base + `/api/auth/vk/callback?code=test-code&state=wrong`, {
    headers: { Cookie: stateCookie }
  });
  assert.equal(badState.status, 400, 'OAuth state обязателен');

  await UserModel.create({ vkId: '777002', firstName: 'Старый', lastName: 'Пользователь', activeTo: new Date('2099-01-01') });
  vkUser = { id: 777002, first_name: 'Старый', last_name: 'Пользователь', photo_200: '' };
  const existingStart = await fetch(base + '/api/auth/vk/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ next: invitePath })
  });
  const existingState = stateFrom((await existingStart.json() as { data: { authorizeUrl: string } }).data.authorizeUrl);
  const existingCallback = await originalFetch(base + `/api/auth/vk/callback?code=test-code&state=${existingState}`, {
    redirect: 'manual',
    headers: { Cookie: cookieHeader(existingStart) }
  });
  assert.equal(existingCallback.status, 302);
  assert.equal(existingCallback.headers.get('location'), inviteUrlFor(inviteToken));
  assert.equal(await UserModel.countDocuments({ vkId: '777002' }), 1, 'Существующий аккаунт не дублируется');

  const implicitStart = await fetch(base + '/api/auth/vk/implicit-start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ next: invitePath })
  });
  assert.equal(implicitStart.status, 200);
  const implicitState = stateFrom((await implicitStart.json() as { data: { authorizeUrl: string } }).data.authorizeUrl);
  const implicitCallback = await originalFetch(base + '/api/auth/vk/implicit-callback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookieHeader(implicitStart) },
    body: JSON.stringify({ accessToken: 'vk-test-token', userId: vkUser.id, state: implicitState, expiresIn: 0, scope: 'groups,offline' })
  });
  assert.equal(implicitCallback.status, 200);
  const implicitData = await implicitCallback.json() as { data: { redirectUrl: string } };
  assert.equal(implicitData.data.redirectUrl, inviteUrlFor(inviteToken), 'Implicit-вход тоже возвращает на приглашение');

  const externalStart = await fetch(base + '/api/auth/vk/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ next: 'https://evil.example/app' })
  });
  const externalState = stateFrom((await externalStart.json() as { data: { authorizeUrl: string } }).data.authorizeUrl);
  const externalCallback = await originalFetch(base + `/api/auth/vk/callback?code=test-code&state=${externalState}`, {
    redirect: 'manual',
    headers: { Cookie: cookieHeader(externalStart) }
  });
  assert.equal(externalCallback.headers.get('location'), env.authSuccessRedirectUrl, 'Внешний адрес возврата отбрасывается');

  failTokenExchange = true;
  const failedStart = await fetch(base + '/api/auth/vk/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ next: invitePath })
  });
  const failedState = stateFrom((await failedStart.json() as { data: { authorizeUrl: string } }).data.authorizeUrl);
  const failedCallback = await originalFetch(base + `/api/auth/vk/callback?code=test-code&state=${failedState}`, {
    redirect: 'manual',
    headers: { Cookie: cookieHeader(failedStart) }
  });
  assert.equal(failedCallback.status, 302);
  const failedLocation = new URL(failedCallback.headers.get('location')!);
  assert.equal(failedLocation.pathname, `/app/invite/${inviteToken}`);
  assert.equal(failedLocation.searchParams.get('authError'), 'VK_TOKEN_EXCHANGE_FAILED');
});
