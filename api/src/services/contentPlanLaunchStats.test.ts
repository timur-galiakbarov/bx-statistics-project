import assert from 'node:assert/strict';
import test from 'node:test';
import { Types } from 'mongoose';
import { FeatureFlagModel } from '../models/FeatureFlag.js';
import { getContentPlanLaunchStats } from './contentPlanLaunchStats.js';
import { ActivityEventModel } from '../models/ActivityEvent.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { UserModel } from '../models/User.js';
import { VisitModel } from '../models/Visit.js';

const userId = (value: number) => new Types.ObjectId(value.toString().padStart(24, '0'));
const chain = <T>(value: T) => ({ select: () => ({ lean: async () => value }) });

test('shows preconditions, activation stop and post-based output for a small launch', async (t) => {
  const a = userId(1);
  const b = userId(2);
  const c = userId(3);
  const now = new Date('2026-12-14T12:00:00Z');

  t.mock.method(FeatureFlagModel, 'findOne', () => ({ lean: async () => ({ mode: 'all' }) }));
  t.mock.method(UserModel, 'distinct', async () => []);
  t.mock.method(UserModel, 'countDocuments', async () => 74);
  t.mock.method(ContentPlanPostModel, 'find', () => chain([
    { userId: a, platform: 'vk', status: 'published', createdAt: new Date('2026-12-08T08:00:00Z'), updatedAt: new Date('2026-12-10T08:00:00Z'), publishedAt: new Date('2026-12-10T08:00:00Z') },
    { userId: b, platform: 'telegram', status: 'draft', createdAt: new Date('2026-12-09T08:00:00Z'), updatedAt: new Date('2026-12-01T08:00:00Z'), publishedAt: null },
    { userId: a, platform: 'telegram', status: 'failed', createdAt: new Date('2026-12-10T08:00:00Z'), updatedAt: new Date('2026-12-12T08:00:00Z'), publishedAt: null },
    { userId: c, platform: 'vk', status: 'published', createdAt: new Date('2026-11-01T08:00:00Z'), updatedAt: new Date('2026-11-02T08:00:00Z'), publishedAt: new Date('2026-11-02T08:00:00Z') }
  ]));
  t.mock.method(ContentPlanChannelModel, 'find', () => chain([
    { userId: a, platform: 'vk', status: 'connected', canPost: true, createdAt: new Date('2026-12-09T08:00:00Z') },
    { userId: b, platform: 'telegram', status: 'needs_reauth', canPost: false, createdAt: new Date('2026-11-20T08:00:00Z') }
  ]));
  const events = [
    { userId: a, type: 'content_plan_view', label: 'open', createdAt: new Date('2026-12-09T08:00:00Z') },
    { userId: b, type: 'content_plan_view', label: 'open', createdAt: new Date('2026-12-09T09:00:00Z') },
    { userId: c, type: 'content_plan_view', label: 'open', createdAt: new Date('2026-12-10T09:00:00Z') },
    { userId: a, type: 'content_plan_editor', label: 'new', createdAt: new Date('2026-12-09T08:05:00Z') },
    { userId: b, type: 'content_plan_save_blocked', label: 'no_channel', createdAt: new Date('2026-12-09T08:10:00Z') },
    { userId: b, type: 'content_plan_channels', label: 'open', createdAt: new Date('2026-12-09T08:15:00Z') },
    { userId: b, type: 'content_plan_connection_step', label: 'vk_submit', createdAt: new Date('2026-12-09T08:16:00Z') },
    { userId: a, type: 'content_plan_publish', label: 'start', createdAt: new Date('2026-12-10T07:55:00Z') },
    { userId: a, type: 'content_plan_publish_result', label: 'manual_success', createdAt: new Date('2026-12-10T08:00:00Z') }
  ];
  t.mock.method(ActivityEventModel, 'find', () => chain(events));
  t.mock.method(ActivityEventModel, 'findOne', () => ({
    sort: () => ({ select: () => ({ lean: async () => ({ createdAt: new Date('2026-12-08T07:00:00Z') }) }) })
  }));
  t.mock.method(VisitModel, 'find', () => chain([
    { userId: a, entryPath: '/content-plan', paths: ['/content-plan'], startedAt: new Date('2026-12-09T08:00:00Z') }
  ]));

  const stats = await getContentPlanLaunchStats(30, now);
  assert.equal(stats.mode, 'all');
  assert.equal(stats.preconditions.publishCapableUsers, 74);
  assert.equal(stats.preconditions.connectedChannels, 1);
  assert.equal(stats.preconditions.channelsNeedingAttention, 1);
  assert.equal(stats.activation.viewers, 3);
  assert.equal(stats.activation.views, 3);
  assert.equal(stats.activation.entries, 1);
  assert.equal(stats.activation.editorStarts, 1);
  assert.equal(stats.activation.savedUsers, 0);
  assert.deepEqual(stats.activation.saveBlocked, [{ label: 'no_channel', count: 1, users: 1 }]);
  assert.equal(stats.activation.connectionOpens, 1);
  assert.equal(stats.activation.connectionAttempts, 0);
  assert.equal(stats.activation.connectionSuccesses, 0);
  assert.equal(stats.posts.created, 3);
  assert.equal(stats.posts.published, 1);
  assert.equal(stats.posts.failed, 1);
  assert.equal(stats.posts.drafts, 1);
  assert.equal(stats.posts.authorsPublished, 1);
  assert.equal(stats.posts.byPlatform.find((row) => row.platform === 'vk')?.published, 2);
  assert.equal(stats.channels.connected, 1);
  assert.ok(stats.attention.some((item) => item.kind === 'no_saves'));
  assert.ok(stats.attention.some((item) => item.kind === 'no_connections'));
  assert.ok(stats.attention.some((item) => item.kind === 'channels'));
  assert.ok(stats.attention.some((item) => item.kind === 'failed'));
  assert.equal(stats.historySince, '2026-11-01T08:00:00.000Z');
});
