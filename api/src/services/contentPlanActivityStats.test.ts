import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeContentPlanActivity } from './contentPlanActivityStats.js';

const event = (userId: string, type: string, label: string, second: number, platform?: string) =>
  ({ userId, type, label, platform, createdAt: new Date(second * 1000) });

test('counts unique people per row and keeps platforms and outcomes separate', () => {
  const result = summarizeContentPlanActivity([
    event('a', 'content_plan_connection', 'channel_start', 1, 'vk'),
    event('a', 'content_plan_connection', 'channel_start', 2, 'vk'),
    event('b', 'content_plan_connection', 'channel_start', 3, 'vk'),
    event('a', 'content_plan_connection', 'channel_success', 4, 'vk'),
    event('a', 'content_plan_connection', 'channel_start', 5, 'telegram'),
    event('c', 'login', '', 6)
  ]);
  assert.equal(result.rows.length, 3);
  assert.deepEqual(result.rows.find(row => row.platform === 'vk' && row.label === 'channel_start'), {
    type: 'content_plan_connection', label: 'channel_start', platform: 'vk', count: 3, users: 2
  });
  assert.equal(result.rows.find(row => row.label === 'channel_success')?.users, 1);
});

test('funnel follows timestamps, accepts direct publication and does not require scheduling', () => {
  const events = [
    event('a', 'content_plan_view', 'open', 1),
    event('a', 'content_plan_editor', 'new', 2),
    event('a', 'content_plan_post_save', 'draft', 3),
    event('a', 'content_plan_publish_result', 'manual_success', 4),
    event('a', 'content_plan_publish_result', 'manual_success', 5),
    event('b', 'content_plan_view', 'open', 1),
    event('b', 'content_plan_editor', 'resume', 2),
    event('b', 'content_plan_post_save', 'scheduled', 3),
    event('b', 'content_plan_publish_result', 'auto_success', 4),
    event('c', 'content_plan_publish_result', 'auto_success', 1),
    event('c', 'content_plan_view', 'open', 2),
    event('c', 'content_plan_editor', 'published', 3),
    event('d', 'content_plan_post_save', 'draft', 1),
    event('d', 'content_plan_editor', 'edit', 2),
    event('d', 'content_plan_view', 'open', 3)
  ];
  assert.deepEqual(summarizeContentPlanActivity(events.reverse()).funnel, {
    viewed: 4, started: 2, saved: 2, scheduled: 1, published: 2
  });
});

test('local drafts count as saved, while failed publications do not convert', () => {
  const result = summarizeContentPlanActivity([
    event('a', 'content_plan_view', 'open', 1),
    event('a', 'content_plan_editor', 'new', 2),
    event('a', 'content_plan_post_save', 'local_draft', 3),
    event('a', 'content_plan_publish_result', 'manual_error', 4)
  ]);
  assert.deepEqual(result.funnel, { viewed: 1, started: 1, saved: 1, scheduled: 0, published: 0 });
  assert.deepEqual(summarizeContentPlanActivity([]), {
    funnel: { viewed: 0, started: 0, saved: 0, scheduled: 0, published: 0 }, rows: []
  });
});
