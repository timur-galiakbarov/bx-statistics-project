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
const days = 'partnerStats.getGeneralStatsByPeriod';
const paused = { vkCode: 9, code: 'VK_STATS_PAUSED' };

test('пауза действует для одного метода пользователя, растёт до 6 часов и сбрасывается после успеха', async t => {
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

test('разные методы разных отчётов пользователя выполняются в одной очереди', async () => {
  const events: string[] = [];
  async function send<T>(name: string) {
    events.push('start ' + name);
    await new Promise<void>(resolve => setImmediate(resolve));
    events.push('end ' + name);
    return {} as T;
  }
  await Promise.all([method, days].map(name => partnerStatsForUser('queue', send).request(name, 'token', {})));
  assert.deepEqual(events, ['start ' + method, 'end ' + method, 'start ' + days, 'end ' + days]);
});

test('успех одного метода не снимает паузу и не сбрасывает ступень другого', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const calls: string[] = [];
  async function send<T>(name: string) {
    calls.push(name);
    if (name === method) throw new VkApiError('Flood control', { vkCode: 9 });
    return {} as T;
  }
  const load = (name: string) => partnerStatsForUser('independent', send).request(name, 'token', {});
  await assert.rejects(load(method), paused);
  await load(days);
  await assert.rejects(load(method), paused);
  now += 15 * 60_000;
  await load(days);
  await assert.rejects(load(method), paused);
  now += 15 * 60_000;
  await assert.rejects(load(method), paused);
  assert.deepEqual(calls, [method, days, days, method]);
});

test('Redis сохраняет паузу без токена и удаляет её при восстановлении', async t => {
  t.mock.getter(redis, 'isReady', () => true);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let value: string | null = JSON.stringify({ until: now + 100, level: 0 });
  t.mock.method(redis, 'get', async () => value);
  t.mock.method(redis, 'set', async (key: string, data: string) => {
    assert.equal(key, `vk:partnerStats:pause:redis-test:${method}`);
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

for (const failDays of [false, true]) {
  test(`отчёт, обновление и главная при коде 9 от ${failDays ? 'обоих общих методов' : 'итогов'}`, async t => {
    const userId = failDays ? 'both-paused' : 'total-paused';
    t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'test' }) }) }));
    t.mock.method(SnapshotSourceModel, 'findOne', () => ({ lean: async () => null }));
    t.mock.method(PostSnapshotModel, 'find', () => ({ lean: async () => [] }));
    const calls: string[] = [];
    let walls = 0;
    t.mock.method(globalThis, 'fetch', async (input: string) => {
      const name = new URL(input).pathname.split('/').at(-1)!;
      if (name.startsWith('partnerStats.')) {
        calls.push(name);
        if (name === days && !failDays) {
          return Response.json({ response: [{ period_from: 1, owner: { views: { all: 42 }, subscribe_action: 3 } }] });
        }
        if (name !== method && name !== days) return Response.json({ response: [] });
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
      const data = await getCommunityAnalytics(userId, '33', 'week', undefined, undefined, refresh);
      assert.equal(data.vkStatsLimited, true);
      assert.equal(data.stats.unavailable, failDays);
      if (!failDays) assert.equal(data.stats.views, 42);
      assert.equal(data.stats.reach, null);
      assert.equal(data.wall.views, 82);
      assert.equal(data.wall.likes, 4);
      assert.equal(data.group.membersCount, 250);
      assert.equal(isCommunityAnalyticsCacheable(data), false);
    }
    const dashboard = partnerStatsForUser(userId);
    const end = Math.floor(Date.now() / 1000);
    const item = await loadVkDashboardStats('test', 99, { unixFrom: end - 86400, unixTo: end }, 'reach', dashboard.request);
    assert.equal(item.unavailable, failDays);
    assert.equal(item.reach, null);
    if (!failDays) {
      assert.equal(item.views, 42);
      assert.equal(item.subscribed, 3);
      assert.ok(calls.includes('partnerStats.getContentStatsByPeriod'));
      assert.ok(calls.includes('partnerStats.getContentStatsAllTime'));
    }
    assert.equal(dashboard.limited, true);
    assert.equal(walls, 3);
    assert.equal(calls.filter(name => name === method).length, 1);
    if (failDays) assert.deepEqual(calls, [days, method]);
  });
}
