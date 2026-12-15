import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { env } from '../config/env.js';
import { DomainError } from '../errors/domainError.js';
import { deleteTelegramMessage, downloadTelegramFile, getTelegramChatPhotoFileId } from './telegramBotClient.js';

// Подменяем HTTPS до сети: проверяем точный запрос и ответы Telegram без настоящего удаления.
test('Telegram deletion checks confirmation, rights, retryable absence and API failures', async (t) => {
  const previous = env.telegramProxyHost;
  env.telegramProxyHost = '';
  let response: { status: number; body: unknown } = { status: 200, body: { ok: true, result: true } };
  const bodies: unknown[] = [];
  const request = t.mock.method(https, 'request', ((options: any, callback: any) => {
    assert.equal(options.hostname, 'api.telegram.org');
    assert.equal(options.path, '/bottest-token/deleteMessage');
    assert.equal(options.method, 'POST');
    const req = new EventEmitter() as any;
    req.end = (body: string) => {
      bodies.push(JSON.parse(body));
      const res = new EventEmitter() as any;
      res.statusCode = response.status;
      callback(res);
      res.emit('data', Buffer.from(JSON.stringify(response.body)));
      res.emit('end');
    };
    return req;
  }) as typeof https.request);
  syncBuiltinESMExports();
  t.after(() => {
    request.mock.restore();
    syncBuiltinESMExports();
    env.telegramProxyHost = previous;
  });

  await deleteTelegramMessage('test-token', '-100123', '456');
  assert.deepEqual(bodies, [{ chat_id: '-100123', message_id: 456 }]);
  for (const [status, description, code] of [
    [400, "Bad Request: message can't be deleted", 'TELEGRAM_DELETE_DENIED'],
    [403, 'Forbidden: bot is not an administrator', 'TELEGRAM_DELETE_DENIED'],
    [401, 'Unauthorized', 'TELEGRAM_BOT_UNAUTHORIZED'],
    [429, 'Too Many Requests', 'TELEGRAM_RATE_LIMITED'],
    [500, 'private-response', 'TELEGRAM_DELETE_UNKNOWN']
  ] as const) {
    response = { status, body: { ok: false, error_code: status, description } };
    await assert.rejects(deleteTelegramMessage('test-token', '-100123', '456'), (error: unknown) => {
      assert.ok(error instanceof DomainError);
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /test-token|private-response/);
      return true;
    });
  }
  response = { status: 200, body: { ok: true, result: false } };
  await assert.rejects(deleteTelegramMessage('test-token', '-100123', '456'), (error: unknown) =>
    error instanceof DomainError && error.code === 'TELEGRAM_DELETE_UNKNOWN');

  response = { status: 400, body: { ok: false, error_code: 400, description: 'Bad Request: message to delete not found' } };
  await deleteTelegramMessage('test-token', '-100123', '456');
  const count = request.mock.calls.length;
  await assert.rejects(deleteTelegramMessage('test-token', '-100123', ''), /определить публикацию/);
  assert.equal(request.mock.calls.length, count);
});

test('Telegram channel avatar is read from getChat and downloaded without exposing the token', async (t) => {
  const previous = env.telegramProxyHost;
  env.telegramProxyHost = '';
  const requests: Array<{ method: string; path: string; body?: string }> = [];
  let filePath = 'photos/avatar.jpg';
  const request = t.mock.method(https, 'request', ((options: any, callback: any) => {
    const req = new EventEmitter() as any;
    let body = '';
    req.end = (value = '') => {
      if (value) body = value;
      requests.push({ method: options.method, path: options.path, body: body || undefined });
      const res = new EventEmitter() as any;
      res.statusCode = 200;
      res.headers = {};
      callback(res);
      if (options.method === 'GET') {
        res.emit('data', Buffer.from([1, 2, 3]));
        res.emit('end');
        return;
      }
      let result: unknown = {};
      if (options.path.endsWith('/getChat')) {
        result = { photo: { big_file_id: 'big-file', small_file_id: 'small-file' } };
      } else if (options.path.endsWith('/getFile')) {
        result = { file_path: filePath };
      }
      res.emit('data', Buffer.from(JSON.stringify({ ok: true, result })));
      res.emit('end');
    };
    return req;
  }) as typeof https.request);
  syncBuiltinESMExports();
  t.after(() => {
    request.mock.restore();
    syncBuiltinESMExports();
    env.telegramProxyHost = previous;
  });

  assert.equal(await getTelegramChatPhotoFileId('avatar-token', '-100123'), 'big-file');
  assert.deepEqual(JSON.parse(requests[0].body!), { chat_id: '-100123' });

  const file = await downloadTelegramFile('avatar-token', 'big-file');
  assert.deepEqual([...file.data], [1, 2, 3]);
  assert.equal(file.contentType, 'image/jpeg');
  assert.equal(requests[1].path, '/botavatar-token/getFile');
  assert.equal(requests[1].method, 'POST');
  assert.equal(requests[2].path, '/file/botavatar-token/photos/avatar.jpg');
  assert.equal(requests[2].method, 'GET');

  filePath = '../secret';
  requests.length = 0;
  await assert.rejects(downloadTelegramFile('avatar-token', 'big-file'), (error: unknown) =>
    error instanceof DomainError && error.code === 'TELEGRAM_FILE_INVALID');
  assert.equal(requests.length, 1);
});
