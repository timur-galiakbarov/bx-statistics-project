import assert from 'node:assert/strict';
import test from 'node:test';
import type { SavedGroup } from '../api/types';
import { dashboardRowKey, takeDashboardRow } from './dashboardQueue';

test('при прокрутке 182 групп сначала загружаются видимые, без повторов', () => {
  const groups = Array.from({ length: 182 }, (_, i) => ({
    id: String(i), externalId: String(i), platform: 'vk', source: 'bookmark'
  } as SavedGroup));
  const pending = [...groups];
  const visible = new Set(['90', '91']);
  assert.equal(takeDashboardRow(pending, visible).id, '90');
  visible.clear();
  visible.add('181');
  assert.equal(takeDashboardRow(pending, visible).id, '181');
  assert.equal(takeDashboardRow(pending, visible).id, '0');
  assert.equal(new Set(pending.map(dashboardRowKey)).size, 179);
  assert.notEqual(dashboardRowKey(groups[0]), dashboardRowKey({ ...groups[0], externalId: 'new' }));
});

test('без прокрутки очередь отдаёт все 182 группы ровно один раз', () => {
  const pending = Array.from({ length: 182 }, (_, i) => ({ id: String(i) } as SavedGroup));
  const visible = new Set(pending.slice(0, 10).map(group => group.id));
  const expected = pending.map(group => group.id);
  const loaded: string[] = [];
  while (pending.length) loaded.push(takeDashboardRow(pending, visible).id);
  assert.deepEqual(loaded, expected);
});
