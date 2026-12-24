import assert from 'node:assert/strict';
import test from 'node:test';
import { describeVkFailure, VkApiError } from './vkClient.js';
import { searchVkGroups } from './vkGroupSearch.js';

test('адрес и ID ВК запрашиваются напрямую, название сохраняет пагинацию поиска', async (t) => {
  const calls: URL[] = [];
  const group = { id: 123, screen_name: 'example' };
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    calls.push(url);
    return Response.json({ response: url.pathname.endsWith('getById') ? [group] : { count: 0, items: [] } });
  });
  for (const q of ['123', '-123', 'public123', 'club123', 'event123', 'https://m.vk.ru/club123/?from=search#x', 'vk.com/example', '@example']) {
    assert.deepEqual(await searchVkGroups('token', q, 10, 0), { count: 1, items: [group] });
    const url = calls.at(-1)!;
    assert.equal(url.pathname, '/method/groups.getById');
    assert.equal(url.searchParams.get('group_id'), q.includes('example') ? 'example' : '123');
  }
  await searchVkGroups('token', 'Клуб #1', 10, 5);
  const url = calls.at(-1)!;
  assert.equal(url.pathname, '/method/groups.search');
  assert.equal(url.searchParams.get('q'), 'Клуб #1');
  assert.equal(url.searchParams.get('offset'), '5');
  assert.equal(url.searchParams.get('count'), '10');
});

test('ошибка адреса не подменяется текстовым поиском, отказ авторизации не скрывается', async (t) => {
  let code = 100;
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { error_code: code, error_msg: 'secret' } }));
  assert.deepEqual(await searchVkGroups('secret', 'vk.com/missing', 10, 0), { count: 0, items: [] });
  assert.equal(fetch.mock.callCount(), 1);
  code = 5;
  const log = t.mock.method(console, 'error', () => {});
  await assert.rejects(searchVkGroups('secret', 'club123', 10, 0), (error) => {
    assert.ok(error instanceof VkApiError);
    const failure = describeVkFailure(error, 'user', true);
    assert.equal(failure.code, 'VK_RECONNECT_REQUIRED');
    assert.ok(!failure.message.includes('secret'));
    return true;
  });
  assert.deepEqual(log.mock.calls[0].arguments, ['vk_api_error', JSON.stringify({
    method: 'groups.getById', vkCode: 5, userId: 'user', groupId: '123'
  })]);
});

test('нет повторного входа при отказе в правах, лимите или ошибке стороннего токена', () => {
  for (const vkCode of [6, 7, 15]) {
    assert.equal(describeVkFailure(new VkApiError('refused', { vkCode }), 'user', true).code, 'VK_API_ERROR');
  }
  assert.equal(describeVkFailure(new VkApiError('invalid', { vkCode: 5 }), 'user', false).code, 'VK_API_ERROR');
  assert.equal(describeVkFailure(new VkApiError('missing', { code: 'VK_TOKEN_REQUIRED' }), 'user', true).code, 'VK_RECONNECT_REQUIRED');
});
