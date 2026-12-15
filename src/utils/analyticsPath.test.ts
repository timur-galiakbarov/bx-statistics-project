import assert from 'node:assert/strict';
import test from 'node:test';
import { safeAnalyticsPath } from './analyticsPath';

test('токен приглашения не попадает в адрес для счётчиков', () => {
  const token = 'a'.repeat(43);
  assert.equal(safeAnalyticsPath(`/invite/${token}`), '/invite');
  assert.equal(safeAnalyticsPath('/login', `?next=${encodeURIComponent(`/invite/${token}`)}`), '/login');
  assert.equal(safeAnalyticsPath('/login', '?next=%2Fplacements'), '/login?next=%2Fplacements');
  assert.equal(safeAnalyticsPath('/content-plan', '?cabinet=123'), '/content-plan?cabinet=123');
});
