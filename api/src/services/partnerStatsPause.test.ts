import assert from 'node:assert/strict';
import test from 'node:test';
import { VkTokenModel } from '../models/VkToken.js';
import { SnapshotSourceModel } from '../models/SnapshotSource.js';
import { PostSnapshotModel } from '../models/PostSnapshot.js';
import { getCommunityAnalytics, isCommunityAnalyticsCacheable } from './analyticsService.js';
import { loadVkDashboardStats } from './dashboardService.js';
import { partnerStatsForUser } from './partnerStatsPause.js';
import { VkApiError } from './vkClient.js';
import { redis } from './redis.js';

const method = 'partnerStats.getGeneralStatsTotal';
const paused = { vkCode: 9, code: 'VK_STATS_PAUSED' };

test('пауза общая для запросов пользователя, растёт до 6 часов и сбрасывается после успеха', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  let flood = true;
  async function send<T>() {
    calls++;
    if (flood) throw new VkApiError('Flood control', { vkCode: 9 });
    return {} as T;
  }
  const load = (id = 'one') => partnerStatsForUser(id, send).request(method, 'token', {});
  await Promise.all([assert.rejects(load(), paused), assert.rejects(load(), paused)]);
  assert.equal(calls, 1);
  await assert.rejects(load('other'), paused);
  assert.equal(calls, 2);
  for (const minutes of [15, 60, 360, 360]) {
    const before: number = calls;
    now += minutes * 60_000 - 1;
    await assert.rejects(load(), paused);
    assert.equal(calls, before);
    now++;
    await assert.rejects(load(), paused);
    assert.equal(calls, before + 1);
  }
  now += 360 * 60_000;
  flood = false;
  await load();
  flood = true;
  await assert.rejects(load(), paused);
  now += 15 * 60_000;
  flood = false;
  await load();
});

test('Redis сохраняет паузу без токена и удаляет её при восстановлении', async t => {
  t.mock.getter(redis, 'isReady', () => true);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let value: string | null = JSON.stringify({ until: now + 100, level: 0 });
  t.mock.method(redis, 'get', async () => value);
  t.mock.method(redis, 'set', async (key: string, data: string) => {
    assert.equal(key, 'vk:partnerStats:pause:redis-test');
    value = data;
  });
  const remove = t.mock.method(redis, 'del', async () => 1);
  let count = 0;
  const load = () => partnerStatsForUser('redis-test', async <T>() => {
    if (++count === 1) throw new VkApiError('Flood control', { vkCode: 9 });
    return {} as T;
  }).request(method, 'secret', {});
  await assert.rejects(load(), paused);
  assert.equal(count, 0);
  now += 100;
  await assert.rejects(load(), paused);
  assert.deepEqual(JSON.parse(value), { until: now + 3600000, level: 1 });
  now += 3600000;
  await load();
  assert.equal(remove.mock.callCount(), 1);
});

test('отчёт, обновление и главная сохраняют публичные данные без повторного partnerStats', async t => {
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'test' }) }) }));
  t.mock.method(SnapshotSourceModel, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(PostSnapshotModel, 'find', () => ({ lean: async () => [] }));
  let stats = 0, walls = 0;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const name = new URL(input).pathname.split('/').at(-1)!;
    if (name.startsWith('partnerStats.')) {
      stats++;
      return Response.json({ error: { error_code: 9, error_msg: 'Flood control' } });
    }
    if (name === 'groups.getById') return Response.json({ response: [{ id: 33, name: 'Group', members_count: 250 }] });
    if (name === 'wall.get') {
      walls++;
      return Response.json({ response: { count: 1, items: [
        { id: 1, date: Math.floor(Date.now() / 1000), views: { count: 82 }, likes: { count: 4 } }
      ] } });
    }
    return Response.json({ response: { count: 0, items: [] } });
  });
  for (const refresh of [false, true, false]) {
    const data = await getCommunityAnalytics('report', '33', 'week', undefined, undefined, refresh);
    assert.equal(data.vkStatsLimited, true);
    assert.equal(data.stats.unavailable, true);
    assert.equal(data.stats.reach, null);
    assert.equal(data.wall.views, 82);
    assert.equal(data.wall.likes, 4);
    assert.equal(data.group.membersCount, 250);
    assert.equal(isCommunityAnalyticsCacheable(data), false);
  }
  const dashboard = partnerStatsForUser('report');
  const end = Math.floor(Date.now() / 1000);
  const item = await loadVkDashboardStats('test', 99, { unixFrom: end - 86400, unixTo: end }, 'reach', dashboard.request);
  assert.equal(item.unavailable, true);
  assert.equal(dashboard.limited, true);
  assert.equal(walls, 3);
  assert.equal(stats, 1);
});
