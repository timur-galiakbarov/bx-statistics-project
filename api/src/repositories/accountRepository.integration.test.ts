import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose, { Types } from 'mongoose';
import { SavedGroupModel } from '../models/SavedGroup.js';
import { trackSource, untrackSource } from './accountRepository.js';

test('отслеживание и снятие источника работают с реальными записями', {
  skip: !process.env.TRACKING_TEST_MONGO_URI
}, async (t) => {
  const uri = process.env.TRACKING_TEST_MONGO_URI!;
  assert.match(uri, /socstat_tracking_test(?:[/?]|$)/, 'Нужна отдельная база socstat_tracking_test');
  await mongoose.connect(uri);
  await SavedGroupModel.init();
  const userId = new Types.ObjectId();
  t.after(async () => {
    await SavedGroupModel.deleteMany({ userId });
    await mongoose.disconnect();
  });

  const tracked = await trackSource(userId.toString(), {
    platform: 'vk', externalId: '101', name: 'Деньги Сергеевых', handle: 'money'
  });
  assert.equal(tracked.source, 'bookmark');
  assert.equal(tracked.isTracked, true);
  assert.ok(tracked.trackedSince);
  assert.equal(await SavedGroupModel.countDocuments({ userId }), 1);

  const again = await trackSource(userId.toString(), {
    platform: 'vk', externalId: '101', name: 'Деньги Сергеевых', handle: 'money'
  });
  assert.equal(again.trackedSince, tracked.trackedSince);
  assert.equal(await SavedGroupModel.countDocuments({ userId }), 1);

  await untrackSource(userId.toString(), 'vk', '101', 'money');
  assert.equal(await SavedGroupModel.countDocuments({ userId }), 0);

  await SavedGroupModel.create({
    userId, source: 'free', isTracked: false, vkGroupId: '102', platform: 'vk',
    externalId: '102', name: 'Бесплатный источник', handle: 'free_channel'
  });
  const reactivated = await trackSource(userId.toString(), {
    platform: 'vk', externalId: '102', name: 'Бесплатный источник', handle: 'free_channel'
  });
  assert.equal(reactivated.source, 'free');
  assert.equal(reactivated.isTracked, true);
  assert.equal(await SavedGroupModel.countDocuments({ userId }), 1);

  await untrackSource(userId.toString(), 'vk', '102', 'free_channel');
  const preserved = await SavedGroupModel.findOne({ userId, externalId: '102' });
  assert.equal(preserved?.source, 'free');
  assert.equal(preserved?.isTracked, false);

  await SavedGroupModel.create({
    userId, source: 'free', isTracked: false, vkGroupId: '12345', platform: 'telegram',
    externalId: '12345', name: 'РБК', handle: 'rbc_news'
  });
  const telegram = await trackSource(userId.toString(), {
    platform: 'telegram', externalId: '12345', name: 'РБК', handle: '@RBC_News'
  });
  assert.equal(telegram.isTracked, true);
  await untrackSource(userId.toString(), 'telegram', '12345', 'rbc_news');
  assert.equal((await SavedGroupModel.findOne({ userId, externalId: '12345' }))?.isTracked, false);
});
