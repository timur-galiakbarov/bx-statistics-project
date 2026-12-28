import assert from 'node:assert/strict';
import test from 'node:test';
import { isVkPermissionDeniedError, isVkStatsUnavailableError, VkApiError, vkApiRequest } from './vkClient.js';

test('recognizes VK permission-denied responses used for restricted community statistics', () => {
  assert.equal(isVkPermissionDeniedError(new VkApiError('Permission denied', { vkCode: 7 })), true);
  assert.equal(isVkPermissionDeniedError(new VkApiError('Access denied', { vkCode: 15 })), true);
});

test('does not hide unrelated VK errors as unavailable statistics', () => {
  assert.equal(isVkPermissionDeniedError(new VkApiError('Too many requests', { vkCode: 6 })), false);
  assert.equal(isVkPermissionDeniedError(new Error('Access denied')), false);
});

test('treats VK internal error from stats.get as unavailable statistics', () => {
  assert.equal(isVkStatsUnavailableError(new VkApiError('Internal server error', { vkCode: 10 })), true);
  assert.equal(isVkStatsUnavailableError(new VkApiError('Access denied', { vkCode: 15 })), true);
  assert.equal(isVkStatsUnavailableError(new VkApiError('Too many requests', { vkCode: 6 })), false);
  assert.equal(isVkPermissionDeniedError(new VkApiError('Internal server error', { vkCode: 10 })), false);
});

test('treats a disabled or unknown VK method as unavailable statistics', () => {
  assert.equal(isVkStatsUnavailableError(new VkApiError('Unknown method passed', { vkCode: 3 })), true);
  assert.equal(isVkPermissionDeniedError(new VkApiError('Unknown method passed', { vkCode: 3 })), false);
});

test('счётчики, стена и статистика делят очередь ключа, другие ключи независимы', async t => {
  const starts: number[] = [];
  let unblock!: () => void;
  const gate = new Promise<void>(resolve => { unblock = resolve; });
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.searchParams.get('access_token') === 'other') return Response.json({ response: 2 });
    starts.push(performance.now());
    if (starts.length === 1) await gate;
    return Response.json({ response: 1 });
  });
  const jobs = ['groups.getById', 'wall.get', 'partnerStats.getGeneralStatsTotal']
    .map(method => vkApiRequest(method, 'shared', {}));
  assert.equal(await vkApiRequest('groups.get', 'other', {}), 2);
  assert.equal(starts.length, 1);
  unblock();
  assert.deepEqual(await Promise.all(jobs), [1, 1, 1]);
  assert.ok(starts[1] - starts[0] >= 340 && starts[2] - starts[1] >= 340);
});
