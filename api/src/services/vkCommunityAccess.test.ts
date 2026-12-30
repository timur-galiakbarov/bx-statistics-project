import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import express from 'express';
import cookieParser from 'cookie-parser';
import { env } from '../config/env.js';
import { VkCommunityToken } from '../models/VkCommunityToken.js';
import { VkTokenModel } from '../models/VkToken.js';
import { communityRouter, finishCommunityAuth, selection, approvedTokens } from '../routes/vkCommunities.js';
import { redis } from './redis.js';
import { canConnectCommunities, communityCredential, communitySession } from './vkCommunityAccess.js';
import { partnerStatsForUser } from './partnerStatsPause.js';
import { VkApiError } from './vkClient.js';

const owner = { id: 'owner', vkId: '30647716' };
const groups = [{ id: '11', name: 'Первая' }, { id: '22', name: 'Вторая' }];

test('пилот ограничен двумя аккаунтами и отключается целиком', t => {
  const original = env.vkCommunityPilot;
  t.after(() => { env.vkCommunityPilot = original; });
  env.vkCommunityPilot = true;
  assert.ok(canConnectCommunities(owner));
  assert.ok(canConnectCommunities({ id: '6a8d82f5af9fb4483f14d15c', vkId: '42' }));
  assert.ok(!canConnectCommunities({ id: 'other', vkId: '42' }));
  assert.ok(!canConnectCommunities());
  env.vkCommunityPilot = false;
  assert.ok(!canConnectCommunities(owner));
});

test('выбор проверяется целиком, ключи за пределами выбора игнорируются', () => {
  const managed = new Map(groups.map(group => [group.id, group]));
  assert.deepEqual(selection(['11', '33'], managed), []);
  assert.deepEqual(selection(['11', '11'], managed), groups.slice(0, 1));
  assert.deepEqual([...approvedTokens({ access_token_11: 'a', access_token_33: 'b' }, groups)], [['11', 'a']]);
  assert.equal(approvedTokens({ error: 'invalid_grant', access_token_11: 'a' }, groups).size, 0);
});

test('отказ VK приостанавливает только ключ этого сообщества и не повторяет запрос от пользователя', async () => {
  const calls: string[] = [];
  const send = async <T>(_name: string, token: string) => {
    calls.push(token);
    if (token === 'first') throw new VkApiError('flood', { vkCode: 9 });
    return {} as T;
  };
  const load = (id: string, token: string, target = id) => partnerStatsForUser('test', send,
    id ? { groupId: id, token, invalidate: async () => { throw Error(); } } : undefined
  ).request('partnerStats.getGeneralStatsTotal', 'personal', { owner_id: '-' + target });
  await assert.rejects(load('11', 'first'), { code: 'VK_STATS_PAUSED' });
  await assert.rejects(load('11', 'first'), { code: 'VK_STATS_PAUSED' });
  await assert.rejects(load('11', 'first', '22'), /mismatch/);
  await load('22', 'second');
  await load('', '', '11');
  assert.deepEqual(calls, ['first', 'second', 'personal']);
});

test('OAuth привязан к сессии, сохраняет только выбранные ключи и не принимает повторный код', async t => {
  const original = { ...env };
  t.after(() => { Object.assign(env, original); });
  Object.assign(env, { vkClientSecret: 'test', vkCommunityKey: Buffer.alloc(32, 1).toString('base64'), vkCommunityPilot: true });
  const app = express();
  app.use(express.json(), cookieParser(), (req, _res, next) => {
    req.user = (req.cookies[env.sessionCookie] === 'other' ? { ...owner, vkId: '1', isAdmin: true } : owner) as Express.Request['user'];
    next();
  });
  app.use('/groups', communityRouter);
  app.get('/callback', finishCommunityAuth);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const port = addr.port;
  const local = globalThis.fetch;
  function visit(path: string, session: string, body?: unknown) {
    return local('http://127.0.0.1:' + port + path, {
      method: body ? 'POST' : 'GET', redirect: 'manual', body: JSON.stringify(body),
      headers: { Cookie: env.sessionCookie + '=' + session, 'Content-Type': 'application/json' }
    });
  }
  const store = new Map<string, string>();
  t.mock.getter(redis, 'isReady', () => true);
  t.mock.method(redis, 'set', async (k: string, value: string) => store.set(k, value));
  t.mock.method(redis, 'getDel', async (k: string) => { const val = store.get(k); store.delete(k); return val; });
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'personal' }) }) }));
  let encrypted = '';
  t.mock.method(VkCommunityToken, 'bulkWrite', async (ops: any[]) => {
    assert.equal(ops.length, 1);
    assert.deepEqual(ops[0].updateOne.filter, { userId: 'owner', groupId: '11' });
    encrypted = ops[0].updateOne.update.$set.encrypted;
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('https://api.vk.com/method/groups.get')) return Response.json({ response: { count: 2, items: groups } });
    assert.equal(url, 'https://oauth.vk.com/access_token');
    return Response.json({ groups: [{ group_id: 11, access_token: 'secret-key' }, { group_id: 33, access_token: 'ignored' }] });
  });
  assert.equal((await visit('/groups', 'other')).status, 404);
  const result = await visit('/groups/start', 'a', { ids: ['11', '22'] });
  const auth = new URL((await result.json() as { data: { url: string } }).data.url);
  assert.equal(auth.searchParams.get('group_ids'), '11,22');
  assert.deepEqual(auth.searchParams.getAll('scope'), ['photos']);
  const callback = '/callback?code=demo&state=' + auth.searchParams.get('state');
  const location = async (session: string) => (await visit(callback, session)).headers.get('location') ?? '';
  assert.match(await location('b'), /expired/);
  assert.match(await location('a'), /partial/);
  assert.match(await location('a'), /expired/);
  assert.ok(encrypted && !encrypted.includes('secret-key'));
  t.mock.method(VkCommunityToken, 'findOne', () => ({ select: () => ({ lean: async () => ({ encrypted }) }) }));
  assert.equal(await communityCredential('owner', '11'), undefined);
  const saved = await communitySession.run('owner', () => communityCredential('owner', '11'));
  assert.equal(saved?.token, 'secret-key');
});
