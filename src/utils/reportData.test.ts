import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CommunityAnalytics, SubscriberHistory, TelegramAnalytics } from '../api/types';
import { buildReportDocument } from './reportData';

const PERIOD = { key: 'month' as const, dateFrom: '2026-11-15', dateTo: '2026-12-14' };
const PREVIOUS = { dateFrom: '2026-10-16', dateTo: '2026-11-14' };

function day(date: string, dayIndex: number) {
  return {
    date,
    dayIndex,
    posts: 1,
    likes: 40,
    reposts: 5,
    comments: 3,
    actions: 48,
    views: 9000,
    er: 4.2,
    averageViews: 9000,
    averageActionsPerPost: 48
  };
}

function statsDay(date: string, dayIndex: number) {
  return { date, dayIndex, reach: 2400, subscribed: 8, unsubscribed: 5 };
}

function post(id: number) {
  return {
    id,
    date: '2026-11-20',
    text: `Публикация ${id}: текст для проверки обрезки в таблице отчёта`,
    url: `https://vk.com/wall-1_${id}`,
    media: [],
    likes: 12,
    reposts: 2,
    comments: 1,
    views: 5000,
    er: 4.2,
    isAd: false,
    contentType: 'Текст'
  };
}

function wall(overrides: Partial<CommunityAnalytics['wall']> = {}): CommunityAnalytics['wall'] {
  return {
    totalPosts: 2,
    periodPosts: 2,
    actions: 96,
    likes: 80,
    reposts: 10,
    comments: 6,
    views: 18000,
    averageActionsPerPost: 48,
    averageActionsPerDay: 48,
    averagePostsPerDay: 1,
    averageViewsPerPost: 9000,
    maxViews: 9000,
    minViews: 9000,
    adsPosts: 0,
    erAverage: 4.2,
    erMax: 4.2,
    availability: { subscribers: true, views: true, likes: true, comments: true, reposts: true, er: true },
    isComplete: true,
    dayGroups: [day('2026-11-20', 1)],
    topPosts: [post(1), post(2)],
    ...overrides
  };
}

function vkAnalytics(wallOverrides: Partial<CommunityAnalytics['wall']> = {}, statsOverrides: Partial<CommunityAnalytics['stats']> = {}): CommunityAnalytics {
  return {
    platform: 'vk',
    period: PERIOD,
    group: { id: 1, name: 'Сообщество', screenName: 'community', membersCount: 12400, url: 'https://vk.com/community', isManagedByCurrentUser: true },
    stats: {
      unavailable: false,
      growth: 10,
      subscribed: 20,
      unsubscribed: 10,
      views: 1000,
      reach: 84300,
      reachSubscribers: 61400,
      dayGroups: [statsDay('2026-11-20', 1)],
      ...statsOverrides
    },
    wall: wall(wallOverrides),
    previous: {
      period: PREVIOUS,
      stats: { growth: 5, reach: 70000, dayGroups: [statsDay('2026-11-10', 1)] },
      wall: { ...wall({ dayGroups: [day('2026-11-10', 1)] }), available: true }
    },
    photos: { total: 0, period: 0, likes: 0, reposts: 0, comments: 0, views: 0 },
    videos: { total: 0, period: 0, likes: 0, reposts: 0, comments: 0, views: 0 },
    warnings: []
  } as unknown as CommunityAnalytics;
}

function history(count: number): SubscriberHistory {
  return {
    platform: 'vk',
    externalId: '1',
    days: 365,
    points: Array.from({ length: count }, (_, index) => ({ date: `2026-11-${String(15 + index).padStart(2, '0')}`, subscribers: 12000 + index * 20, change: index ? 20 : null })),
    periodGrowth: null
  } as SubscriberHistory;
}

function telegramAnalytics(posts: TelegramAnalytics['posts'] = []): TelegramAnalytics {
  return {
    channel: { id: '1', username: 'channel', title: 'Канал', description: '', photo: '', subscribers: 8450, url: 'https://t.me/channel', verified: false, canViewAdminStats: false },
    period: PERIOD,
    summary: { posts: posts.length, views: 0, reactions: 0, comments: 0, forwards: 0, actions: 0, averageViews: 0, averageReachRate: null, engagementRate: 0, postsPerWeek: 0 },
    daily: [],
    previous: {
      period: PREVIOUS,
      summary: { posts: 0, views: 0, reactions: 0, comments: 0, forwards: 0, actions: 0, averageViews: 0, averageReachRate: null, engagementRate: 0, postsPerWeek: 0 },
      daily: [],
      posts: []
    },
    posts
  } as TelegramAnalytics;
}

function telegramPost(id: number): TelegramAnalytics['posts'][number] {
  return {
    id,
    date: '2026-11-20T10:00:00.000Z',
    timestamp: 0,
    text: `Пост ${id}`,
    url: `https://t.me/channel/${id}`,
    views: 1000,
    forwards: 10,
    reactions: 40,
    comments: 2,
    engagement: 52,
    mediaType: 'photo'
  };
}

test('VK без публикаций: средние значения — прочерк, а не ноль', () => {
  const doc = buildReportDocument(vkAnalytics({ periodPosts: 0, topPosts: [], dayGroups: [], erAverage: 0, averageViewsPerPost: 0, actions: 0 }), null, 'vk');
  const er = doc.kpis.find((kpi) => kpi.label === 'ER');
  const views = doc.kpis.find((kpi) => kpi.label === 'Средние просмотры поста');

  assert.equal(er?.value, '—');
  assert.equal(er?.caption, 'Публикаций за период нет');
  assert.equal(views?.value, '—');
  assert.equal(doc.posts.rows.length, 0);
  assert.equal(doc.headline, 'За выбранный период публикаций нет.');
});

test('VK: графики строятся только по доступным данным', () => {
  const withReach = buildReportDocument(vkAnalytics(), history(3), 'vk');
  assert.deepEqual(withReach.charts.map((chart) => chart.key), ['reach', 'engagement', 'subscribers']);

  const withoutStats = buildReportDocument(vkAnalytics({}, { unavailable: true, unavailableReason: 'Access denied', reach: 0, dayGroups: [] }), null, 'vk');
  assert.equal(withoutStats.charts.some((chart) => chart.key === 'reach'), false);
  assert.equal(withoutStats.kpis[0].label, 'Просмотры постов');
  assert.match(withoutStats.kpis[0].value, /^18\s000$/);
  assert.ok(withoutStats.notes.some((note) => note.includes('не отдал статистику сообщества: Access denied')));
});

test('VK: рядом со средними просмотрами — медиана, а ER не соединяет дни без постов', () => {
  const doc = buildReportDocument(vkAnalytics(), null, 'vk');
  const average = doc.kpis.find((kpi) => kpi.label === 'Средние просмотры поста');
  const er = doc.charts.find((chart) => chart.key === 'engagement');
  assert.match(average?.caption ?? '', /Медиана — 5\s000/);
  assert.equal(er?.connectNulls, false);
});

test('VK: график подписчиков требует хотя бы двух срезов', () => {
  const single = buildReportDocument(vkAnalytics(), history(1), 'vk');
  assert.equal(single.charts.some((chart) => chart.key === 'subscribers'), false);
  assert.ok(single.notes.some((note) => note.includes('два ночных среза')));
});

test('VK: таблица публикаций дополняется охватом и сохранениями, только когда они есть', () => {
  const plain = buildReportDocument(vkAnalytics(), null, 'vk');
  assert.deepEqual(plain.posts.columns.map((column) => column.key), ['views', 'reactions', 'er']);

  const rich = buildReportDocument(vkAnalytics({ topPosts: [{ ...post(3), reach: 4200, bookmarks: 7 }] }), null, 'vk');
  assert.deepEqual(rich.posts.columns.map((column) => column.key), ['views', 'reactions', 'er', 'reach', 'bookmarks']);
  assert.match(rich.posts.rows[0].values.reach, /^4\s200$/);
});

test('VK: выводов не больше четырёх', () => {
  const doc = buildReportDocument(vkAnalytics(), history(3), 'vk');
  assert.ok(doc.insights.length > 0);
  assert.ok(doc.insights.length <= 4);
});

test('Telegram: нет публикаций — прочерк, форматы и таблица пустые', () => {
  const doc = buildReportDocument(telegramAnalytics(), null, 'telegram');
  assert.equal(doc.kpis.find((kpi) => kpi.label === 'ER по просмотрам')?.value, '—');
  assert.equal(doc.posts.rows.length, 0);
  assert.equal(doc.platform, 'telegram');
  assert.ok(doc.posts.columns.some((column) => column.key === 'forwards'));
});

test('Telegram: формат поста попадает в рейтинг форматов', () => {
  const doc = buildReportDocument(telegramAnalytics([telegramPost(1), telegramPost(2)]), null, 'telegram');
  assert.equal(doc.extras.formats?.posts[0].contentType, 'Фото');
  assert.equal(doc.posts.rows.length, 2);
});

test('YouTube: скрытые подписчики не показываются числом', () => {
  const youtube = {
    ...vkAnalytics(),
    platform: 'youtube',
    group: { ...vkAnalytics().group, subscribersHidden: true, channelViewCount: 0, publicVideoCount: 0 },
    stats: { ...vkAnalytics().stats, subscriberGrowth: null }
  } as unknown as CommunityAnalytics;
  const doc = buildReportDocument(youtube, null, 'youtube');
  assert.equal(doc.sourceMeta, 'Подписчики скрыты');
  assert.equal(doc.kpis.find((kpi) => kpi.label === 'Просмотры канала')?.value, '0');
});


test('VK: отсутствующий охват не попадает в PDF как ноль или сумма дней', () => {
  const analytics = vkAnalytics({}, { reach: null, reachSubscribers: null });
  const doc = buildReportDocument(analytics, null, 'vk');
  assert.equal(doc.kpis[0].value, '—');
  assert.equal(doc.kpis[0].unavailable, true);
  assert.equal(doc.kpis[0].breakdown, null);
  assert.equal(doc.kpis[0].change, null);
  assert.equal(doc.kpis[1].value, '96');
});

test('VK: отсутствие охвата прошлого периода исключает сравнение, но не текущий охват', () => {
  const analytics = vkAnalytics();
  analytics.previous.stats!.reach = null;
  const kpi = buildReportDocument(analytics, null, 'vk').kpis[0];
  assert.equal(kpi.change, null);
  assert.notEqual(kpi.value, '—');
  assert.equal(kpi.unavailable, false);
});

test('VK: огромный процент охвата заменяется абсолютным приростом с пояснением', () => {
  const analytics = vkAnalytics({}, { reach: 4175 });
  analytics.previous.stats!.reach = 1;
  const doc = buildReportDocument(analytics, null, 'vk');
  assert.equal(doc.kpis[0].change?.absolute, 4174);
  assert.equal(doc.kpis[0].change?.percent, null);
  assert.ok(doc.notes.some((note) => note.includes('Охват в прошлом периоде — 1.')));
  analytics.previous.stats!.reach = 4000;
  assert.notEqual(buildReportDocument(analytics, null, 'vk').kpis[0].change?.percent, null);
});

test('VK: вывод о типичном результате использует медиану всего периода', () => {
  const doc = buildReportDocument(vkAnalytics({
    periodPosts: 12, averageViewsPerPost: 619, medianViewsPerPost: 223,
    topPosts: [{ ...post(1), views: 5508 }, { ...post(2), views: 291 }]
  }), null, 'vk');
  assert.ok(doc.insights.some((insight) => insight.fact.includes('медиана — 223')));
  assert.ok(doc.insights[0].fact.includes('(223)'));
  assert.ok(!doc.insights.some((insight) => insight.action?.includes('просаживают охват')));
});
