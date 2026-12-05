const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { test } = require('node:test');
const { handler } = require('./index.js');

test('relay rejects unsigned requests and destinations outside VK', async (t) => {
  t.mock.method(console, 'info', () => undefined);
  t.mock.method(console, 'error', () => undefined);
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
  t.mock.method(console, 'info', () => undefined);
  t.mock.method(console, 'error', () => undefined);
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
  const saved = JSON.parse(result.body);
  assert.deepEqual({ server: saved.server, photo: saved.photo, hash: saved.hash }, { server: 123, photo: 'uploaded', hash: 'hash' });
  assert.equal(saved.diagnostics.relayVersion, 'photo-diagnostics-v1');
  const upload = http.mock.calls.at(-1).arguments;
  assert.equal(upload[1].body.get('photo').name, 'photo.png');
  assert.equal(upload[1].body.get('photo').type, 'image/png');
});

test('relay logs correlated upstream details and never logs raw requests, images or errors', async (t) => {
  const errors = t.mock.method(console, 'error', () => undefined);
  const info = t.mock.method(console, 'info', () => undefined);
  const previous = { secret: process.env.VK_PHOTO_RELAY_SECRET, bucket: process.env.CONTENT_PLAN_MEDIA_BUCKET };
  process.env.VK_PHOTO_RELAY_SECRET = 'private-secret';
  process.env.CONTENT_PLAN_MEDIA_BUCKET = 'test-bucket';
  t.after(() => {
    for (const [key, value] of [['VK_PHOTO_RELAY_SECRET', previous.secret], ['CONTENT_PLAN_MEDIA_BUCKET', previous.bucket]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const requestId = 'c148504a-8d28-4a43-8273-c0098bb49638';
  const body = JSON.stringify({ requestId, expiresAt: Date.now() + 30_000,
    source: 'https://storage.yandexcloud.net/test-bucket/content-plan/test?private-signature',
    destination: 'https://upload.vk.com/photo?private-upload-key' });
  const event = { body, headers: { 'X-Socstat-Signature': createHmac('sha256', 'private-secret').update(body).digest('hex') } };
  // Достаточно заголовка PNG: обработчик только читает его для диагностики, не меняя файл.
  const bytes = Buffer.alloc(32);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(1254, 16); bytes.writeUInt32BE(1254, 20);
  const image = () => new Response(bytes, { headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length) } });
  let replies = [];
  t.mock.method(globalThis, 'fetch', async () => {
    const result = replies.shift();
    if (result instanceof Error) throw result;
    assert.ok(result);
    return result;
  });
  const run = async () => {
    const result = await handler(event);
    const response = JSON.parse(result.body);
    assert.equal(result.statusCode, 502);
    assert.equal(response.requestId, requestId);
    const log = JSON.parse(errors.mock.calls.at(-1).arguments[0]);
    assert.equal(log.requestId, requestId);
    assert.equal(typeof log.durationMs, 'number');
    assert.doesNotMatch(JSON.stringify(errors.mock.calls), /private-/);
    assert.doesNotMatch(JSON.stringify(info.mock.calls), /private-/);
    assert.equal(replies.length, 0);
    return log;
  };
  replies = [image(), Response.json({ server: 123, photo: '[]', hash: '', extra: 'private-payload' })];
  const empty = await run();
  assert.equal(empty.stage, 'RELAY_VK_RESPONSE_INVALID');
  assert.equal(empty.sourceStatus, 200);
  assert.equal(empty.sourceType, 'png');
  assert.equal(empty.detectedFormat, 'png');
  assert.equal(empty.actualBytes, 32);
  assert.equal(empty.width, 1254);
  assert.equal(empty.height, 1254);
  assert.equal(empty.vkStatus, 200);
  assert.equal(empty.photoState, 'empty-array');
  assert.equal(empty.photoLength, 2);
  assert.equal(empty.hashPresent, false);

  replies = [image(), new Response('private-error-page', { status: 503, headers: { 'Content-Type': 'text/html' } })];
  const html = await run();
  assert.equal(html.vkStatus, 503);
  assert.equal(html.vkBodyFormat, 'invalid-json');
  assert.equal(html.vkResponseType, 'html');

  replies = [image(), Response.json({ error: { error_code: 100, error_msg: 'private-token' } })];
  assert.equal((await run()).vkUploadErrorCode, 100);

  replies = [image(), new TypeError('private-request-url', { cause: Object.assign(new Error('private-cause'), { code: 'ECONNRESET' }) })];
  const network = await run();
  assert.equal(network.networkCode, 'ECONNRESET');
  assert.equal(network.exceptionType, 'TypeError');

  replies = [image(), new DOMException('private-upload-url', 'TimeoutError')];
  assert.equal((await run()).exceptionType, 'TimeoutError');

  for (const photo of ['', ' ', '[ ]']) {
    replies = [image(), Response.json({ server: 123, photo, hash: 'private-hash' })];
    assert.ok(['empty', 'empty-array'].includes((await run()).photoState));
  }
  const unsigned = await handler({ headers: { 'X-Socstat-Request-Id': requestId } });
  assert.equal(unsigned.statusCode, 403);
  assert.equal(JSON.parse(errors.mock.calls.at(-1).arguments[0]).requestId, requestId);
});
