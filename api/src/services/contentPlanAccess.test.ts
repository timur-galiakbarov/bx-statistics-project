import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DomainError } from '../errors/domainError.js';
import { UserModel } from '../models/User.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { ActivityEventModel } from '../models/ActivityEvent.js';
import { assertContentPlanPublishAccess } from './contentPlanAccess.js';
import { createPost, updatePost } from './contentPlanService.js';
import { publishNow, publishDuePost } from './contentPlanPublisher.js';

const userId = '507f1f77bcf86cd799439011';
const channelId = '507f1f77bcf86cd799439012';
const postId = '507f1f77bcf86cd799439013';
const now = Date.parse('2026-12-10T12:00:00Z');
const expired = () => ({ activeTo: new Date(now - 60_000), hasExactAccessEnd: true, isAdmin: false, enforceAccessRestrictions: false });
const active = () => ({ ...expired(), activeTo: new Date(now + 60_000) });
const accessError = (error: unknown) => error instanceof DomainError && error.status === 402 && error.code === 'ACCESS_EXPIRED';

function account(t: TestContext, get: () => ReturnType<typeof active> | null) {
  t.mock.method(Date, 'now', () => now);
  return t.mock.method(UserModel, 'findById', () => ({ select: () => ({ lean: async () => get() }) }));
}

test('publishing access respects exact expiry, legacy end of day and both administrator modes', async t => {
  const cases = [
    { name: 'active exact access', user: active(), allowed: true },
    { name: 'expired ordinary user, flag off', user: expired(), allowed: false },
    { name: 'expired ordinary user, flag on', user: { ...expired(), enforceAccessRestrictions: true }, allowed: false },
    { name: 'exact expiry boundary', user: { ...expired(), activeTo: new Date(now) }, allowed: false },
    { name: 'legacy access until end of today', user: { ...expired(), activeTo: new Date('2026-12-10'), hasExactAccessEnd: false }, allowed: true },
    { name: 'expired legacy access', user: { ...expired(), activeTo: new Date('2026-12-09'), hasExactAccessEnd: false }, allowed: false },
    { name: 'administrator without restrictions', user: { ...expired(), isAdmin: true }, allowed: true },
    { name: 'administrator with restrictions', user: { ...expired(), isAdmin: true, enforceAccessRestrictions: true }, allowed: false },
    { name: 'administrator with active tariff and restrictions', user: { ...active(), isAdmin: true, enforceAccessRestrictions: true }, allowed: true },
    { name: 'deleted account', user: null, allowed: false }
  ];
  for (const example of cases) await t.test(example.name, async t => {
    account(t, () => example.user);
    if (example.allowed) await assert.doesNotReject(assertContentPlanPublishAccess(userId));
    else await assert.rejects(assertContentPlanPublishAccess(userId), accessError);
  });
});

test('expired access blocks creating and updating scheduled posts while preserving drafts', async t => {
  const lookup = account(t, expired);
  t.mock.method(ContentPlanChannelModel, 'findOne', () => ({ lean: async () => ({ _id: channelId, userId, platform: 'vk', status: 'connected', canPost: true }) }));
  t.mock.method(ContentPlanPostModel, 'findOne', async () => ({ _id: postId, userId, channelId, status: 'scheduled' }));
  const create = t.mock.method(ContentPlanPostModel, 'create', async (value: any) => ({ toObject: () => ({ _id: postId, ...value }) }));
  const update = t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async (_filter: any, changes: any) => ({ _id: postId, ...changes.$set }));
  const scheduled = { channelId, text: 'Пост', status: 'scheduled', scheduledAt: new Date(now + 600_000).toISOString() };
  await assert.rejects(createPost(userId, scheduled), accessError);
  await assert.rejects(updatePost(userId, postId, scheduled), accessError);
  assert.equal(create.mock.calls.length, 0);
  assert.equal(update.mock.calls.length, 0);
  await assert.rejects(createPost(userId, { ...scheduled, mediaId: 'invalid' }), accessError);
  const before = lookup.mock.calls.length;
  assert.equal((await createPost(userId, { channelId, text: 'Черновик', status: 'draft' })).status, 'draft');
  assert.equal((await updatePost(userId, postId, { text: 'Снять с расписания', status: 'draft' })).status, 'draft');
  assert.equal(lookup.mock.calls.length, before, 'Draft operations do not require paid access');
});

test('manual publishing rejects expired access before claiming a post or sending requests', async t => {
  account(t, expired);
  const claim = t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async () => null);
  const http = t.mock.method(globalThis, 'fetch', async () => { throw new Error('External requests must not be made'); });
  await assert.rejects(publishNow(userId, postId), accessError);
  assert.equal(claim.mock.calls.length, 0);
  assert.equal(http.mock.calls.length, 0);
});

test('expiry after scheduling blocks automatic publication on both platforms and keeps post data', async t => {
  for (const platform of ['vk', 'telegram']) await t.test(platform, async t => {
    let user = active();
    account(t, () => user);
    t.mock.method(ContentPlanChannelModel, 'findOne', () => ({ lean: async () => ({ _id: channelId, userId, platform, status: 'connected', canPost: true }) }));
    const create = t.mock.method(ContentPlanPostModel, 'create', async (value: any) => ({ toObject: () => ({ _id: postId, ...value }) }));
    await createPost(userId, { channelId, text: 'Сохранённый пост', status: 'scheduled', scheduledAt: new Date(now + 1000).toISOString() });
    const scheduled = create.mock.calls[0].arguments[0] as any;
    assert.equal(scheduled.status, 'scheduled');
    user = expired();
    t.mock.method(ContentPlanPostModel, 'findOneAndUpdate', async () => ({ _id: postId, ...scheduled, status: 'publishing', attempts: 1 }));
    const failed = t.mock.method(ContentPlanPostModel, 'updateOne', async () => ({}));
    const channels = t.mock.method(ContentPlanChannelModel, 'findOne', async () => { throw new Error('Must check access before loading tokens'); });
    t.mock.method(ActivityEventModel, 'create', async () => ({}));
    const http = t.mock.method(globalThis, 'fetch', async () => { throw new Error('External requests must not be made'); });
    await assert.rejects(publishDuePost(postId), accessError);
    const changes = (failed.mock.calls[0].arguments[1] as any).$set;
    assert.equal(changes.status, 'failed');
    assert.equal(changes.nextAttemptAt, null, 'No automatic catch-up publication after renewal');
    assert.match(changes.error, /действующий тариф/);
    assert.equal(changes.text, undefined, 'Post text remains untouched');
    assert.equal(changes.mediaIds, undefined, 'Post images remain untouched');
    assert.equal(channels.mock.calls.length, 0);
    assert.equal(http.mock.calls.length, 0);
  });
});
