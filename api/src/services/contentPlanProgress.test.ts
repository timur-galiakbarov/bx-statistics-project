import assert from 'node:assert/strict';
import test from 'node:test';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { DomainError } from '../errors/domainError.js';
import { getPostPublishProgress } from './contentPlanProgress.js';

test('progress is available only to the post owner and does not expose publication data', async (t) => {
  const postId = '507f1f77bcf86cd799439011';
  const progress = { phase: 'retrying', current: 2, completed: 1, total: 8, attempt: 2, maxAttempts: 3 };
  const lookup = t.mock.method(ContentPlanPostModel, 'findOne', (filter: any) => ({
    select: (fields: string) => {
      assert.equal(fields, 'status error publishProgress');
      return { lean: async () => filter.userId === 'owner' ? { status: 'publishing', error: '', publishProgress: progress,
        accessToken: 'private-token', text: 'private-content', mediaIds: ['private-media'] } : null };
    }
  }));
  assert.deepEqual(await getPostPublishProgress('owner', postId), { status: 'publishing', error: '', progress });
  await assert.rejects(getPostPublishProgress('other', postId), (error: unknown) => error instanceof DomainError && error.status === 404);
  assert.deepEqual(lookup.mock.calls[1].arguments[0], { _id: postId, userId: 'other' });
  const before = lookup.mock.calls.length;
  await assert.rejects(getPostPublishProgress('owner', 'invalid'), /Пост не найден/);
  assert.equal(lookup.mock.calls.length, before);
});
