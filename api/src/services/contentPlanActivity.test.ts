import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { Request } from 'express';
import { ActivityEventModel } from '../models/ActivityEvent.js';
import { UserModel } from '../models/User.js';
import { VisitModel } from '../models/Visit.js';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { DomainError } from '../errors/domainError.js';
import { trackContentPlanOperation } from './contentPlanActivity.js';
import { publishNow, publishDuePost } from './contentPlanPublisher.js';

const userId = '507f1f77bcf86cd799439011';
const postId = '507f1f77bcf86cd799439012';
const req = { user: { id: userId }, header: () => 'visit-123456' } as unknown as Request;
function tracking(t: TestContext) {
  t.mock.method(UserModel, 'findById', () => ({ select: () => ({ lean: async () => ({
    activeTo: new Date(Date.now() + 86400000), hasExactAccessEnd: true, isAdmin: false, enforceAccessRestrictions: false
  }) }) }));
  const events: any[] = [];
  t.mock.method(ActivityEventModel, 'create', async (value: any) => { events.push(value); return value; });
  const users = t.mock.method(UserModel, 'updateOne', async () => ({}));
  const visits = t.mock.method(VisitModel, 'updateOne', async () => ({}));
  return { events, users, visits };
}

test('operation records a request and a passive result without saving input or secrets', async t => {
  const f = tracking(t);
  const result = { token: 'secret', text: 'private' };
  assert.equal(await trackContentPlanOperation(req, 'content_plan_ai_text', async () => result), result);
  assert.deepEqual(f.events.map(e => [e.label, e.passive]), [['start', false], ['success', true]]);
  assert.equal(f.users.mock.calls.length, 1);
  assert.equal(f.visits.mock.calls.length, 1);
  assert.ok(!JSON.stringify(f.events).includes('secret'));
  assert.ok(!JSON.stringify(f.events).includes('private'));
});

test('limit and other errors are separate; rejected operations still reject', async t => {
  const f = tracking(t);
  const limited = new DomainError('private prompt', { code: 'CONTENT_PLAN_AI_LIMIT' });
  await assert.rejects(trackContentPlanOperation(req, 'content_plan_ai_image', async () => { throw limited; }), error => error === limited);
  await assert.rejects(trackContentPlanOperation(req, 'content_plan_connection', async () => { throw new Error('secret token'); }, { platform: 'vk', prefix: 'channel' }));
  assert.deepEqual(f.events.map(e => e.label), ['start', 'limit', 'channel_start', 'channel_error']);
  assert.ok(!JSON.stringify(f.events).includes('private prompt'));
  assert.ok(!JSON.stringify(f.events).includes('secret token'));
});

test('publication failure is passive, while an unclaimed post emits no outcome', async t => {
  const f = tracking(t);
  let claimed = true;
  t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async () => claimed ? {
    _id: postId, userId, channelId: postId, platform: 'vk', attempts: 1
  } : null);
  t.mock.method(ContentPlanPostModel, 'updateOne', async () => ({}));
  t.mock.method(ContentPlanChannelModel, 'findOne', async () => null);
  await assert.rejects(publishNow(userId, postId));
  assert.deepEqual(f.events.map(e => [e.label, e.passive]), [['manual_error', true]]);
  assert.equal(f.users.mock.calls.length, 0);
  assert.equal(f.visits.mock.calls.length, 0);
  claimed = false;
  assert.equal(await publishDuePost(postId), null);
  assert.equal(f.events.length, 1);
});

test('automatic retry failures count only when attempts are exhausted', async t => {
  const f = tracking(t);
  let attempts = 1;
  t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async () => ({ _id: postId, userId, platform: 'vk', attempts }));
  // An early transient failure of the send pipeline must not produce an extra failed publication.
  t.mock.method(ContentPlanPostModel, 'updateOne', async () => { throw new DomainError('retry', { code: 'VK_RATE_LIMITED' }); });
  await assert.rejects(publishDuePost(postId));
  assert.equal(f.events.length, 0);
  attempts = 3;
  await assert.rejects(publishDuePost(postId));
  assert.deepEqual(f.events.map(e => e.label), ['auto_error']);
  assert.equal(f.users.mock.calls.length, 0);
});
