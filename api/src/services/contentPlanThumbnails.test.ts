import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { cleanupMedia, createPostThumbnail } from './contentPlanMedia.js';
import { toPostDto } from './contentPlanService.js';

const sourceId = 'content-plan/00000000-0000-4000-8000-000000000001';
const thumbnailId = 'content-plan-thumbnails/00000000-0000-4000-8000-000000000002';
const media = () => mongoose.models.ContentPlanMedia;

function settings(t: TestContext) {
  const values = { CONTENT_PLAN_MEDIA_BUCKET: 'test-media', CONTENT_PLAN_MEDIA_ACCESS_KEY: 'test-access', CONTENT_PLAN_MEDIA_SECRET_KEY: 'test-secret' };
  const old = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

test('thumbnail is a bounded WebP of the first image, stored privately as a separate tracked object', async t => {
  settings(t);
  const source = await sharp({ create: { width: 1600, height: 800, channels: 3, background: 'red' } }).png().toBuffer();
  const lookup = t.mock.method(media(), 'findOne', () => ({ lean: async () => ({ userId: 'owner' }) }));
  const create = t.mock.method(media(), 'create', async () => ({}));
  let uploaded: Uint8Array | undefined;
  const http = t.mock.method(globalThis, 'fetch', async (_target: any, init: any) => {
    if (init?.method === 'PUT') {
      uploaded = init.body;
      assert.equal(init.headers['Content-Type'], 'image/webp');
      return new Response();
    }
    return new Response(new Uint8Array(source));
  });
  const id = await createPostThumbnail('owner', sourceId);
  assert.match(id, /^content-plan-thumbnails\/[a-f0-9-]{36}$/);
  assert.deepEqual(lookup.mock.calls[0].arguments[0], { _id: sourceId, userId: 'owner', deleting: false });
  const metadata = await sharp(uploaded).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 640);
  assert.equal(metadata.height, 320);
  assert.ok(uploaded!.length < source.length);
  assert.equal((create.mock.calls[0].arguments[0] as any).thumbnail, true);
  assert.ok(String(http.mock.calls[1].arguments[0]).includes('X-Amz-Signature='));
  assert.ok(!('x-amz-acl' in http.mock.calls[1].arguments[1].headers));
});

test('foreign, corrupt, oversized and failed uploads do not produce a usable thumbnail', async t => {
  settings(t);
  const lookup = t.mock.method(media(), 'findOne', () => ({ lean: async (): Promise<any> => null }));
  const create = t.mock.method(media(), 'create', async () => ({}));
  const http = t.mock.method(globalThis, 'fetch', async (_target: any, _init?: any): Promise<Response> => new Response('broken image'));
  await assert.rejects(createPostThumbnail('other', sourceId), /Изображение не найдено/);
  assert.equal(http.mock.calls.length, 0);
  lookup.mock.mockImplementation(() => ({ lean: async () => ({ userId: 'owner' }) }));
  await assert.rejects(createPostThumbnail('owner', sourceId), /Не удалось сохранить миниатюру/);
  http.mock.mockImplementation(async () => new Response(new Uint8Array(5 * 1024 * 1024 + 1)));
  await assert.rejects(createPostThumbnail('owner', sourceId), /Не удалось сохранить миниатюру/);
  assert.equal(create.mock.calls.length, 0);
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'blue' } }).png().toBuffer();
  http.mock.mockImplementation(async (_target: any, init: any) => init?.method === 'PUT'
    ? new Response(null, { status: 503 }) : new Response(new Uint8Array(png)));
  await assert.rejects(createPostThumbnail('owner', sourceId), /Не удалось сохранить миниатюру/);
  assert.equal(create.mock.calls.length, 1, 'Failed PUT remains tracked for orphan cleanup');
});

test('published DTO exposes a freshly signed thumbnail without exposing deleted originals', t => {
  settings(t);
  const post = { _id: 'post', channelId: 'channel', status: 'published', mediaIds: [sourceId], thumbnailId };
  const dto = toPostDto(post);
  assert.equal(dto.mediaPreviewUrls, undefined);
  assert.equal(dto.mediaIds, undefined);
  assert.ok(dto.thumbnailPreviewUrl?.includes('/test-media/' + thumbnailId + '?'));
  assert.ok(dto.thumbnailPreviewUrl?.includes('X-Amz-Signature='));
  assert.equal(toPostDto({ ...post, thumbnailId: undefined }).thumbnailPreviewUrl, undefined);
  assert.equal(toPostDto({ ...post, status: 'draft' }).thumbnailPreviewUrl, undefined);
});

test('cleanup retains a published thumbnail and deletes it after the post disappears', async t => {
  settings(t);
  const expired = { _id: thumbnailId, thumbnail: true, deleting: false, cleanupAt: new Date(0) };
  t.mock.method(media(), 'find', () => ({ sort: () => ({ limit: () => ({ lean: async () => [expired] }) }) }));
  let exists = true;
  const post = t.mock.method(ContentPlanPostModel, 'findOne', () => ({ select: () => ({ lean: async () => exists ? { status: 'published' } : null }) }));
  t.mock.method(media(), 'updateOne', async () => ({ matchedCount: 1 }));
  const deleted = t.mock.method(media(), 'deleteOne', async () => ({}));
  const http = t.mock.method(globalThis, 'fetch', async (_target: any, _init?: any) => new Response());
  await cleanupMedia();
  assert.deepEqual(post.mock.calls[0].arguments[0], { thumbnailId });
  assert.equal(http.mock.calls.length, 0);
  exists = false;
  await cleanupMedia();
  assert.equal(http.mock.calls.length, 1);
  assert.equal(http.mock.calls[0].arguments[1]?.method, 'DELETE');
  assert.equal(deleted.mock.calls.length, 1);
});
