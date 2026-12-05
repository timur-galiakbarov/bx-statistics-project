import assert from 'node:assert/strict';
import test from 'node:test';
import { VkTokenModel } from '../models/VkToken.js';
import { DomainError } from '../errors/domainError.js';
import { uploadVkWallPhoto } from './vkContentPlanService.js';

test('VK photo upload identifies failing stages without exposing secrets', async (t) => {
  const values = {
    CONTENT_PLAN_VK_PHOTO_RELAY_URL: 'https://functions.yandexcloud.net/testrelay',
    CONTENT_PLAN_VK_PHOTO_RELAY_SECRET: 'private-relay-secret-'.repeat(3),
    CONTENT_PLAN_MEDIA_BUCKET: 'test-media',
    CONTENT_PLAN_MEDIA_ACCESS_KEY: 'private-access',
    CONTENT_PLAN_MEDIA_SECRET_KEY: 'private-storage-secret'
  };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => Object.entries(previous).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }));
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'private-user-token' }) }) }));
  const logs = t.mock.method(console, 'error', () => undefined);
  let replies: Array<Response | Error> = [];
  const http = t.mock.method(globalThis, 'fetch', async () => {
    const next = replies.shift();
    assert.ok(next, 'Unexpected HTTP request');
    if (next instanceof Error) throw next;
    return next;
  });
  const json = (value: unknown, status = 200) => Response.json(value, { status });
  const uploadServer = () => json({ response: { upload_url: 'https://upload.vk.com/photo?private-upload-key' } });
  const metadata = () => json({ server: 123, photo: 'private-photo-data', hash: 'private-photo-hash' });
  const reject = async (pattern: RegExp, code = 'VK_PHOTO_UPLOAD_FAILED') => {
    await assert.rejects(uploadVkWallPhoto('user', '123', 'content-plan/test'), (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, code);
      assert.match(error.message, pattern);
      assert.doesNotMatch(error.message, /private-/);
      return true;
    });
    assert.equal(replies.length, 0);
  };

  replies = [json({ error: { error_code: 100, error_msg: 'private-user-token' } })];
  await reject(/photos.getWallUploadServer; код ВК: 100/);

  replies = [uploadServer(), json({ code: 'RELAY_DESTINATION_URL_INVALID', error: 'private-upload-key' }, 502)];
  await reject(/photoRelay; HTTP: 502; RELAY_DESTINATION_URL_INVALID/);

  replies = [uploadServer(), json({ code: 'private-untrusted-code' }, 403)];
  await reject(/photoRelay; HTTP: 403/);

  replies = [uploadServer(), new Response('private-non-json-response', { status: 502 })];
  await reject(/photoRelay; HTTP: 502/);

  replies = [uploadServer(), new DOMException('private-upload-key', 'TimeoutError')];
  await reject(/photoRelay; превышено время ожидания/);

  replies = [uploadServer(), metadata(), json({ error: { error_code: 15, error_msg: 'private-user-token' } })];
  await reject(/photos.saveWallPhoto; код ВК: 15/, 'VK_PHOTO_PERMISSION_DENIED');

  replies = [uploadServer(), json({ server: '123', photo: 'private-photo-data', hash: 'private-photo-hash' })];
  await reject(/photoRelay; HTTP: 200/);

  replies = [uploadServer(), metadata(), json({ response: [] })];
  await reject(/photos.saveWallPhoto/);

  replies = [uploadServer(), metadata(), json({ response: [{ id: 456, owner_id: -123 }] })];
  assert.equal(await uploadVkWallPhoto('user', '123', 'content-plan/test'), 'photo-123_456');
  assert.equal(replies.length, 0);
  const lastCalls = http.mock.calls.slice(-3);
  assert.match(String(lastCalls[0].arguments[0]), /photos.getWallUploadServer/);
  assert.equal(lastCalls[1].arguments[0], values.CONTENT_PLAN_VK_PHOTO_RELAY_URL);
  assert.match(String(lastCalls[2].arguments[0]), /photos.saveWallPhoto/);
  assert.doesNotMatch(JSON.stringify(logs.mock.calls), /private-/);
  assert.equal(logs.mock.calls.length, 8);
});
