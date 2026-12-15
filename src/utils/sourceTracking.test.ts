import assert from 'node:assert/strict';
import test from 'node:test';
import type { SavedGroup } from '../api/types';
import { buildTrackSourceRequest, getSourceTracking, untrackSourcePath } from './sourceTracking';

function group(overrides: Partial<SavedGroup> = {}): SavedGroup {
  return {
    id: 'saved-1',
    source: 'bookmark',
    isTracked: true,
    vkGroupId: '42',
    platform: 'vk',
    externalId: '42',
    name: 'Деньги',
    url: 'https://vk.com/money',
    ...overrides
  };
}

test('находит отслеживаемый источник по платформе и идентификатору', () => {
  const groups = [group()];
  assert.deepEqual(getSourceTracking(groups, { platform: 'vk', externalId: '42' }), { isTracked: true, trackedSince: undefined });
  assert.equal(getSourceTracking(groups, { platform: 'youtube', externalId: '42' }).isTracked, false);
  assert.equal(getSourceTracking(groups, { platform: 'vk', externalId: '43' }).isTracked, false);
});

test('учитывает Telegram-источник и совпадение по username без учёта регистра и @', () => {
  const groups = [group({ platform: 'telegram', externalId: '12345', handle: 'RBC_News', vkGroupId: '12345' })];
  assert.equal(getSourceTracking(groups, { platform: 'telegram', externalId: '12345' }).isTracked, true);
  assert.equal(getSourceTracking(groups, { platform: 'telegram', externalId: '@rbc_news', handle: 'rbc_news' }).isTracked, true);
});

test('не считает сохранённый, но не отслеживаемый источник отслеживаемым', () => {
  assert.equal(getSourceTracking([group({ isTracked: false })], { platform: 'vk', externalId: '42' }).isTracked, false);
});

test('берёт самую раннюю дату среди нескольких записей источника', () => {
  const groups = [
    group({ id: 'new', source: 'free', trackedSince: '2026-11-19T10:00:00.000Z' }),
    group({ id: 'old', trackedSince: '2026-10-01T09:00:00.000Z' })
  ];
  assert.deepEqual(getSourceTracking(groups, { platform: 'vk', externalId: '42' }), {
    isTracked: true,
    trackedSince: '2026-10-01T09:00:00.000Z'
  });
});

test('собирает запрос отслеживания и адрес снятия с handle', () => {
  const source = {
    platform: 'telegram' as const,
    externalId: '12345',
    name: 'РБК',
    handle: '@rbc_news',
    url: 'https://t.me/rbc_news',
    photo: '/photo',
    membersCount: 100
  };
  assert.deepEqual(buildTrackSourceRequest(source), {
    platform: 'telegram',
    group: {
      externalId: '12345',
      name: 'РБК',
      handle: '@rbc_news',
      url: 'https://t.me/rbc_news',
      photo: '/photo',
      membersCount: 100
    }
  });
  assert.equal(untrackSourcePath(source), '/api/account/groups/tracked/telegram/12345?handle=%40rbc_news');
});
