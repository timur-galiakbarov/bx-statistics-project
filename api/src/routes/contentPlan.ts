import { requirePostRevision } from '../services/contentPlanRevision.js';
import { attachContentPlanOwner, contentPlanPermissions } from '../services/contentPlanSharing.js';
import { trackActivity } from '../services/activityTracking.js';
import { trackContentPlanOperation } from '../services/contentPlanActivity.js';
import { getPostPublishProgress } from '../services/contentPlanProgress.js';
import { generateContentPlanImage } from '../services/contentPlanImageGeneration.js';
import { generateContentPlanText, getContentPlanTextAvailability, suggestContentPlanWritingRule } from '../services/contentPlanTextGeneration.js';
import { confirmMedia, createMediaUpload } from '../services/contentPlanMedia.js';
import { Router } from 'express';
import { requireUser } from '../middleware/auth.js';
import { isFeatureEnabledFor } from '../services/featureFlags.js';
import { connectBot, connectTelegramChannel, createPost, deleteChannel, deletePost, disconnectBot, getChannelAvatar, getPlanMeta, getOwnedChannel, listChannels, saveWritingRules, updatePost } from '../services/contentPlanService.js';
import { publishNow } from '../services/contentPlanPublisher.js';
import { connectVkGroup, listVkGroups } from '../services/vkContentPlanService.js';

/**
 * Контент-план: календарь публикаций. Этап 1 — подключение Telegram-каналов
 * и каркас календаря. Публикация появится на следующем этапе.
 */
export const contentPlanRouter = Router();

function saveBlockedLabel(error: unknown) {
  const code = (error as { code?: string } | null)?.code ?? '';
  if (code === 'ACCESS_EXPIRED') return 'no_access';
  if (code === 'CONTENT_PLAN_CHANNEL_REQUIRED' || code === 'CONTENT_PLAN_CHANNEL_NOT_FOUND' || code === 'CONTENT_PLAN_CHANNEL_NOT_READY') return 'no_channel';
  if (code.startsWith('CONTENT_PLAN_TEXT_') || code.startsWith('CONTENT_PLAN_DATE_') || code.startsWith('CONTENT_PLAN_MEDIA_') || code === 'CONTENT_PLAN_TIMEZONE_INVALID') return 'validation';
  return 'server_error';
}

contentPlanRouter.use(requireUser);
contentPlanRouter.use(attachContentPlanOwner);

contentPlanRouter.use(async (req, res, next) => {
  try {
    if (!(await isFeatureEnabledFor('contentPlan', req.contentPlanOwner!))) {
      res.status(403).json({ success: false, error: 'FEATURE_OFF', message: 'Контент-план пока недоступен.' });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.get('/', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const [meta, imageGenerationEnabled] = await Promise.all([
      getPlanMeta(req.contentPlanOwner!.id), isFeatureEnabledFor('contentPlanImages', req.contentPlanOwner!)
    ]);
    res.json({ success: true, data: { ...meta, ...contentPlanPermissions(req), imageGenerationEnabled } });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.get('/ai/text', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await getContentPlanTextAvailability(req.contentPlanOwner!.id) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/ai/text', async (req, res, next) => {
  try {
    res.json({ success: true, data: await trackContentPlanOperation(req, 'content_plan_ai_text', () => generateContentPlanText(req.contentPlanOwner!.id, req.body)) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/ai/writing-rule', async (req, res, next) => {
  try {
    const { text, ...quota } = await suggestContentPlanWritingRule(req.contentPlanOwner!.id, req.body ?? {});
    res.json({ success: true, data: { rule: text === 'NONE' ? '' : text, ...quota } });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.patch('/writing-rules', async (req, res, next) => {
  try {
    res.json({ success: true, data: await saveWritingRules(req.contentPlanOwner!.id, req.body ?? {}) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.patch('/image-rules', async (req, res, next) => {
  try {
    res.json({ success: true, data: await saveWritingRules(req.contentPlanOwner!.id, req.body ?? {}, 'image') });
  } catch (error) {
    next(error);
  }
});

// Переключатель фичи действует и на администраторов без тарифных ограничений.
contentPlanRouter.use('/ai/image', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    if (!(await isFeatureEnabledFor('contentPlanImages', req.contentPlanOwner!))) {
      res.status(403).json({ success: false, error: 'FEATURE_OFF', message: 'Генерация изображений пока недоступна.' });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.get('/ai/image', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await getContentPlanTextAvailability(req.contentPlanOwner!.id, 'image') });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/ai/image', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await trackContentPlanOperation(req, 'content_plan_ai_image', () => generateContentPlanImage(req.contentPlanOwner!.id, req.body), { refinement: Boolean(req.body?.sourceMediaId) }) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/media/upload', async (req, res, next) => {
  try {
    res.json({ success: true, data: await createMediaUpload(req.contentPlanOwner!.id, req.body?.type) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/media/confirm', async (req, res, next) => {
  try {
    res.json({ success: true, data: await confirmMedia(req.contentPlanOwner!.id, req.body?.id) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/bot/telegram', async (req, res, next) => {
  try {
    res.json({ success: true, data: await trackContentPlanOperation(req, 'content_plan_connection', () => connectBot(req.contentPlanOwner!.id, req.body?.token), { platform: 'telegram', prefix: 'bot' }) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.delete('/bot/telegram', async (req, res, next) => {
  try {
    await disconnectBot(req.contentPlanOwner!.id);
    trackActivity(req, 'content_plan_connection', { platform: 'telegram', label: 'bot_disconnect' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.get('/vk/groups', async (req, res, next) => {
  try {
    res.json({ success: true, data: await listVkGroups(req.contentPlanOwner!.id) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/channels/vk', async (req, res, next) => {
  try {
    const channel = await trackContentPlanOperation(req, 'content_plan_connection', () => connectVkGroup(req.contentPlanOwner!.id, req.body?.groupId, req.body?.token), { platform: 'vk', prefix: 'channel' });
    const { writingRules, imageRules } = await getOwnedChannel(req.contentPlanOwner!.id, channel.id);
    res.json({ success: true, data: { ...channel, writingRules: writingRules ?? '', imageRules: imageRules ?? '' } });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.get('/channels', async (req, res, next) => {
  try {
    res.json({ success: true, data: await listChannels(req.contentPlanOwner!.id) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.get('/channels/:id/avatar', async (req, res, next) => {
  try {
    const avatar = await getChannelAvatar(req.contentPlanOwner!.id, req.params.id);
    if (!avatar) {
      res.status(404).end();
      return;
    }
    res.set({
      'Cache-Control': 'private, max-age=3600',
      'Content-Type': avatar.contentType
    });
    res.send(avatar.data);
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/channels/telegram', async (req, res, next) => {
  try {
    const ref = req.body && typeof req.body.ref === 'string' ? req.body.ref : '';
    res.json({ success: true, data: await trackContentPlanOperation(req, 'content_plan_connection', () => connectTelegramChannel(req.contentPlanOwner!.id, ref), { platform: 'telegram', prefix: 'channel' }) });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.delete('/channels/:id', async (req, res, next) => {
  try {
    const channel = await getOwnedChannel(req.contentPlanOwner!.id, req.params.id);
    await deleteChannel(req.contentPlanOwner!.id, req.params.id);
    trackActivity(req, 'content_plan_connection', { platform: channel.platform, label: 'channel_disconnect' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.post('/posts', async (req, res, next) => {
  try {
    const post = await createPost(req.contentPlanOwner!.id, req.body ?? {}, req.user!.id);
    trackActivity(req, 'content_plan_post_save', { platform: post.platform, label: post.status });
    res.json({ success: true, data: post });
  } catch (error) {
    trackActivity(req, 'content_plan_save_blocked', { label: saveBlockedLabel(error) });
    next(error);
  }
});

contentPlanRouter.patch('/posts/:id', async (req, res, next) => {
  try {
    requirePostRevision(req.body?.expectedRevision);
    const post = await updatePost(req.contentPlanOwner!.id, req.params.id, req.body ?? {}, req.user!.id);
    trackActivity(req, 'content_plan_post_save', { platform: post.platform, label: post.status });
    res.json({ success: true, data: post });
  } catch (error) {
    trackActivity(req, 'content_plan_save_blocked', { label: saveBlockedLabel(error) });
    next(error);
  }
});

contentPlanRouter.delete('/posts/:id', async (req, res, next) => {
  try {
    await deletePost(req.contentPlanOwner!.id, req.params.id, req.query.scope);
    trackActivity(req, 'content_plan_post_delete', { label: req.query.scope === 'all' ? 'all' : 'local' });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

contentPlanRouter.get('/posts/:id/progress', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await getPostPublishProgress(req.contentPlanOwner!.id, req.params.id) });
  } catch (error) { next(error); }
});

contentPlanRouter.post('/posts/:id/publish', async (req, res, next) => {
  try {
    trackActivity(req, 'content_plan_publish', { label: 'start' });
    res.json({ success: true, data: await publishNow(req.contentPlanOwner!.id, req.params.id, requirePostRevision(req.body?.expectedRevision)) });
  } catch (error) {
    next(error);
  }
});
