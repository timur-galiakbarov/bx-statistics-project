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
