import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { env } from '../config/env.js';
import { ContentPlanBotModel } from '../models/ContentPlanBot.js';
import { encryptBotToken } from './contentPlanSecrets.js';
import test, { type TestContext } from 'node:test';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { VkTokenModel } from '../models/VkToken.js';
import { DomainError } from '../errors/domainError.js';
import { deletePost } from './contentPlanService.js';

const userId = '507f1f77bcf86cd799439011';
const postId = '507f1f77bcf86cd799439012';
const channelId = '507f1f77bcf86cd799439013';

function fixture(t: TestContext, status = 'published') {
  const post = { _id: postId, userId, channelId, platform: 'vk', status, externalPostId: '456' };
  let exists = true;
  let token: string | undefined;
  const calls: string[] = [];
  t.mock.method(ContentPlanPostModel, 'findOne', async (filter: any) => exists && filter.userId === userId ? post : null);
  const acquire = t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async (filter: any, update: any) => {
    assert.equal(filter.userId, userId);
    assert.equal(filter.status, 'published');
    assert.deepEqual(filter.$or[0], { deletionStartedAt: { $exists: false } });
    assert.ok(filter.$or[1].deletionStartedAt.$lte instanceof Date);
    assert.equal(update.$set.deletionStartedAt.getTime() - filter.$or[1].deletionStartedAt.$lte.getTime(), 120_000);
    if (token || !exists || post.status !== 'published') return null;
    token = update.$set.deletionToken;
    calls.push('lock');
    return post;
  });
  const remove = t.mock.method(ContentPlanPostModel, 'deleteOne', async (filter: any) => {
    if (post.status === 'published') {
      assert.equal(filter.deletionToken, token);
      assert.equal(filter.status, 'published');
    }
    assert.equal(filter.userId, userId);
    calls.push('local-delete');
    exists = false;
    return { deletedCount: 1 };
  });
  const release = t.mock.method(ContentPlanPostModel, 'updateOne', async (filter: any, update: any) => {
    assert.equal(filter.deletionToken, token);
    assert.equal(filter.userId, userId);
    assert.deepEqual(update.$unset, { deletionToken: 1, deletionStartedAt: 1 });
    assert.equal(typeof update.$set.error, 'string');
    calls.push('unlock');
    token = undefined;
    return {};
  });
  const channel = t.mock.method(ContentPlanChannelModel, 'findOne', async (filter: any) => {
    assert.deepEqual(filter, { _id: channelId, userId, platform: 'vk' });
    return { _id: channelId, userId, platform: 'vk', externalId: '123' };
  });
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'user-token' }) }) }));
  const http = t.mock.method(globalThis, 'fetch', async (url: any, init: any) => {
    calls.push('remote-delete');
    assert.equal(url, 'https://api.vk.com/method/wall.delete');
    assert.equal(init.method, 'POST');
    assert.equal(init.body.get('access_token'), 'user-token');
    assert.equal(init.body.get('owner_id'), '-123');
    assert.equal(init.body.get('post_id'), '456');
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json({ response: 1 });
  });
  return { post, calls, acquire, remove, release, channel, http };
}

const hasCode = (code: string) => (error: unknown) => error instanceof DomainError && error.code === code;

test('published post is removed locally only after VK confirms deletion', async (t) => {
  const f = fixture(t);
  await deletePost(userId, postId);
  assert.deepEqual(f.calls, ['lock', 'remote-delete', 'local-delete']);
  assert.equal(f.release.mock.calls.length, 0);
});

for (const platform of ['vk', 'telegram']) {
  test(`local deletion of a ${platform} post does not need a connected channel or remote post ID`, async (t) => {
    const f = fixture(t);
    f.post.platform = platform;
    f.post.externalPostId = '';
    f.channel.mock.mockImplementation(async () => null as any);
    const bot = t.mock.method(ContentPlanBotModel, 'findOne', async () => { throw new Error('Bot must not be accessed'); });
    await deletePost(userId, postId, 'local');
    assert.deepEqual(f.calls, ['lock', 'local-delete']);
    assert.equal(f.channel.mock.calls.length, 0);
    assert.equal(f.http.mock.calls.length, 0);
    assert.equal(bot.mock.calls.length, 0);
  });
}

test('invalid deletion scope is rejected before accessing a post', async (t) => {
  const f = fixture(t);
  for (const scope of ['', 'invalid', ['local'], { scope: 'local' }, null]) {
    await assert.rejects(deletePost(userId, postId, scope), hasCode('CONTENT_PLAN_DELETE_SCOPE_INVALID'));
  }
  assert.deepEqual(f.calls, []);
});

test('local deletion checks ownership and blocks posts being published', async (t) => {
  const f = fixture(t, 'publishing');
  await assert.rejects(deletePost('507f1f77bcf86cd799439099', postId, 'local'), hasCode('CONTENT_PLAN_POST_NOT_FOUND'));
  await assert.rejects(deletePost(userId, postId, 'local'), hasCode('CONTENT_PLAN_POST_LOCKED'));
  assert.deepEqual(f.calls, []);
});

test('VK denial preserves published status and releases the deletion lock for a retry', async (t) => {
  const f = fixture(t);
  f.http.mock.mockImplementation(async () => Response.json({ error: { error_code: 15, error_msg: 'Access denied' } }));
  await assert.rejects(deletePost(userId, postId), hasCode('VK_DELETE_PERMISSION_DENIED'));
  assert.equal(f.remove.mock.calls.length, 0);
  assert.equal(f.post.status, 'published');
  assert.equal(f.release.mock.calls.length, 1);
  f.http.mock.mockImplementation(async () => Response.json({ response: 1 }));
  await deletePost(userId, postId);
  assert.equal(f.remove.mock.calls.length, 1);
});

test('unconfirmed VK deletion does not remove the record', async (t) => {
  const f = fixture(t);
  f.http.mock.mockImplementation(async () => Response.json({ response: 0 }));
  await assert.rejects(deletePost(userId, postId), hasCode('VK_DELETE_UNKNOWN'));
  assert.equal(f.remove.mock.calls.length, 0);
  assert.equal(f.release.mock.calls.length, 1);
});

test('simultaneous deletions send one request to VK', async (t) => {
  const f = fixture(t);
  let finish!: (response: Response) => void;
  let started!: () => void;
  const waiting = new Promise<void>((resolve) => { started = resolve; });
  f.http.mock.mockImplementation(async () => {
    started();
    return new Promise<Response>((resolve) => { finish = resolve; });
  });
  const first = deletePost(userId, postId);
  await waiting;
  await assert.rejects(deletePost(userId, postId), hasCode('CONTENT_PLAN_POST_DELETE_LOCKED'));
  await assert.rejects(deletePost(userId, postId, 'local'), hasCode('CONTENT_PLAN_POST_DELETE_LOCKED'));
  finish(Response.json({ response: 1 }));
  await first;
  assert.equal(f.http.mock.calls.length, 1);
  assert.equal(f.remove.mock.calls.length, 1);
});

test('another user cannot delete a post or start a remote request', async (t) => {
  const f = fixture(t);
  await assert.rejects(deletePost('507f1f77bcf86cd799439099', postId), hasCode('CONTENT_PLAN_POST_NOT_FOUND'));
  assert.equal(f.acquire.mock.calls.length, 0);
  assert.equal(f.http.mock.calls.length, 0);
  assert.equal(f.remove.mock.calls.length, 0);
});

test('a publishing post is locked and a draft is deleted locally', async (t) => {
  const f = fixture(t, 'publishing');
  await assert.rejects(deletePost(userId, postId), hasCode('CONTENT_PLAN_POST_LOCKED'));
  f.post.status = 'draft';
  await deletePost(userId, postId);
  assert.equal(f.http.mock.calls.length, 0);
  assert.equal(f.acquire.mock.calls.length, 0);
  assert.equal(f.remove.mock.calls.length, 1);
});

test('disconnected channel and missing external post ID preserve the publication record', async (t) => {
  const f = fixture(t);
  f.channel.mock.mockImplementation(async () => null as any);
  await assert.rejects(deletePost(userId, postId), hasCode('CONTENT_PLAN_CHANNEL_NOT_FOUND'));
  f.channel.mock.mockImplementation(async () => ({ _id: channelId, userId, platform: 'vk', externalId: '123' }));
  f.post.externalPostId = '';
  await assert.rejects(deletePost(userId, postId), hasCode('VK_DELETE_TARGET_INVALID'));
  assert.equal(f.remove.mock.calls.length, 0);
  assert.equal(f.http.mock.calls.length, 0);
});

test('Telegram rejection preserves the post and confirmation removes it using the channel bot', async (t) => {
  const f = fixture(t);
  f.post.platform = 'telegram';
  f.channel.mock.mockImplementation(async (filter: any) => {
    assert.deepEqual(filter, { _id: channelId, userId, platform: 'telegram' });
    return { _id: channelId, userId, platform: 'telegram', externalId: '-100123', botId: 'bot-id' };
  });
  const previous = { key: env.contentPlanBotTokenKey, proxy: env.telegramProxyHost };
  env.contentPlanBotTokenKey = Buffer.alloc(32, 1).toString('base64');
  env.telegramProxyHost = '';
  t.mock.method(ContentPlanBotModel, 'findOne', async (filter: any) => {
    assert.equal(filter._id, 'bot-id');
    return { _id: 'bot-id', tokenEncrypted: encryptBotToken('channel-bot-token') };
  });
  let response = { ok: false, error_code: 400, description: "Bad Request: message can't be deleted", result: false };
  const request = t.mock.method(https, 'request', ((options: any, callback: any) => {
    assert.equal(options.path, '/botchannel-bot-token/deleteMessage');
    const req = new EventEmitter() as any;
    req.end = (body: string) => {
      assert.deepEqual(JSON.parse(body), { chat_id: '-100123', message_id: 456 });
      f.calls.push('telegram-delete');
      const res = new EventEmitter() as any;
      res.statusCode = response.ok ? 200 : 400;
      callback(res);
      res.emit('data', Buffer.from(JSON.stringify(response)));
      res.emit('end');
    };
    return req;
  }) as typeof https.request);
  syncBuiltinESMExports();
  t.after(() => {
    request.mock.restore();
    syncBuiltinESMExports();
    env.contentPlanBotTokenKey = previous.key;
    env.telegramProxyHost = previous.proxy;
  });
  await assert.rejects(deletePost(userId, postId), hasCode('TELEGRAM_DELETE_DENIED'));
  assert.equal(f.remove.mock.calls.length, 0);
  assert.equal(f.post.status, 'published');
  response = { ok: true, error_code: 0, description: '', result: true };
  await deletePost(userId, postId);
  assert.deepEqual(f.calls, ['lock', 'telegram-delete', 'unlock', 'lock', 'telegram-delete', 'local-delete']);
  assert.equal(f.http.mock.calls.length, 0);
});
