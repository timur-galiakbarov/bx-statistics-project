import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ShortlistItem } from '../api/types';
import { campaignTotals, channelRatio, cpmOf, formatPlacementDate, moscowDateKey, plural } from './placements';

const item = (overrides: Partial<ShortlistItem>): ShortlistItem => ({
  groupId: 1, channelId: '555', name: 'Площадка', url: 'https://vk.com/club1', photo: null,
  members: 1000, views: 1000, viewsToSubscribers: 10, viewsLower: null, viewsUpper: null, viewsEarly: false,
  sellsAds: 'yes', contacts: [], messageUrl: 'https://vk.com/im?sel=-1', task: '', reason: '', advertisers: '',
  priceHint: null, promoPosts: 0, adsPerWeek: 0, complete: true, samples: [], status: 'new', price: null, note: '',
  priceHistory: [], publishedAt: null, lastPlacement: null, outcome: null,
  addedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  ...overrides
});

test('CPM и сравнение с каналом считаются от просмотров и размера канала', () => {
  assert.equal(cpmOf(4500, 31_400), 143);
  assert.equal(cpmOf(null, 31_400), null);
  assert.equal(cpmOf(4500, null), null);
  assert.equal(channelRatio(124_000, 12_400), '×10 к вашей');
  assert.equal(channelRatio(6_800, 12_400), 'меньше вашей');
  assert.equal(channelRatio(12_000, 12_400), 'как ваша');
  assert.equal(channelRatio(1_000, 0), null);
  assert.equal(channelRatio(1_000, null as unknown as number), null);
});

test('итоги кампании: отказы не в счёте, CPM и цена подписчика — по площадкам с ценой и результатом', () => {
  const totals = campaignTotals([
    item({ groupId: 1, status: 'published', price: 4500, views: 31_400, outcome: {
      ready: true, reason: null, gained: 164, baseline: 3.2, baselineKnown: true, days: 1,
      from: '2026-10-05', to: '2026-10-06', costPerSubscriber: 27.44, costPerThousand: 143
    } }),
    item({ groupId: 2, status: 'agreed', price: 3000, views: 12_400 }),
    item({ groupId: 3, status: 'new', price: null, views: 5000 }),
    item({ groupId: 4, status: 'declined', price: 5000, views: 9000 })
  ]);
  assert.equal(totals.live.length, 3);
  assert.equal(totals.priced.length, 2);
  assert.equal(totals.sum, 7500);
  assert.equal(totals.views, 43_800);
  assert.equal(totals.cpm, 171);
  assert.equal(totals.measured.length, 1);
  assert.equal(totals.gained, 164);
  assert.equal(totals.spent, 4500);
  assert.equal(totals.costPerSubscriber, 27.4);
});

test('кампания без готового результата не выдумывает подписчиков', () => {
  const totals = campaignTotals([item({ status: 'published', price: 4500, outcome: {
    ready: false, reason: 'pending', gained: null, baseline: null, baselineKnown: false, days: 0,
    from: null, to: null, costPerSubscriber: null, costPerThousand: null
  } })]);
  assert.equal(totals.gained, 0);
  assert.equal(totals.spent, 0);
  assert.equal(totals.costPerSubscriber, null);
});

test('русские формы и московская дата среза', () => {
  assert.equal(plural(1, 'подписчик', 'подписчика', 'подписчиков'), 'подписчик');
  assert.equal(plural(3, 'подписчик', 'подписчика', 'подписчиков'), 'подписчика');
  assert.equal(plural(11, 'подписчик', 'подписчика', 'подписчиков'), 'подписчиков');
  assert.equal(moscowDateKey('2026-10-05T21:30:00.000Z'), '2026-10-06');
  assert.equal(moscowDateKey('2026-10-05T09:00:00.000Z'), '2026-10-05');
  assert.equal(formatPlacementDate('2026-10-05T09:00:00.000Z'), '5 октября');
  assert.equal(formatPlacementDate(null), '');
});

test('бюджет учитывает цену без просмотров, а цена подписчика — только размещения с ценой', () => {
  const noViews = campaignTotals([item({ status: 'agreed', price: 1000, views: null })]);
  assert.equal(noViews.sum, 1000);
  assert.equal(noViews.views, 0);
  assert.equal(noViews.cpm, null);

  const mixed = campaignTotals([
    item({ groupId: 1, status: 'published', price: null, outcome: {
      ready: true, reason: null, gained: 100, baseline: 1, baselineKnown: true, days: 1,
      from: '2026-10-05', to: '2026-10-06', costPerSubscriber: null, costPerThousand: null
    } }),
    item({ groupId: 2, status: 'published', price: 500, outcome: {
      ready: true, reason: null, gained: 50, baseline: 1, baselineKnown: true, days: 1,
      from: '2026-10-05', to: '2026-10-06', costPerSubscriber: 10, costPerThousand: null
    } })
  ]);
  assert.equal(mixed.gained, 150);
  assert.equal(mixed.spent, 500);
  assert.equal(mixed.costPerSubscriber, 10);
});
