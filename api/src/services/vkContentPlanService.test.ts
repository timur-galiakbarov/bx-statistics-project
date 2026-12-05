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
  t.mock.method(globalThis, 'setTimeout', ((callback: () => void) => { queueMicrotask(callback); return 0 as any; }) as typeof setTimeout);
  let fallbackReplies: Array<Response | Error> | undefined;
  let fallbacksLeft = 0;
  let replies: Array<Response | Error> = [];
  const http = t.mock.method(globalThis, 'fetch', async () => {
    if (!replies.length && fallbackReplies && fallbacksLeft > 0) {
      fallbacksLeft--;
      replies = fallbackReplies.map(value => value instanceof Response ? value.clone() : value);
    }
    const next = replies.shift();
    assert.ok(next, 'Unexpected HTTP request');
    if (next instanceof Error) throw next;
    return next;
  });
  const json = (value: unknown, status = 200) => Response.json(value, { status });
  const uploadServer = () => json({ response: { upload_url: 'https://upload.vk.com/photo?private-upload-key' } });
  const metadata = () => json({ server: 123, photo: 'private-photo-data', hash: 'private-photo-hash' });
  const reject = async (pattern: RegExp, code = 'VK_PHOTO_UPLOAD_FAILED', absent?: RegExp) => {
    fallbackReplies = replies.map(value => value instanceof Response ? value.clone() : value);
    fallbacksLeft = 2;
    await assert.rejects(uploadVkWallPhoto('user', '123', 'content-plan/test'), (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, code);
      assert.match(error.message, pattern);
      assert.doesNotMatch(error.message, /private-/);
      if (absent) assert.doesNotMatch(error.message, absent);
      const record = JSON.parse(String(logs.mock.calls.at(-1)?.arguments[0]));
      assert.equal(record.event, 'vk_photo_upload_failed');
      assert.match(record.requestId, /^[a-f0-9-]{36}$/);
      assert.ok(error.message.includes(record.requestId));
      assert.equal(typeof record.durationMs, 'number');
      return true;
    });
    assert.equal(replies.length, 0);
    fallbackReplies = undefined;
  };

  replies = [json({ error: { error_code: 100, error_msg: 'private-user-token' } })];
  await reject(/photos.getWallUploadServer; код ВК: 100/);

  replies = [uploadServer(), json({ code: 'RELAY_DESTINATION_URL_INVALID', error: 'private-upload-key', diagnostics: {
    relayVersion: 'photo-diagnostics-v1', sourceStatus: 200, vkStatus: 200, photoState: 'empty-array',
    sourceType: 'private-content-type', sourceBytes: -5, rawBody: 'private-response'
  } }, 502)];
  await reject(/photoRelay; HTTP: 502; RELAY_DESTINATION_URL_INVALID/);
  assert.deepEqual(JSON.parse(String(logs.mock.calls.at(-1)?.arguments[0])).relay, { relayVersion: 'photo-diagnostics-v1', photoState: 'empty-array', sourceStatus: 200, vkStatus: 200 });

  const beforeLegacy = logs.mock.calls.length;
  replies = [uploadServer(), json({ error: 'VK upload failed' }, 502)];
  await reject(/photoRelay; HTTP: 502; RELAY_VK_UPLOAD_FAILED/);
  assert.equal(logs.mock.calls.length - beforeLegacy, 3);

  replies = [uploadServer(), json({ code: 'private-untrusted-code' }, 403)];
  await reject(/photoRelay; HTTP: 403/);

  replies = [uploadServer(), new Response('private-non-json-response', { status: 502 })];
  await reject(/photoRelay; HTTP: 502/);

  replies = [uploadServer(), new DOMException('private-upload-key', 'TimeoutError')];
  await reject(/photoRelay; превышено время ожидания/);

  replies = [uploadServer(), metadata(), json({ error: { error_code: 15, error_msg: 'private-user-token' } })];
  await reject(/photos.saveWallPhoto; код ВК: 15/, 'VK_PHOTO_PERMISSION_DENIED');

  replies = [uploadServer(), json({ server: '123', photo: 'private-photo-data', hash: 'private-photo-hash' })];
  await reject(/photoRelay; неверный параметр: server; HTTP: 200/);

  for (const parameter of ['group_id', 'user_id', 'photo', 'photos_list', 'server', 'hash']) {
    replies = [uploadServer(), metadata(), json({ error: {
      error_code: 100,
      error_msg: `One of the parameters specified was missing or invalid: ${parameter} is invalid: private-value`
    } })];
    await reject(new RegExp(`photos.saveWallPhoto; код ВК: 100; неверный параметр: ${parameter}`));
  }
  for (const error_msg of ['photo is undefined', 'Invalid photo: private-value', 'Photo is empty']) {
    replies = [uploadServer(), metadata(), json({ error: { error_code: 100, error_msg } })];
    await reject(/photos.saveWallPhoto; код ВК: 100; неверный параметр: photo/);
  }
  for (const error_msg of ['private-unknown-message', 'One of the parameters specified was missing or invalid', 'private-photo is invalid']) {
    replies = [uploadServer(), metadata(), json({ error: { error_code: 100, error_msg } })];
    await reject(/photos.saveWallPhoto; код ВК: 100/, 'VK_PHOTO_UPLOAD_FAILED', /неверный параметр/);
  }
  for (const [parameter, value] of [
    ['photo', ''], ['photo', '   '], ['photo', '[]'], ['photo', ' [  ] '],
    ['photo', null], ['hash', ''], ['hash', '  '], ['hash', null], ['server', 0], ['server', -1]
  ] as const) {
    const before = http.mock.calls.length;
    replies = [uploadServer(), json({ server: 123, photo: 'private-photo-data', hash: 'private-photo-hash', [parameter]: value })];
    await reject(new RegExp(`photoRelay; неверный параметр: ${parameter}; HTTP: 200`));
    const calls = http.mock.calls.slice(before);
    assert.ok(calls.every(call => !String(call.arguments[0]).includes('photos.saveWallPhoto')), 'Invalid upload metadata must not reach photos.saveWallPhoto');
    const metadata = JSON.parse(String(logs.mock.calls.at(-1)?.arguments[0])).metadata;
    if (value === '[]' || value === ' [  ] ') assert.equal(metadata.photoState, 'empty-array');
    if (value === '') assert.equal(parameter === 'photo' ? metadata.photoState : metadata.hashPresent, parameter === 'photo' ? 'empty' : false);
  }

  replies = [uploadServer(), metadata(), json({ response: [] })];
  await reject(/photos.saveWallPhoto/);

  replies = [uploadServer(), metadata(), json({ response: [{ id: 456, owner_id: -123 }] })];
  assert.equal(await uploadVkWallPhoto('user', '123', 'content-plan/test'), 'photo-123_456');
  assert.equal(replies.length, 0);
  const lastCalls = http.mock.calls.slice(-3);
  assert.match(String(lastCalls[0].arguments[0]), /photos.getWallUploadServer/);
  assert.equal(lastCalls[1].arguments[0], values.CONTENT_PLAN_VK_PHOTO_RELAY_URL);
  const relayRequest = (lastCalls[1].arguments as unknown as [unknown, RequestInit])[1];
  assert.equal((relayRequest.headers as Record<string, string>)['X-Socstat-Request-Id'], JSON.parse(String(relayRequest.body)).requestId);
  assert.match(String(lastCalls[2].arguments[0]), /photos.saveWallPhoto/);
  const saveBody = (lastCalls[2].arguments as unknown as [unknown, RequestInit])[1].body;
  assert.ok(saveBody instanceof URLSearchParams);
  assert.equal(saveBody.get('group_id'), '123');
  assert.equal(saveBody.get('server'), '123');
  assert.equal(saveBody.get('photo'), 'private-photo-data');
  assert.equal(saveBody.get('hash'), 'private-photo-hash');
  assert.doesNotMatch(JSON.stringify(logs.mock.calls), /private-/);
  assert.equal(logs.mock.calls.length, 45);
});

test('photo relay accepts the API request when clocks differ and still rejects expired or unsigned requests', async (t) => {
  const { createRequire } = await import('node:module');
  const { handler } = createRequire(import.meta.url)('../../../deploy/functions/vk-photo/index.js');
  const values = {
    CONTENT_PLAN_VK_PHOTO_RELAY_URL: 'https://functions.yandexcloud.net/testrelay',
    CONTENT_PLAN_VK_PHOTO_RELAY_SECRET: 'clock-regression-secret-'.repeat(2),
    VK_PHOTO_RELAY_SECRET: 'clock-regression-secret-'.repeat(2),
    CONTENT_PLAN_MEDIA_BUCKET: 'test-media', CONTENT_PLAN_MEDIA_ACCESS_KEY: 'test-access', CONTENT_PLAN_MEDIA_SECRET_KEY: 'test-secret'
  };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => Object.entries(previous).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }));
  t.mock.method(console, 'info', () => undefined);
  t.mock.method(console, 'error', () => undefined);
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'test-token' }) }) }));
  const apiTime = Date.now();
  let now = apiTime;
  t.mock.method(Date, 'now', () => now);
  let clockDifference = -200;
  let lastEvent: { body: string; headers: Record<string, string> } | undefined;
  let relayRequest: any;
  const http = t.mock.method(globalThis, 'fetch', async (target: any, init: any) => {
    const url = String(target);
    if (url.includes('/photos.getWallUploadServer?')) return Response.json({ response: { upload_url: 'https://upload.vk.com/photo' } });
    if (url === values.CONTENT_PLAN_VK_PHOTO_RELAY_URL) {
      lastEvent = { body: String(init.body), headers: init.headers };
      now = apiTime + clockDifference;
      try {
        const result = await handler(lastEvent);
        return new Response(result.body, { status: result.statusCode, headers: result.headers });
      } finally { now = apiTime; }
    }
    if (url.startsWith('https://storage.yandexcloud.net/')) return new Response('png', {
      headers: { 'Content-Type': 'image/png', 'Content-Length': '3' }
    });
    if (url === 'https://upload.vk.com/photo') return Response.json({ server: 123, photo: 'uploaded', hash: 'test-hash' });
    if (url.endsWith('/photos.saveWallPhoto')) return Response.json({ response: [{ id: 456, owner_id: -123 }] });
    throw new Error('Unexpected request');
  });

  // Первая проверка воспроизводит прод: часы функции отстают на 200 мс.
  for (clockDifference of [-200, -5_000, 5_000]) {
    assert.equal(await uploadVkWallPhoto('user', '123', 'content-plan/test'), 'photo-123_456');
    assert.ok(lastEvent);
    relayRequest = lastEvent;
  }
  const callsBefore = http.mock.calls.length;
  now = JSON.parse(relayRequest.body).expiresAt + 1;
  assert.equal((await handler(relayRequest)).statusCode, 403);
  now = apiTime;
  assert.equal((await handler({ ...relayRequest, headers: {} })).statusCode, 403);
  assert.equal(http.mock.calls.length, callsBefore, 'Expired and unsigned requests must not fetch the file');
});
