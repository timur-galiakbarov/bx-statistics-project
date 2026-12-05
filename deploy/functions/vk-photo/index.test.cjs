const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { test } = require('node:test');
const { handler } = require('./index.js');

test('relay rejects unsigned requests and destinations outside VK', async (t) => {
  const secret = 'local-test-secret';
  const oldSecret = process.env.VK_PHOTO_RELAY_SECRET;
  const oldBucket = process.env.CONTENT_PLAN_MEDIA_BUCKET;
  process.env.VK_PHOTO_RELAY_SECRET = secret;
  process.env.CONTENT_PLAN_MEDIA_BUCKET = 'test-bucket';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.VK_PHOTO_RELAY_SECRET;
    else process.env.VK_PHOTO_RELAY_SECRET = oldSecret;
    if (oldBucket === undefined) delete process.env.CONTENT_PLAN_MEDIA_BUCKET;
    else process.env.CONTENT_PLAN_MEDIA_BUCKET = oldBucket;
  });
  const http = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('An invalid request must not reach fetch');
  });
  const body = JSON.stringify({
    source: 'https://storage.yandexcloud.net/test-bucket/content-plan/photo',
    destination: 'https://vk.com.example.org/upload',
    expiresAt: Date.now() + 30_000
  });
  assert.equal((await handler({ body })).statusCode, 403);
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  assert.equal((await handler({ body, headers: { 'x-socstat-signature': signature } })).statusCode, 502);
  assert.equal(http.mock.calls.length, 0);
});

test('relay reports each transfer failure safely and preserves successful uploads', async (t) => {
  const previous = { secret: process.env.VK_PHOTO_RELAY_SECRET, bucket: process.env.CONTENT_PLAN_MEDIA_BUCKET };
  const secret = 'private-relay-secret';
  process.env.VK_PHOTO_RELAY_SECRET = secret;
  process.env.CONTENT_PLAN_MEDIA_BUCKET = 'test-bucket';
  t.after(() => {
    if (previous.secret === undefined) delete process.env.VK_PHOTO_RELAY_SECRET;
    else process.env.VK_PHOTO_RELAY_SECRET = previous.secret;
    if (previous.bucket === undefined) delete process.env.CONTENT_PLAN_MEDIA_BUCKET;
    else process.env.CONTENT_PLAN_MEDIA_BUCKET = previous.bucket;
  });
  let replies = [];
  const http = t.mock.method(globalThis, 'fetch', async () => {
    const next = replies.shift();
    assert.ok(next, 'Unexpected HTTP request');
    if (next instanceof Error) throw next;
    return next;
  });
  const event = (changes = {}) => {
    const body = JSON.stringify({
      source: 'https://storage.yandexcloud.net/test-bucket/content-plan/test?private-storage-signature',
      destination: 'https://upload.vk.com/photo?private-upload-key',
      expiresAt: Date.now() + 30_000,
      ...changes
    });
    return { body, headers: { 'X-Socstat-Signature': createHmac('sha256', secret).update(body).digest('hex') } };
  };
  const image = () => new Response('png', { headers: { 'Content-Type': 'image/png', 'Content-Length': '3' } });
  const check = async (code, changes) => {
    const result = await handler(event(changes));
    assert.ok(result.statusCode >= 400);
    assert.equal(JSON.parse(result.body).code, code);
    assert.doesNotMatch(result.body, /private-/);
    assert.equal(replies.length, 0);
  };
  await check('RELAY_SOURCE_URL_INVALID', { source: 'https://example.org/private-source' });
  await check('RELAY_DESTINATION_URL_INVALID', { destination: 'https://vk.com.example.org/private-upload' });
  assert.equal(http.mock.calls.length, 0);
  await check('RELAY_EXPIRED', { expiresAt: Date.now() - 1 });
  replies = [new Error('private-source-url')];
  await check('RELAY_SOURCE_FETCH_FAILED');
  replies = [new Response('denied', { status: 403 })];
  await check('RELAY_SOURCE_FETCH_FAILED');
  replies = [new Response('png', { headers: { 'Content-Type': 'text/html', 'Content-Length': '3' } })];
  await check('RELAY_IMAGE_INVALID');
  replies = [new Response('png', { headers: { 'Content-Type': 'image/png', 'Content-Length': '4' } })];
  await check('RELAY_IMAGE_SIZE_INVALID');
  replies = [image(), new Error('private-upload-url')];
  await check('RELAY_VK_UPLOAD_FAILED');
  replies = [image(), new Response('private-body', { status: 500 })];
  await check('RELAY_VK_UPLOAD_FAILED');
  replies = [image(), new Response('private-invalid-json')];
  await check('RELAY_VK_RESPONSE_INVALID');
  replies = [image(), Response.json({ server: 123, photo: '[]', hash: 'private-hash' })];
  await check('RELAY_VK_RESPONSE_INVALID');
  replies = [image(), Response.json({ server: 123, photo: 'uploaded', hash: 'hash' })];
  const result = await handler(event());
  assert.equal(result.statusCode, 200);
  assert.deepEqual(JSON.parse(result.body), { server: 123, photo: 'uploaded', hash: 'hash' });
  const upload = http.mock.calls.at(-1).arguments;
  assert.equal(upload[1].body.get('photo').name, 'photo.png');
  assert.equal(upload[1].body.get('photo').type, 'image/png');
});
