import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type ErrorRequestHandler } from 'express';
import { Types } from 'mongoose';
import { ContentPlanMemberModel } from '../models/ContentPlanMember.js';
import { ContentPlanInvitationModel } from '../models/ContentPlanInvitation.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { ActivityEventModel } from '../models/ActivityEvent.js';
import { FeatureFlagModel } from '../models/FeatureFlag.js';
import { UserModel } from '../models/User.js';
import { mapUser } from '../repositories/accountRepository.js';
import { attachContentPlanOwner, contentPlanPermissions, listContentPlanCabinets, validMemberId } from './contentPlanSharing.js';
import { contentPlanSharingRouter } from '../routes/contentPlanSharing.js';
import { contentPlanRouter } from '../routes/contentPlan.js';
import { setFeatureMode } from './featureFlags.js';
import { DomainError } from '../errors/domainError.js';
import { updatePost } from './contentPlanService.js';
import { publishNow } from './contentPlanPublisher.js';
import { requirePostRevision } from './contentPlanRevision.js';

const ownerId = '507f1f77bcf86cd799439011';
const editorId = '507f1f77bcf86cd799439012';
const otherId = '507f1f77bcf86cd799439013';
const channelId = '507f1f77bcf86cd799439014';
const postId = '507f1f77bcf86cd799439015';
const owner = { _id: new Types.ObjectId(ownerId), firstName: 'Владелец', lastName: 'Кабинета', activeTo: new Date('2020-01-01'), isAdmin: true, enforceAccessRestrictions: false };
const editor = mapUser({ ...owner, _id: new Types.ObjectId(editorId), isAdmin: false });

// Запросы идут только к локальному Express; база, ИИ и соцсети заменены в тесте.
test('совместный доступ: личность редактора, тариф владельца, запрет подключений и немедленный отзыв', async t => {
  let granted = true;
  let restrictions = false;
  let loggedIn = true;
  t.mock.method(ContentPlanMemberModel, 'exists', async (query: any) => granted && query.ownerId === ownerId && query.memberId === editorId ? { _id: 'link' } : null);
  t.mock.method(ContentPlanMemberModel, 'find', (query: any) => ({ lean: async () => query.memberId === editorId && granted ? [{ ownerId, memberId: editorId }] : [] }));
  t.mock.method(UserModel, 'findOne', (query: any) => ({ lean: async () => query._id === ownerId ? { ...owner, enforceAccessRestrictions: restrictions } : null }));
  t.mock.method(UserModel, 'find', () => ({ lean: async () => [{ ...owner, enforceAccessRestrictions: restrictions }] }));
  t.mock.method(UserModel, 'updateOne', async () => ({}));
  t.mock.method(FeatureFlagModel, 'findOne', () => ({ lean: async () => ({ mode: 'admins' }) }));
  t.mock.method(FeatureFlagModel, 'updateOne', async () => ({}));
  await setFeatureMode('contentPlan', 'admins', ownerId);
  t.mock.method(ActivityEventModel, 'create', async () => ({}));
  const channelQueries: any[] = [];
  t.mock.method(ContentPlanChannelModel, 'find', (query: any) => { channelQueries.push(query); return { sort: () => ({ lean: async () => [] }) }; });
  t.mock.method(ContentPlanChannelModel, 'findOne', (query: any) => ({ lean: async () => query.userId === ownerId ? { _id: channelId, platform: 'vk', status: 'connected', canPost: true } : null }));
  const create = t.mock.method(ContentPlanPostModel, 'create', async (value: any) => ({ toObject: () => ({ ...value, _id: postId }) }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = loggedIn ? editor : undefined; next(); });
  app.use('/plan', contentPlanRouter);
  app.use('/context', (req, res, next) => { if (!req.user) { res.sendStatus(401); return; } next(); }, attachContentPlanOwner, (req, res) => {
    res.json({ actor: req.user!.id, isAdmin: req.user!.isAdmin, owner: req.contentPlanOwner!.id, ...contentPlanPermissions(req) });
  });
  app.use(((error, _req, res, _next) => res.status(error instanceof DomainError ? error.status : 500).json({ code: error.code })) as ErrorRequestHandler);
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, method = 'GET', body?: unknown) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body) });
  const shared = '?ownerId=' + ownerId;
  assert.deepEqual(await (await call('/context' + shared)).json(), { actor: editorId, isAdmin: false, owner: ownerId, canPublish: true, canManageChannels: false });
  restrictions = true;
  assert.equal((await (await call('/context' + shared)).json() as any).canPublish, false, 'Галочка администратора владельца включает обычный тариф');
  restrictions = false;
  assert.equal((await call('/plan/channels' + shared)).status, 200, 'В режиме admins редактор работает только в разрешённом кабинете');
  assert.equal(channelQueries[0].userId, ownerId);
  assert.equal((await call('/plan/channels')).status, 403, 'Приглашение не открывает личный контент-план редактора в режиме admins');
  for (const [path, method] of [['/bot/telegram', 'POST'], ['/bot/telegram', 'DELETE'], ['/channels/vk', 'POST'], ['/channels/telegram', 'POST'], ['/channels/' + channelId, 'DELETE'], ['/vk/groups', 'GET'], ['/BOT/telegram', 'POST']]) {
    assert.equal((await call('/plan' + path + shared, method, {})).status, 403, path);
  }
  const draft = await call('/plan/posts' + shared, 'POST', { channelId, text: 'Общий пост', status: 'draft' });
  assert.equal(draft.status, 200);
  const stored = create.mock.calls[0].arguments[0] as any;
  assert.equal(stored.userId, ownerId);
  assert.equal(stored.createdBy, editorId);
  assert.equal(stored.updatedBy, editorId);
  assert.equal((await call('/context?ownerId=' + otherId)).status, 403, 'Чужой кабинет не открывается по ID');
  assert.equal((await call('/context?ownerId[bad]=1')).status, 403);
  assert.equal((await listContentPlanCabinets(editor))[0].id, ownerId);
  granted = false;
  assert.equal((await call('/plan/channels' + shared)).status, 403, 'Тот же сеанс теряет доступ сразу после удаления связи');
  assert.equal((await call('/plan/posts' + shared, 'POST', { channelId, text: 'Запрещено' })).status, 403);
  assert.equal(create.mock.calls.length, 1);
  loggedIn = false;
  assert.equal((await call('/plan/channels' + shared)).status, 401);
});

test('только администратор управляет участниками, обычный пользователь получает 403 до обращения к базе', async t => {
  let actor = editor;
  const writes: any[] = [];
  const lookup = t.mock.method(UserModel, 'findOne', (query: any) => ({ select: () => ({ lean: async () => ({ _id: query._id, firstName: 'Человек', lastName: 'Socstat' }) }) }));
  t.mock.method(ContentPlanMemberModel, 'updateOne', async (...args: any[]) => { writes.push(args); return {}; });
  t.mock.method(ContentPlanMemberModel, 'deleteOne', async (query: any) => { writes.push(query); return {}; });
  t.mock.method(ContentPlanInvitationModel, 'updateMany', async () => ({}));
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { req.user = actor; next(); });
  app.use('/access', contentPlanSharingRouter);
  app.use(((error, _req, res, _next) => res.status(error instanceof DomainError ? error.status : 500).json({ code: error.code })) as ErrorRequestHandler);
  const server = createServer(app).listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/access`;
  for (const value of [null, {}, 123, 'bad', '']) assert.throws(() => validMemberId(value), DomainError);
  assert.equal(validMemberId('  ' + ownerId.toUpperCase() + '  '), ownerId);
  const add = (id: string) => fetch(base + '/members?ownerId=' + ownerId, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
  assert.equal((await add(otherId)).status, 403, 'Обычный пользователь не создаёт общий кабинет');
  assert.equal((await fetch(base + '/user/' + otherId)).status, 403, 'Поиск редактора доступен только администратору');
  assert.equal((await fetch(base + '/members/' + otherId, { method: 'DELETE' })).status, 403);
  assert.equal(writes.length, 0);
  assert.equal(lookup.mock.calls.length, 0, 'Запрет действует до поиска пользователя');
  for (const enforceAccessRestrictions of [false, true]) {
    actor = { ...mapUser(owner), enforceAccessRestrictions };
    assert.equal((await add(ownerId)).status, 400, 'Нельзя добавить самого себя');
    assert.equal((await fetch(base + '/user/' + otherId)).status, 200);
    assert.equal((await add(otherId)).status, 200);
    const write = writes.at(-1);
    assert.equal(write[0].ownerId, ownerId);
    assert.equal(write[0].memberId, otherId);
    assert.equal((await fetch(base + '/members/' + editorId, { method: 'DELETE' })).status, 200);
    assert.deepEqual(writes.at(-1), { ownerId, memberId: editorId });
  }
});

test('версия поста защищает от устаревшего сохранения, гонки записей и публикации чужих изменений', async t => {
  let revision = 2;
  t.mock.method(ContentPlanPostModel, 'findOne', () => {
    const post = { _id: postId, userId: ownerId, channelId, platform: 'vk', status: 'draft', revision };
    return Object.assign(Promise.resolve(post), { lean: async () => post });
  });
  t.mock.method(ContentPlanChannelModel, 'findOne', () => ({ lean: async () => ({ _id: channelId, platform: 'vk', status: 'connected', canPost: true }) }));
  const update = t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async (filter: any, changes: any) => {
    if (filter.revision !== revision) return null;
    revision += changes.$inc.revision;
    return { _id: postId, userId: ownerId, channelId, revision, ...changes.$set };
  });
  t.mock.method(UserModel, 'findById', () => ({ select: () => ({ lean: async () => owner }) }));
  const conflict = (error: unknown) => error instanceof DomainError && error.status === 409;
  await assert.rejects(updatePost(ownerId, postId, { text: 'Старая версия', expectedRevision: 1 }, editorId), conflict);
  assert.equal(update.mock.calls.length, 0, 'Устаревший текст не меняет ни пост, ни вложения');
  const results = await Promise.allSettled([
    updatePost(ownerId, postId, { text: 'Первый редактор', expectedRevision: 2 }, editorId),
    updatePost(ownerId, postId, { text: 'Второй редактор', expectedRevision: 2 }, otherId)
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(revision, 3);
  const saved = results.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<any>;
  assert.equal(saved.value.updatedBy, editorId);
  await assert.rejects(publishNow(ownerId, postId, 2), conflict);
  for (const value of [undefined, null, -1, 1.5, '2', {}, NaN]) assert.throws(() => requirePostRevision(value), DomainError);
});
