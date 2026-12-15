import assert from 'node:assert/strict';
import test from 'node:test';
import { Types } from 'mongoose';
import { SavedGroupModel } from '../models/SavedGroup.js';
import { trackSource, untrackSource } from './accountRepository.js';

function savedGroup(overrides: Record<string, any> = {}) {
  const createdAt = overrides.createdAt ?? new Date('2026-10-01T09:00:00.000Z');
  return {
    _id: new Types.ObjectId(),
    source: 'bookmark' as const,
    isTracked: true,
    trackedSince: createdAt,
    createdAt,
    vkGroupId: '42',
    platform: 'vk' as const,
    externalId: '42',
    name: 'Деньги Сергеевых',
    handle: 'money',
    url: 'https://vk.com/money',
    ...overrides
  };
}

test('отслеживание создаёт закладку с датой и включает isTracked', async (t) => {
  t.mock.method(SavedGroupModel, 'findOne', () => ({ sort: async () => null }));
  const create = t.mock.method(SavedGroupModel, 'create', async (value: Record<string, unknown>) => ({
    _id: new Types.ObjectId(),
    ...value
  }));

  const result = await trackSource('user', {
    platform: 'vk',
    externalId: '42',
    name: 'Деньги Сергеевых',
    handle: 'money'
  });

  assert.equal(result.isTracked, true);
  assert.ok(result.trackedSince);
  const created = create.mock.calls[0].arguments[0] as Record<string, unknown>;
  assert.equal(created.source, 'bookmark');
  assert.equal(created.isTracked, true);
  assert.ok(created.trackedSince instanceof Date);
});

test('повторное отслеживание не меняет дату и не создаёт дубль', async (t) => {
  const active = savedGroup({ trackedSince: new Date('2026-11-19T10:00:00.000Z') });
  t.mock.method(SavedGroupModel, 'findOne', () => ({ sort: async () => active }));
  const create = t.mock.method(SavedGroupModel, 'create', async () => {
    throw new Error('Не должен создаваться дубль');
  });

  const result = await trackSource('user', { platform: 'vk', externalId: '42', name: 'Деньги Сергеевых' });

  assert.equal(result.trackedSince, '2026-11-19T10:00:00.000Z');
  assert.equal(create.mock.calls.length, 0);
});

test('дата из старой записи берётся из createdAt', async (t) => {
  const active = savedGroup({ trackedSince: undefined, createdAt: new Date('2026-09-01T00:00:00.000Z') });
  t.mock.method(SavedGroupModel, 'findOne', () => ({ sort: async () => active }));

  const result = await trackSource('user', { platform: 'vk', externalId: '42' });
  assert.equal(result.trackedSince, '2026-09-01T00:00:00.000Z');
});

test('сохранённый бесплатный источник переиспользуется без новой записи', async (t) => {
  const existing = savedGroup({ source: 'free', isTracked: false, trackedSince: undefined });
  t.mock.method(SavedGroupModel, 'findOne', (query: Record<string, any>) => ({
    sort: async () => {
      if (query.isTracked) return null;
      if (query.source === 'bookmark') return null;
      if (query.source?.$in) return existing;
      return null;
    }
  }));
  const create = t.mock.method(SavedGroupModel, 'create', async () => {
    throw new Error('Дубль не нужен');
  });
  const update = t.mock.method(SavedGroupModel, 'findOneAndUpdate', async (_query: unknown, updateData: Record<string, any>) => ({
    ...existing,
    ...updateData.$set
  }));

  const result = await trackSource('user', { platform: 'vk', externalId: '42', name: 'Деньги Сергеевых' });

  assert.equal(result.source, 'free');
  assert.equal(result.isTracked, true);
  assert.equal(create.mock.calls.length, 0);
  assert.equal(update.mock.calls.length, 1);
  const updateData = update.mock.calls[0]!.arguments[1] as Record<string, any>;
  assert.ok(updateData.$set.trackedSince instanceof Date);
});

test('снятие с отслеживания сохраняет бесплатные записи и удаляет закладки', async (t) => {
  const free = savedGroup({ source: 'free' });
  const bonus = savedGroup({ source: 'bonus' });
  const bookmark = savedGroup({ source: 'bookmark' });
  t.mock.method(SavedGroupModel, 'find', () => ({
    select: () => ({ lean: async () => [free, bonus, bookmark] })
  }));
  const update = t.mock.method(SavedGroupModel, 'updateMany', async () => ({ modifiedCount: 2 }));
  const remove = t.mock.method(SavedGroupModel, 'deleteMany', async () => ({ deletedCount: 1 }));

  const removed = await untrackSource('user', 'vk', '42', 'money');

  assert.equal(removed, 3);
  const updateQuery = update.mock.calls[0]!.arguments[0] as Record<string, any>;
  const removeQuery = remove.mock.calls[0]!.arguments[0] as Record<string, any>;
  assert.deepEqual(updateQuery._id.$in, [free._id, bonus._id]);
  assert.deepEqual(removeQuery._id.$in, [bookmark._id]);
});

test('поиск источника учитывает username и платформу', async (t) => {
  const find = t.mock.method(SavedGroupModel, 'findOne', (query: Record<string, any>) => ({
    sort: async () => {
      assert.equal(query.platform, undefined, 'Telegram ищется в $or по платформе');
      assert.ok(query.$or.some((clause: Record<string, any>) => clause.platform === 'telegram' && clause.handle?.$regex));
      return null;
    }
  }));
  t.mock.method(SavedGroupModel, 'create', async (value: Record<string, any>) => ({ _id: new Types.ObjectId(), ...value }));

  await trackSource('user', {
    platform: 'telegram',
    externalId: '12345',
    name: 'РБК',
    handle: '@rbc_news'
  });

  assert.equal(find.mock.calls.length, 3);
});
