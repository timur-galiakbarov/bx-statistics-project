import { ActivityEventModel } from '../models/ActivityEvent.js';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { env } from '../config/env.js';
import { DomainError } from '../errors/domainError.js';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { UserModel } from '../models/User.js';
import { VkTokenModel } from '../models/VkToken.js';
import { createPost, updatePost, toPostDto } from './contentPlanService.js';
import { publishNow, publishDuePost } from './contentPlanPublisher.js';
import { cleanupMedia } from './contentPlanMedia.js';
import { encryptContentPlanSecret } from './contentPlanSecrets.js';

const userId = '507f1f77bcf86cd799439011';
const channelId = '507f1f77bcf86cd799439012';
const postId = '507f1f77bcf86cd799439013';
const ids = Array.from({ length: 11 }, (_, i) => `content-plan/00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
const media = () => mongoose.models.ContentPlanMedia;
const hasCode = (code: string) => (error: unknown) => error instanceof DomainError && error.code === code;

function settings(t: TestContext) {
  const values = { CONTENT_PLAN_MEDIA_BUCKET: 'test-media', CONTENT_PLAN_MEDIA_ACCESS_KEY: 'test-access',
    CONTENT_PLAN_MEDIA_SECRET_KEY: 'test-secret', CONTENT_PLAN_VK_PHOTO_RELAY_URL: 'https://functions.yandexcloud.net/testrelay',
    CONTENT_PLAN_VK_PHOTO_RELAY_SECRET: 'test-relay-secret-'.repeat(3) };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const oldKey = env.contentPlanBotTokenKey;
  Object.assign(process.env, values);
  env.contentPlanBotTokenKey = Buffer.alloc(32, 1).toString('base64');
  t.after(() => {
    env.contentPlanBotTokenKey = oldKey;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

function editing(t: TestContext) {
  settings(t);
  t.mock.method(UserModel, 'findById', () => ({ select: () => ({ lean: async () => ({
    activeTo: new Date(Date.now() + 86400000), hasExactAccessEnd: true, isAdmin: false, enforceAccessRestrictions: false
  }) }) }));
  const channel = { _id: channelId, userId, platform: 'vk', status: 'connected', canPost: true };
  t.mock.method(ContentPlanChannelModel, 'findOne', () => ({ lean: async () => channel }));
  const confirm = t.mock.method(media(), 'findOneAndUpdate', async (filter: any) => filter.userId === userId ? { type: 'image/png' } : null);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { headers: { 'Content-Type': 'image/png', 'Content-Length': '3' } }));
  const exists = t.mock.method(ContentPlanPostModel, 'exists', async () => null);
  const create = t.mock.method(ContentPlanPostModel, 'create', async (value: any) => ({ toObject: () => ({ _id: postId, ...value }) }));
  return { channel, confirm, exists, create };
}

test('VK drafts preserve photo order and old single-photo input', async (t) => {
  const f = editing(t);
  const result = await createPost(userId, { channelId, text: 'Карусель', mediaIds: [ids[2], ids[0], ids[1]] });
  assert.deepEqual(result.mediaIds, [ids[2], ids[0], ids[1]]);
  assert.equal(result.mediaId, ids[2]);
  assert.equal(result.mediaPreviewUrls?.length, 3);
  assert.deepEqual(f.confirm.mock.calls.map((call) => (call.arguments[0] as any)._id), result.mediaIds);
  assert.deepEqual(f.exists.mock.calls[0].arguments[0], { $or: [{ mediaId: ids[2] }, { mediaIds: ids[2] }] });
  const single = await createPost(userId, { channelId, text: 'Фото', mediaId: ids[0] });
  assert.deepEqual(single.mediaIds, [ids[0]]);
  const legacy = toPostDto({ _id: postId, channelId, platform: 'vk', status: 'draft', text: 'Старый пост', mediaId: ids[1] });
  assert.deepEqual(legacy.mediaIds, [ids[1]]);
  assert.equal(toPostDto({ _id: postId, channelId, status: 'published', mediaIds: ids.slice(0, 3) }).mediaPreviewUrls, undefined);
});

test('server rejects too many, duplicate, foreign and already attached photos; Telegram stays single-photo', async (t) => {
  const f = editing(t);
  await assert.rejects(createPost(userId, { channelId, text: 'Фото', mediaIds: ids }), hasCode('CONTENT_PLAN_MEDIA_LIMIT'));
  await assert.rejects(createPost(userId, { channelId, text: 'Фото', mediaIds: [ids[0], ids[0]] }), hasCode('CONTENT_PLAN_MEDIA_INVALID'));
  await assert.rejects(createPost(userId, { channelId, text: 'Фото', mediaIds: ['invalid'] }), hasCode('CONTENT_PLAN_MEDIA_INVALID'));
  assert.equal(f.confirm.mock.calls.length, 0);
  await assert.rejects(createPost('other-user', { channelId, text: 'Фото', mediaIds: [ids[0]] }), hasCode('MEDIA_NOT_FOUND'));
  f.exists.mock.mockImplementation(async () => ({ _id: 'another-post' } as any));
  await assert.rejects(createPost(userId, { channelId, text: 'Фото', mediaIds: [ids[0]] }), hasCode('MEDIA_ALREADY_ATTACHED'));
  f.channel.platform = 'telegram';
  await assert.rejects(createPost(userId, { channelId, text: 'Фото', mediaIds: ids.slice(0, 2) }), hasCode('CONTENT_PLAN_MEDIA_LIMIT'));
  assert.equal(f.create.mock.calls.length, 0);
});

test('editing can reorder and remove all photos without leaving a stale legacy attachment', async (t) => {
  editing(t);
  const previous = { _id: postId, channelId, userId, status: 'draft', mediaId: ids[0], mediaIds: ids.slice(0, 3) };
  t.mock.method(ContentPlanPostModel, 'findOne', async () => previous);
  const update = t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async (_filter: any, changes: any) => ({ ...previous, ...changes.$set }));
  await updatePost(userId, postId, { text: 'Перестановка', mediaIds: [ids[2], ids[0]] });
  assert.deepEqual((update.mock.calls[0].arguments[1] as any).$set.mediaIds, [ids[2], ids[0]]);
  assert.equal((update.mock.calls[0].arguments[1] as any).$set.mediaId, ids[2]);
  await updatePost(userId, postId, { text: 'Без фото', mediaIds: [] });
  assert.deepEqual((update.mock.calls[1].arguments[1] as any).$unset, { publishProgress: 1, mediaId: 1, mediaIds: 1, telegramHtml: 1 });
});

function publishing(t: TestContext, failPhoto = 0, legacy = false, transientFailures = 0) {
  settings(t);
  t.mock.method(UserModel, 'findById', () => ({ select: () => ({ lean: async () => ({
    activeTo: new Date(Date.now() + 86400000), hasExactAccessEnd: true, isAdmin: false, enforceAccessRestrictions: false
  }) }) }));
  const activity = t.mock.method(ActivityEventModel, 'create', async () => ({}));
  const post: any = { _id: postId, channelId, userId, platform: 'vk', status: 'publishing', text: 'Порядок',
    ...(legacy ? { mediaId: ids[0] } : { mediaId: ids[2], mediaIds: [ids[2], ids[0], ids[1]] }) };
  t.mock.method(console, 'error', () => undefined);
  t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async () => post);
  const channel = { _id: channelId, userId, platform: 'vk', status: 'connected', canPost: true, externalId: '123' };
  t.mock.method(ContentPlanChannelModel, 'findOne', async () => channel);
  t.mock.method(ContentPlanChannelModel, 'findById', () => ({ select: () => ({ lean: async () => ({ accessTokenEncrypted: encryptContentPlanSecret('community-token') }) }) }));
  t.mock.method(ContentPlanChannelModel, 'updateOne', async () => ({}));
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'user-token' }) }) }));
  const fail = t.mock.method(ContentPlanPostModel, 'updateOne', async () => ({}));
  const published = t.mock.method(ContentPlanPostModel, 'findByIdAndUpdate', async (_id: any, update: any) => ({ ...post, ...update.$set }));
  const erased: string[] = [];
  t.mock.method(media(), 'findById', () => ({ lean: async () => ({ writableUntil: new Date(0) }) }));
  t.mock.method(media(), 'updateOne', async () => ({}));
  t.mock.method(media(), 'deleteOne', async () => ({}));
  t.mock.method(media(), 'findOne', () => ({ lean: async () => ({ userId }) }));
  t.mock.method(media(), 'create', async () => ({}));
  let current = '';
  const uploaded: string[] = [];
  let wall: URLSearchParams | undefined;
  let wallCalls = 0;
  t.mock.method(globalThis, 'fetch', async (target: any, init: any) => {
    const url = String(target);
    if (!init?.method && url.includes('storage.yandexcloud.net')) {
      const png = await sharp({ create: { width: 20, height: 10, channels: 3, background: 'red' } }).png().toBuffer();
      return new Response(new Uint8Array(png));
    }
    if (init?.method === 'PUT') return new Response();
    if (url.endsWith('photos.getWallUploadServer')) return Response.json({ response: { upload_url: 'https://upload.vk.com/photo' } });
    if (url.includes('photos.getWallUploadServer?')) return Response.json({ response: { upload_url: 'https://upload.vk.com/photo' } });
    if (url === process.env.CONTENT_PLAN_VK_PHOTO_RELAY_URL) {
      current = new URL(JSON.parse(init.body).source).pathname.split('/').slice(2).join('/');
      uploaded.push(current);
      if (current === ids[0] && transientFailures > 0) {
        transientFailures--;
        return Response.json({ server: 123, photo: '', hash: 'hash' });
      }
      if (uploaded.length === failPhoto) return Response.json({ code: 'RELAY_IMAGE_INVALID' }, { status: 422 });
      return Response.json({ server: 123, photo: 'metadata', hash: 'hash' });
    }
    if (url.endsWith('photos.saveWallPhoto')) return Response.json({ response: [{ id: ids.indexOf(current) + 1, owner_id: -123 }] });
    if (url.endsWith('wall.post')) {
      wallCalls++;
      wall = init.body;
      return Response.json({ response: { post_id: 456 } });
    }
    if (init.method === 'DELETE') {
      assert.ok(wall, 'Cleanup must follow confirmed publication');
      erased.push(new URL(url).pathname.split('/').slice(2).join('/'));
      return new Response();
    }
    throw new Error('Unexpected request');
  });
  return { uploaded, erased, fail, published, activity, get wall() { return wall; }, get wallCalls() { return wallCalls; } };
}

test('manual VK publication uploads every image in order, requests carousel mode and cleans all images', async (t) => {
  const f = publishing(t);
  const result = await publishNow(userId, postId);
  assert.equal(result.status, 'published');
  assert.ok(result.thumbnailPreviewUrl?.includes('/content-plan-thumbnails/'));
  assert.deepEqual(f.uploaded, [ids[2], ids[0], ids[1]]);
  assert.equal(f.wall?.get('attachments'), 'photo-123_3,photo-123_1,photo-123_2');
  assert.equal(f.wall?.get('primary_attachments_mode'), 'carousel');
  assert.deepEqual(f.erased, f.uploaded);
  assert.deepEqual(f.activity.mock.calls.map(call => (call.arguments[0] as any).label), ['manual_success']);
});

test('thumbnail storage failure prevents publication and preserves original images', async t => {
  const f = publishing(t);
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (target: any, init: any) => init?.method === 'PUT'
    ? new Response(null, { status: 503 }) : fetch(target, init));
  await assert.rejects(publishNow(userId, postId), /Не удалось сохранить миниатюру/);
  assert.equal(f.wallCalls, 0);
  assert.equal(f.published.mock.calls.length, 0);
  assert.deepEqual(f.erased, []);
});

test('a failed image prevents wall.post and preserves every image for a retry', async (t) => {
  const f = publishing(t, 2);
  await assert.rejects(publishNow(userId, postId), /Фото 2 из 3/);
  assert.equal(f.wall, undefined);
  assert.equal(f.published.mock.calls.length, 0);
  assert.ok(f.fail.mock.calls.some(call => (call.arguments[1] as any).$set.status === 'failed'));
  assert.deepEqual(f.erased, []);
});

test('scheduled single-photo legacy publication remains supported without carousel mode', async (t) => {
  const f = publishing(t, 0, true);
  await publishDuePost(postId);
  assert.equal(f.wall?.get('attachments'), 'photo-123_1');
  assert.equal(f.wall?.get('primary_attachments_mode'), null);
  assert.deepEqual(f.activity.mock.calls.map(call => (call.arguments[0] as any).label), ['auto_success']);
});

test('cleanup retains all carousel images while a post is scheduled', async (t) => {
  settings(t);
  t.mock.method(UserModel, 'findById', () => ({ select: () => ({ lean: async () => ({
    activeTo: new Date(Date.now() + 86400000), hasExactAccessEnd: true, isAdmin: false, enforceAccessRestrictions: false
  }) }) }));
  const expired = ids.slice(0, 3).map((_id) => ({ _id, cleanupAt: new Date(0), deleting: false }));
  t.mock.method(media(), 'find', () => ({ sort: () => ({ limit: () => ({ lean: async () => expired }) }) }));
  const post = t.mock.method(ContentPlanPostModel, 'findOne', (_filter: any) => ({ select: () => ({ lean: async () => ({ status: 'scheduled' }) }) }));
  const update = t.mock.method(media(), 'updateOne', async () => ({}));
  const http = t.mock.method(globalThis, 'fetch', async () => { throw new Error('A scheduled photo must not be deleted'); });
  await cleanupMedia();
  assert.equal(update.mock.calls.length, 3);
  assert.equal(http.mock.calls.length, 0);
  assert.deepEqual(post.mock.calls.map((call) => call.arguments[0]), expired.map(({ _id }) => ({ $or: [{ mediaId: _id }, { mediaIds: _id }] })));
});

test('temporary failure retries only the current frame and publishes once after all frames are ready', async (t) => {
  const waits: number[] = [];
  t.mock.method(globalThis, 'setTimeout', ((callback: () => void, delay: number) => {
    waits.push(delay); queueMicrotask(callback); return 0 as any;
  }) as typeof setTimeout);
  const f = publishing(t, 0, false, 2);
  await publishNow(userId, postId);
  assert.deepEqual(waits, [2000, 5000]);
  assert.deepEqual(f.uploaded, [ids[2], ids[0], ids[0], ids[0], ids[1]]);
  assert.equal(f.wallCalls, 1);
  assert.deepEqual(f.activity.mock.calls.map(call => (call.arguments[0] as any).label), ['manual_success']);
  assert.equal(f.wall?.get('attachments'), 'photo-123_3,photo-123_1,photo-123_2');
  const snapshots = f.fail.mock.calls.map(call => (call.arguments[1] as any).$set.publishProgress).filter(Boolean);
  assert.ok(snapshots.some(p => p.phase === 'retrying' && p.current === 2 && p.completed === 1 && p.attempt === 2));
  assert.ok(snapshots.some(p => p.phase === 'retrying' && p.current === 2 && p.completed === 1 && p.attempt === 3));
  assert.ok(snapshots.some(p => p.phase === 'publishing' && p.completed === 3));
  assert.equal((f.published.mock.calls[0].arguments[1] as any).$set.publishProgress.phase, 'done');
});

test('retry limit preserves all files and never creates an incomplete post', async (t) => {
  t.mock.method(globalThis, 'setTimeout', ((callback: () => void) => { queueMicrotask(callback); return 0 as any; }) as typeof setTimeout);
  const f = publishing(t, 0, false, 3);
  await assert.rejects(publishNow(userId, postId), /Фото 2 из 3/);
  assert.deepEqual(f.uploaded, [ids[2], ids[0], ids[0], ids[0]]);
  assert.equal(f.wallCalls, 0);
  assert.deepEqual(f.erased, []);
  assert.ok(f.fail.mock.calls.some(call => (call.arguments[1] as any).$set['publishProgress.phase'] === 'failed'));
});

test('expiry during image upload stops the final VK publication and preserves uploaded originals', async t => {
  const f = publishing(t);
  let expired = false;
  t.mock.method(UserModel, 'findById', () => ({ select: () => ({ lean: async () => ({
    activeTo: new Date(Date.now() + (expired ? -60000 : 60000)), hasExactAccessEnd: true, isAdmin: false, enforceAccessRestrictions: false
  }) }) }));
  const previousFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (target: any, init: any) => {
    const result = await previousFetch(target, init);
    // The last photo has uploaded, but wall.post has not been called yet.
    if (String(target) === process.env.CONTENT_PLAN_VK_PHOTO_RELAY_URL && f.uploaded.length === 3) expired = true;
    return result;
  });
  await assert.rejects(publishNow(userId, postId), hasCode('ACCESS_EXPIRED'));
  assert.equal(f.wallCalls, 0);
  assert.equal(f.erased.length, 0);
  assert.equal(f.published.mock.calls.length, 0);
  const changes = (f.fail.mock.calls.at(-1)?.arguments[1] as any).$set;
  assert.equal(changes.status, 'failed');
  assert.equal(changes.nextAttemptAt, null);
});
