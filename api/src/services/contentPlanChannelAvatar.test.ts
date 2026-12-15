import assert from 'node:assert/strict';
import test from 'node:test';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { VkTokenModel } from '../models/VkToken.js';
import { listChannels } from './contentPlanService.js';

const userId = '507f1f77bcf86cd799439011';
const vkChannelId = '507f1f77bcf86cd799439012';
const vkRecentChannelId = '507f1f77bcf86cd799439013';
const telegramChannelId = '507f1f77bcf86cd799439014';

test('channel list exposes avatars and backfills only channels without a recent check', async (t) => {
  const docs = [
    {
      _id: vkChannelId, userId, platform: 'vk', externalId: '123', title: 'Группа', handle: 'vk.com/group',
      avatarUrl: '', avatarFileId: '', avatarCheckedAt: null, status: 'connected', canPost: true
    },
    {
      _id: vkRecentChannelId, userId, platform: 'vk', externalId: '456', title: 'Недавняя', handle: 'vk.com/recent',
      avatarUrl: '', avatarFileId: '', avatarCheckedAt: new Date(), status: 'connected', canPost: true
    },
    {
      _id: telegramChannelId, userId, platform: 'telegram', externalId: '-100123', title: 'Канал', handle: '@channel',
      avatarUrl: '', avatarFileId: 'file-id', avatarCheckedAt: new Date(), status: 'connected', canPost: true
    }
  ];
  t.mock.method(ContentPlanChannelModel, 'find', () => ({ sort: () => ({ lean: async () => docs }) }));
  const updates: Array<{ filter: any; update: any }> = [];
  t.mock.method(ContentPlanChannelModel, 'updateOne', async (filter: any, update: any) => {
    updates.push({ filter, update });
    return {};
  });
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => ({ accessToken: 'vk-token' }) }) }));
  const http = t.mock.method(globalThis, 'fetch', async (url: any) => {
    assert.match(String(url), /^https:\/\/api\.vk\.com\/method\/groups\.get\?/);
    assert.match(String(url), /photo_200/);
    return Response.json({
      response: {
        items: [{ id: 123, name: 'Группа', screen_name: 'group', members_count: 10, photo_200: 'https://sun9.example/avatar.jpg' }]
      }
    });
  });

  const channels = await listChannels(userId);

  assert.equal(http.mock.calls.length, 1);
  assert.equal(channels[0].avatar, 'https://sun9.example/avatar.jpg');
  assert.equal(channels[1].avatar, '');
  assert.equal(channels[2].avatar, `/api/content-plan/channels/${telegramChannelId}/avatar`);
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].filter, { _id: vkChannelId, userId });
  assert.equal(updates[0].update.$set.avatarUrl, 'https://sun9.example/avatar.jpg');
  assert.ok(updates[0].update.$set.avatarCheckedAt instanceof Date);
});

test('a failed VK avatar backfill does not break the channel list', async (t) => {
  const docs = [{
    _id: vkChannelId, userId, platform: 'vk', externalId: '123', title: 'Группа', handle: '',
    avatarUrl: '', avatarFileId: '', avatarCheckedAt: null, status: 'connected', canPost: true
  }];
  t.mock.method(ContentPlanChannelModel, 'find', () => ({ sort: () => ({ lean: async () => docs }) }));
  t.mock.method(ContentPlanChannelModel, 'updateOne', async () => ({}));
  t.mock.method(VkTokenModel, 'findOne', () => ({ sort: () => ({ lean: async () => undefined }) }));
  const http = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('VK must not be requested without a token');
  });

  const channels = await listChannels(userId);

  assert.equal(http.mock.calls.length, 0);
  assert.deepEqual(channels.map((channel) => channel.avatar), ['']);
});
