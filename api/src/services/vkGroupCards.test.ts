import assert from 'node:assert/strict';
import test from 'node:test';
import { VkTokenModel } from '../models/VkToken.js';
import type { SavedGroup } from '../store/types.js';
import { refreshSavedSourceCounts } from './savedSourceService.js';
import { getVkGroupCard, getVkGroupCards } from './vkGroupCards.js';
import { vkDiagnostics, vkRequestUser } from './vkDiagnostics.js';
import { vkApiRequest } from './vkClient.js';
import { partnerStatsForUser } from './partnerStatsPause.js';

function source(i: number): SavedGroup {
  const id = String(i);
  return { id: 'saved-' + id, externalId: id, vkGroupId: id, name: id, url: '', platform: 'vk', source: 'bookmark', isTracked: true };
}

test('182 группы, 16 пакетов, повторные чтения с дашборда и из отчёта используют те же карточки', async t => {
  const groups = Array.from({ length: 182 }, (_, i) => source(i + 1));
  const token = 'batch-token';
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: token }) }) }));
  const requests: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    assert.equal(url.pathname, '/method/groups.getById');
    const ids = url.searchParams.get('group_ids')!.split(',');
    assert.ok(ids.length <= 12);
    requests.push(ids);
    return Response.json({ response: [...ids].reverse().map(id => ({ id: +id, name: id, members_count: +id - 1 })) });
  });
  for (let i = 0; i < groups.length; i += 12) {
    const part = groups.slice(i, i + 12);
    const counts = await refreshSavedSourceCounts('batch', part);
    assert.deepEqual(counts, part.map(g => ({ id: g.id, membersCount: Number(g.externalId) - 1 })));
  }
  for (const g of groups) {
    const card = await getVkGroupCard('batch', token, g.externalId, false);
    assert.equal(card?.id, Number(g.externalId));
  }
  assert.equal(requests.length, 16);
  assert.deepEqual(requests.flat(), groups.map(g => g.externalId));
});

test('параллельная строка присоединяется к пакету, пропуски не кешируются, смена ключа и обновление обходят кеш', async t => {
  let n = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    n++;
    return Response.json({ response: [{ id: 8, name: 'Group', members_count: n }] });
  });
  const [batch, single] = await Promise.all([
    getVkGroupCards('a', 'key', ['7', '8', '8']),
    getVkGroupCard('a', 'key', '8', false)
  ]);
  assert.equal(n, 1);
  assert.equal(batch.get('7'), undefined);
  assert.equal(batch.get('8'), single);
  assert.equal(await getVkGroupCard('a', 'key', '7', false), undefined);
  assert.equal((await getVkGroupCard('a', 'key', '8', true))?.members_count, 3);
  assert.equal((await getVkGroupCard('b', 'key', '8', false))?.members_count, 4);
  assert.equal((await getVkGroupCard('a', 'other', '8', false))?.members_count, 5);
});

test('ошибка одной выполняющейся строки не теряет остальные карточки, следующий запрос повторяет пропуск', async t => {
  let n = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++n === 1) return Response.json({ error: { error_code: 10 } });
    return Response.json({ response: [1, 2].map(id => ({ id, name: 'VK', members_count: 0 })) });
  });
  const failed = getVkGroupCard('mixed', 'mixed', '1', false);
  const batch = getVkGroupCards('mixed', 'mixed', ['1', '2']);
  await assert.rejects(failed, { vkCode: 10 });
  assert.deepEqual([...(await batch).keys()], ['2']);
  assert.equal((await getVkGroupCard('mixed', 'mixed', '1', false))?.members_count, 0);
});

test('диагностика разделяет пользователей, реальные попытки, повторы, объединения и паузы без секретов', async t => {
  const output: string[] = [];
  t.mock.method(console, 'info', (event: string, value: string) => {
    assert.equal(event, 'vk_request_stats');
    output.push(value);
  });
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.includes('partnerStats')) return Response.json({ error: { error_code: 9, error_msg: 'secret' } });
    if (++calls === 1) return Response.json({ error: { error_code: 6, error_msg: 'secret' } });
    return Response.json({ response: { items: [] } });
  });
  const wall = () => vkApiRequest('wall.get', 'secret', { owner_id: -1 });
  await vkRequestUser.run('a', async () => {
    await Promise.all([wall(), wall()]);
    const a = partnerStatsForUser('diag');
    const b = partnerStatsForUser('diag');
    const load = (client: typeof a) => client.request('partnerStats.getGeneralStatsTotal', 'secret', {});
    await Promise.all([assert.rejects(load(a)), assert.rejects(load(b))]);
    assert.ok(a.limited && b.limited);
    await assert.rejects(load(a), { vkCode: 9 });
  });
  await vkRequestUser.run('b', wall);
  vkDiagnostics.flush();
  vkDiagnostics.flush();
  assert.equal(output.length, 3);
  assert.ok(!output.join('').includes('secret'));
  const [first, stats, other] = output.map(value => JSON.parse(value));
  assert.deepEqual([first.userId, first.attempts, first.retries, first.success, first.failure, first.joined], ['a', 2, 1, 1, 1, 1]);
  assert.deepEqual(first.errors, { 6: 1 });
  assert.deepEqual([stats.attempts, stats.joined, stats.paused, stats.errors], [1, 1, 1, { 9: 1 }]);
  assert.deepEqual([other.userId, other.attempts], ['b', 1]);
});
