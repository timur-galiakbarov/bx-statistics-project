import assert from 'node:assert/strict';
import test from 'node:test';
import { publishingProgressView, type PublishingProgress } from './contentPlanProgress';

test('retry retains completed frames and 100 percent requires confirmed publication', () => {
  const base: PublishingProgress = { phase: 'uploading', total: 8, completed: 1, current: 2, attempt: 1, maxAttempts: 3 };
  const uploading = publishingProgressView(base, 'ВКонтакте');
  assert.equal(uploading.percent, 12);
  const retrying = publishingProgressView({ ...base, phase: 'retrying', attempt: 2 }, 'ВКонтакте');
  assert.equal(retrying.percent, uploading.percent);
  assert.match(retrying.label, /Фото 2 из 8.*попытка 2 из 3/);
  assert.equal(publishingProgressView({ ...base, phase: 'publishing', completed: 8 }, 'ВКонтакте').percent, 99);
  assert.equal(publishingProgressView({ ...base, phase: 'done', completed: 8 }, 'ВКонтакте').percent, 100);
  assert.equal(publishingProgressView({ ...base, phase: 'failed' }, 'ВКонтакте').failed, true);
  assert.equal(publishingProgressView({ ...base, phase: 'publishing', total: 0, completed: 0 }, 'ВКонтакте').percent, undefined);
});
