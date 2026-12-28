import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { Types } from 'mongoose';
import { SavedGroupModel } from '../models/SavedGroup.js';
import { VkTokenModel } from '../models/VkToken.js';
import { ChannelSnapshotModel } from '../models/ChannelSnapshot.js';
import { getAnalyticsPeriod } from './analyticsUtils.js';
import { getStatsForPeriod, isCommunityAnalyticsCacheable, type CommunityAnalyticsResult } from './analyticsService.js';
import { getDashboardSummary, getDashboardSummaryItem, isDashboardSummaryItemCacheable, loadVkDashboardStats, type DashboardSummaryItem } from './dashboardService.js';
import type { PartnerStatsRequest } from './partnerStatsClient.js';
import { VkApiError } from './vkClient.js';

const period = getAnalyticsPeriod('custom', '2026-11-01', '2026-11-02', new Date('2026-11-10T12:00:00Z'));
const fields = 'reach,views,subscribe_action,unsubscribe_action';
const intervals = [
  { period_from: period.unixFrom, owner: { reach: { all: 15, subscribers: 10 }, views: { all: 100 }, subscribe_action: 3, unsubscribe_action: 1 } },
  { period_from: period.unixFrom + 86_400, owner: { reach: { all: 11, subscribers: 9 }, views: { all: 73 }, subscribe_action: 2, unsubscribe_action: 0 } }
];

function statsRequest(total: unknown, failureCode?: number): PartnerStatsRequest {
  return (async (method: string) => {
    if (method.endsWith('ByPeriod')) return intervals;
    if (failureCode) throw new VkApiError('Statistics failed', { vkCode: failureCode });
    return total;
  }) as PartnerStatsRequest;
}

function dashboardItem(stats: Awaited<ReturnType<typeof loadVkDashboardStats>>): DashboardSummaryItem {
  return {
    savedGroupId: 'test', source: 'bookmark', platform: 'vk', group: { id: 1, name: 'Test' },
    membersCount: 74, isManagedByUser: true, statsAvailable: !stats.unavailable,
    growth: { total: stats.subscribed - stats.unsubscribed, subscribed: stats.subscribed, unsubscribed: stats.unsubscribed },
    traffic: { views: stats.views }, reach: { total: stats.reach, subscribers: stats.reachSubscribers },
    activity: { likes: 0, reposts: 0, comments: 0 }, snapshotGrowth: null, warnings: [], error: null
  };
}

test('дашборд берёт охват только из итогов VK, а не из суммы дневных значений', async () => {
  const stats = await loadVkDashboardStats('token', 1, period, fields, statsRequest({ owner: { reach: { all: 17, subscribers: 11 }, views: { all: 173 } } }));
  assert.equal(stats.reach, 17);
  assert.equal(stats.reachSubscribers, 11);
  assert.equal(isDashboardSummaryItemCacheable(dashboardItem(stats)), true);
});

for (const code of [3, 7, 10, 15]) {
  test(`дашборд сохраняет просмотры и прирост при ошибке итогов ${code}, но не подменяет охват суммой`, async () => {
    const stats = await loadVkDashboardStats('token', 1, period, fields, statsRequest(null, code));
    assert.deepEqual(stats, { unavailable: false, views: 173, subscribed: 5, unsubscribed: 1, reach: null, reachSubscribers: null });
    assert.equal(isDashboardSummaryItemCacheable(dashboardItem(stats)), false);
  });
}

test('недоступная статистика без поля error не считается готовой записью кеша', async () => {
  const request = (async () => { throw new VkApiError('Internal server error', { vkCode: 10 }); }) as PartnerStatsRequest;
  const stats = await loadVkDashboardStats('token', 1, period, fields, request);
  assert.equal(stats.unavailable, true);
  const item = dashboardItem(stats);
  assert.equal(item.error, null);
  assert.equal(isDashboardSummaryItemCacheable(item), false);
  assert.equal(isDashboardSummaryItemCacheable({ ...item, reach: { total: 0, subscribers: 0 } }), false);
  assert.equal(isDashboardSummaryItemCacheable({ ...item, statsAvailable: true, reach: { total: 0, subscribers: 0 } }), true);
});

test('аналитика сохраняет дневной график и просмотры без итогового охвата и сообщает об этом', async () => {
  const warnings: string[] = [];
  let unavailable = false;
  const stats = await getStatsForPeriod('token', 1, period, () => { unavailable = true; }, warnings, statsRequest(null, 10));
  assert.equal(unavailable, false);
  assert.equal(stats.views, 173);
  assert.equal(stats.subscribed - stats.unsubscribed, 4);
  assert.equal(stats.reach, null);
  assert.equal(stats.reachSubscribers, null);
  assert.deepEqual(stats.dayGroups.map(day => day.reach), [15, 11]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /не складываются/);
});

test('нулевой итоговый охват остаётся нулём, а отсутствующие поля не заменяются суммой дней', async () => {
  for (const owner of [{ reach: { all: 0, subscribers: 0 } }, { reach: { all: 17 } }, {}]) {
    const request = statsRequest({ owner });
    const dashboard = await loadVkDashboardStats('token', 1, period, fields, request);
    const analytics = await getStatsForPeriod('token', 1, period, () => {}, [], request);
    for (const stats of [dashboard, analytics]) {
      assert.equal(stats.reach, owner.reach?.all ?? null);
      assert.equal(stats.reachSubscribers, owner.reach?.subscribers ?? null);
    }
  }
});

test('ошибки ограничения частоты запросов не маскируются отсутствием охвата', async () => {
  const request = statsRequest(null, 6);
  await assert.rejects(loadVkDashboardStats('token', 1, period, fields, request), { vkCode: 6 });
  await assert.rejects(getStatsForPeriod('token', 1, period, () => {}, [], request), { vkCode: 6 });
});

test('аналитика не кеширует отказы и отсутствие охвата ни в одном из сравниваемых периодов', () => {
  const complete = {
    stats: { unavailable: false, reach: 17, reachSubscribers: 11 },
    previous: { stats: { reach: 10 } }
  } as CommunityAnalyticsResult;
  assert.equal(isCommunityAnalyticsCacheable(complete), true);
  assert.equal(isCommunityAnalyticsCacheable({ ...complete, vkStatsLimited: true }), false);
  assert.equal(isCommunityAnalyticsCacheable({ ...complete, stats: { ...complete.stats, unavailable: true } }), false);
  assert.equal(isCommunityAnalyticsCacheable({ ...complete, stats: { ...complete.stats, reach: null } }), false);
  assert.equal(isCommunityAnalyticsCacheable({ ...complete, stats: { ...complete.stats, reachSubscribers: null } }), false);
  assert.equal(isCommunityAnalyticsCacheable({ ...complete, previous: { ...complete.previous, stats: null } }), false);
  assert.equal(isCommunityAnalyticsCacheable({ ...complete, previous: { ...complete.previous, stats: { ...complete.previous.stats!, reach: null } } }), false);
});

for (const { mode, failDays } of [
  { mode: 'row', failDays: false }, { mode: 'summary', failDays: false },
  { mode: 'row', failDays: true }, { mode: 'summary', failDays: true }
] as const) {
  test(`дашборд ${mode}, отказ ${failDays ? 'обоих методов' : 'итогов'}: следующая загрузка восстанавливает данные, полный ответ кешируется`, async (t) => {
    t.after(() => mock.restoreAll());
    const userId = new Types.ObjectId().toString();
    const savedGroupId = new Types.ObjectId();
    mock.method(SavedGroupModel, 'find', () => ({ sort: () => ({ lean: async () => [{
      _id: savedGroupId, userId, platform: 'vk', externalId: '1', vkGroupId: '1',
      source: 'bookmark', name: 'Test', isTracked: true
    }] }) }));
    mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'test-token' }) }) }));
    mock.method(ChannelSnapshotModel, 'find', () => ({ sort: () => ({ lean: async () => [] }) }));
    mock.method(ChannelSnapshotModel, 'findOne', () => ({ sort: () => ({ lean: async () => null }) }));
    let totalRequests = 0;
    mock.method(globalThis, 'fetch', async (input: string) => {
      const method = new URL(input).pathname.split('/').at(-1);
      if (method === 'partnerStats.getGeneralStatsTotal') {
        totalRequests++;
        return Response.json(totalRequests === 1
          ? { error: { error_code: 10, error_msg: 'Internal server error' } }
          : { response: { owner: { reach: { all: 17, subscribers: 11 }, views: { all: 173 } } } });
      }
      if (method === 'partnerStats.getGeneralStatsByPeriod') return Response.json(failDays
        ? { error: { error_code: 10, error_msg: 'Internal server error' } }
        : { response: intervals });
      if (method === 'groups.get') return Response.json({ response: { count: 1, items: [1] } });
      if (method === 'groups.getById') return Response.json({ response: [{ id: 1, name: 'Test', members_count: 74 }] });
      if (method === 'wall.get') return Response.json({ response: { count: 0, items: [] } });
      throw new Error(`Unexpected request: ${method}`);
    });
    const load = () => mode === 'row'
      ? getDashboardSummaryItem(userId, String(savedGroupId), 'last7days')
      : getDashboardSummary(userId, 'last7days');
    const first = (await load()).groups[0];
    assert.equal(first.statsAvailable, !failDays);
    assert.equal(first.traffic.views, failDays ? 0 : 173);
    assert.equal(first.reach.total, null);
    const second = (await load()).groups[0];
    assert.equal(second.reach.total, 17);
    assert.equal(second.reach.subscribers, 11);
    assert.equal(totalRequests, 2);
    assert.deepEqual((await load()).groups[0], second);
    assert.equal(totalRequests, 2);
  });
}

test('при лимите обоих методов сохраняем свежую стену и берём показатели только того же периода и тарифа', async t => {
  const userId = new Types.ObjectId().toString();
  const id = new Types.ObjectId();
  t.mock.method(SavedGroupModel, 'find', () => ({ sort: () => ({ lean: async () => [{
    _id: id, userId, platform: 'vk', externalId: '1', vkGroupId: '1', source: 'bookmark', name: 'Test', isTracked: true
  }] }) }));
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'limited-user' }) }) }));
  t.mock.method(ChannelSnapshotModel, 'find', () => ({ sort: () => ({ lean: async () => [] }) }));
  t.mock.method(ChannelSnapshotModel, 'findOne', () => ({ sort: () => ({ lean: async () => null }) }));
  let limited = false;
  let wallFailed = false;
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const method = new URL(input).pathname.split('/').at(-1)!;
    if (method === 'groups.get') return Response.json({ response: { count: 1, items: [1] } });
    if (method === 'groups.getById') return Response.json({ response: [{ id: 1, name: 'Test', members_count: limited ? 90 : 74 }] });
    if (method === 'wall.get' && !wallFailed) return Response.json({ response: { count: 1, items: [
      { date: Math.floor(Date.now() / 1000), likes: { count: limited ? 9 : 5 } }
    ] } });
    if (method === 'wall.get' || limited) return Response.json({ error: { error_code: 9, error_msg: 'Flood control' } });
    return Response.json({ response: { owner: { reach: { all: 17, subscribers: 11 }, views: { all: 173 } } } });
  });
  const load = async (period = 'last7days', full = true) =>
    (await getDashboardSummaryItem(userId, String(id), period, true, full)).groups[0];
  const initial = await load();
  assert.equal(initial.activity.likes, 5);
  wallFailed = true;
  const brokenWall = await load();
  assert.equal(brokenWall.activity.likes, 5);
  assert.ok(brokenWall.cachedMetricsAt);
  wallFailed = false;
  limited = true;
  const recovered = await load();
  assert.equal(recovered.membersCount, 90);
  assert.equal(recovered.activity.likes, 9);
  assert.equal(recovered.traffic.views, 173);
  assert.ok(recovered.cachedMetricsAt);
  assert.equal(isDashboardSummaryItemCacheable(recovered), false);
  for (const row of [await load('yesterday'), await load('last7days', false)]) {
    assert.equal(row.cachedMetricsAt, undefined);
    assert.equal(row.statsAvailable, false);
    assert.equal(row.reach.total, null);
  }
});
