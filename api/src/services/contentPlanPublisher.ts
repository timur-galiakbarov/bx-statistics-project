import { postConflict, postRevisionFilter } from './contentPlanRevision.js';
import { assertContentPlanPublishAccess } from './contentPlanAccess.js';
import { trackActivity } from './activityTracking.js';
import type { PublishProgress } from './contentPlanProgress.js';
import { MAX_VK_PHOTOS, postMediaIds } from './contentPlanAttachments.js';
import { createPostThumbnail, discardMedia, mediaReadUrl } from './contentPlanMedia.js';
import mongoose from 'mongoose';
import { DomainError } from '../errors/domainError.js';
import { ContentPlanBotModel } from '../models/ContentPlanBot.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { ContentPlanPostModel } from '../models/ContentPlanPost.js';
import { getBotTokenForChannel, toPostDto, type ContentPlanPostDto } from './contentPlanService.js';
import { markdownToTelegramHtml, markdownToVkText } from './contentPlanUtils.js';
import { sendTelegramMessage } from './telegramBotClient.js';
import { getVkTokenForChannel, sendVkPost, uploadVkWallPhoto, VK_PHOTO_MAX_ATTEMPTS } from './vkContentPlanService.js';

const MAX_AUTO_ATTEMPTS = 3;

async function failPost(post: any, error: DomainError) {
  const retryable = error.code === 'TELEGRAM_RATE_LIMITED' || error.code === 'VK_RATE_LIMITED';
  const retryAt = retryable ? new Date(Date.now() + 60_000) : null;
  await ContentPlanPostModel.updateOne(
    { _id: post._id },
    { $set: { status: 'failed', error: error.message, nextAttemptAt: retryAt, 'publishProgress.phase': 'failed', 'publishProgress.updatedAt': new Date() } }
  );
}

async function markTelegramChannelError(channelId: any, error: DomainError) {
  if (error.code === 'TELEGRAM_BOT_UNAUTHORIZED') {
    await ContentPlanChannelModel.updateOne(
      { _id: channelId },
      { $set: { status: 'needs_reauth', canPost: false, error: error.message, lastCheckedAt: new Date() } }
    );
    return;
  }
  if (error.code === 'TELEGRAM_BOT_NOT_ADMIN' || error.code === 'TELEGRAM_CHANNEL_NOT_FOUND') {
    await ContentPlanChannelModel.updateOne(
      { _id: channelId },
      { $set: { status: 'error', canPost: false, error: error.message, lastCheckedAt: new Date() } }
    );
  }
}

async function markVkChannelError(channelId: any, error: DomainError) {
  if (['VK_TOKEN_INVALID', 'VK_COMMUNITY_TOKEN_REQUIRED', 'VK_COMMUNITY_TOKEN_INVALID'].includes(error.code)) {
    await ContentPlanChannelModel.updateOne(
      { _id: channelId },
      { $set: { status: 'needs_reauth', canPost: false, error: error.message, lastCheckedAt: new Date() } }
    );
    return;
  }
  if (error.code === 'VK_PERMISSION_DENIED') {
    await ContentPlanChannelModel.updateOne(
      { _id: channelId },
      { $set: { status: 'error', canPost: false, error: error.message, lastCheckedAt: new Date() } }
    );
  }
}

async function sendAndUpdate(post: any): Promise<ContentPlanPostDto> {
  // Тариф мог закончиться после планирования или начала ручной публикации.
  try {
    await assertContentPlanPublishAccess(String(post.userId));
  } catch (error) {
    if (error instanceof DomainError) await failPost(post, error);
    throw error;
  }
  const mediaIds = postMediaIds(post);
  const progress: PublishProgress = { phase: 'preparing', total: mediaIds.length, completed: 0, current: 0,
    attempt: 0, maxAttempts: post.platform === 'vk' ? VK_PHOTO_MAX_ATTEMPTS : 1, updatedAt: new Date() };
  const report = async (changes: Partial<PublishProgress>) => {
    Object.assign(progress, changes, { updatedAt: new Date() });
    await ContentPlanPostModel.updateOne({ _id: post._id, status: 'publishing' }, { $set: { publishProgress: { ...progress } } });
  };
  await report({});
  const channel = await ContentPlanChannelModel.findOne({ _id: post.channelId });
  if (!channel) {
    const error = new DomainError('Канал не найден. Подключите его снова.', { status: 404, code: 'CONTENT_PLAN_CHANNEL_NOT_FOUND' });
    await failPost(post, error);
    throw error;
  }
  if (channel.status !== 'connected' || !channel.canPost) {
    const error = new DomainError('Канал не подключён к публикации. Проверьте доступ.', { status: 409, code: 'CONTENT_PLAN_CHANNEL_NOT_READY' });
    await failPost(post, error);
    throw error;
  }

  let botId = '';
  try {
    let externalPostId = '';
    let externalUrl = '';

    if (mediaIds.length > (post.platform === 'vk' ? MAX_VK_PHOTOS : 1) || new Set(mediaIds).size !== mediaIds.length) {
      throw new DomainError('Проверьте количество и порядок фото в посте.', { status: 422, code: 'CONTENT_PLAN_MEDIA_INVALID' });
    }
    if (mediaIds[0]) {
      const thumbnailId = await createPostThumbnail(String(post.userId), mediaIds[0]);
      await ContentPlanPostModel.updateOne({ _id: post._id, status: 'publishing' }, { $set: { thumbnailId } });
      post.thumbnailId = thumbnailId;
    }
    if (post.platform === 'vk') {
      const token = await getVkTokenForChannel(channel);
      const attachment: string[] = [];
      for (let index = 0; index < mediaIds.length; index++) {
        try {
          attachment.push(await uploadVkWallPhoto(String(post.userId), channel.externalId, mediaIds[index],
            (attempt, waiting) => report({ phase: waiting ? 'retrying' : 'uploading', completed: index, current: index + 1, attempt })));
          await report({ completed: index + 1 });
        } catch (error) {
          if (error instanceof DomainError) throw new DomainError(`Фото ${index + 1} из ${mediaIds.length}: ${error.message}`, { status: error.status, code: error.code });
          throw error;
        }
      }
      await report({ phase: 'publishing' });
      await assertContentPlanPublishAccess(String(post.userId));
      const sent = await sendVkPost(token, channel.externalId, markdownToVkText(post.text), attachment);
      externalPostId = String(sent.postId);
      externalUrl = sent.url;
    } else {
      const bot = await getBotTokenForChannel(channel);
      botId = bot.botId;
      await report({ phase: 'publishing', current: mediaIds.length, attempt: 1 });
      await assertContentPlanPublishAccess(String(post.userId));
      const sent = await sendTelegramMessage(bot.token, channel.externalId, channel.handle, (post.telegramHtml ?? markdownToTelegramHtml(post.text)), mediaIds[0] ? mediaReadUrl(mediaIds[0]) : undefined);
      externalPostId = String(sent.messageId);
      externalUrl = sent.url;
    }

    const updated = await ContentPlanPostModel.findByIdAndUpdate(
      post._id,
      {
        $set: {
          status: 'published',
          publishProgress: { ...progress, phase: 'done', completed: progress.total, updatedAt: new Date() },
          publishedAt: new Date(),
          externalPostId,
          externalUrl,
          error: '',
          nextAttemptAt: null
        }
      },
      { new: true }
    );
    if (!updated) throw new Error('Published post not found');
    for (const mediaId of mediaIds) await discardMedia(mediaId).catch(() => undefined);
    await ContentPlanChannelModel.updateOne(
      { _id: channel._id },
      { $set: { status: 'connected', canPost: true, error: '', lastCheckedAt: new Date() } }
    ).catch(() => undefined);
    return toPostDto(updated);
  } catch (error) {
    const domain = error instanceof DomainError
      ? error
      : new DomainError('Публикация не подтверждена. Проверьте канал перед повтором.', {
        status: 502,
        code: 'CONTENT_PLAN_PUBLISH_UNKNOWN'
      });
    await failPost(post, domain);

    if (post.platform === 'vk') {
      await markVkChannelError(channel._id, domain);
    } else {
      await markTelegramChannelError(channel._id, domain);
      if (botId && domain.code === 'TELEGRAM_BOT_UNAUTHORIZED') {
        await ContentPlanBotModel.updateOne(
          { _id: botId },
          { $set: { status: 'needs_reauth', error: domain.message, lastCheckedAt: new Date() } }
        );
      }
    }
    throw domain;
  }
}

/** Результат пишется один раз после захвата поста. Неудачный захват не является новой отправкой. */
async function publishClaimedPost(post: any, mode: 'manual' | 'auto') {
  try {
    const result = await sendAndUpdate(post);
    trackActivity({ userId: String(post.userId) }, 'content_plan_publish_result', { platform: post.platform, label: `${mode}_success` });
    return result;
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    const retryable = code === 'TELEGRAM_RATE_LIMITED' || code === 'VK_RATE_LIMITED';
    if (mode === 'manual' || !retryable || post.attempts >= MAX_AUTO_ATTEMPTS) {
      trackActivity({ userId: String(post.userId) }, 'content_plan_publish_result', { platform: post.platform, label: `${mode}_error` });
    }
    throw error;
  }
}

/** Ручная публикация: разрешена для черновика, запланированного и упавшего поста. */
export async function publishNow(userId: string, postId: string, expectedRevision?: number): Promise<ContentPlanPostDto> {
  if (!mongoose.isValidObjectId(postId)) {
    throw new DomainError('Пост не найден.', { status: 404, code: 'CONTENT_PLAN_POST_NOT_FOUND' });
  }
  await assertContentPlanPublishAccess(userId);
  const post = await ContentPlanPostModel.findOneAndUpdate(
    { _id: postId, userId, ...(expectedRevision === undefined ? {} : postRevisionFilter(expectedRevision)), status: { $in: ['draft', 'scheduled', 'failed'] } },
    { $set: { status: 'publishing', error: '' }, $unset: { publishProgress: 1 }, $inc: { attempts: 1 } },
    { new: true }
  );
  if (!post) {
    const existing = await ContentPlanPostModel.findOne({ _id: postId, userId }).lean();
    if (!existing) {
      throw new DomainError('Пост не найден.', { status: 404, code: 'CONTENT_PLAN_POST_NOT_FOUND' });
    }
    if (expectedRevision !== undefined && (existing.revision ?? 0) !== expectedRevision) throw postConflict();
    throw new DomainError('Пост уже публикуется или опубликован.', { status: 409, code: 'CONTENT_PLAN_POST_LOCKED' });
  }
  return publishClaimedPost(post, 'manual');
}

/** Вызывается планировщиком: атомарно забирает созревший пост и отправляет. */
export async function publishDuePost(postId: string): Promise<ContentPlanPostDto | null> {
  const now = new Date();
  const post = await ContentPlanPostModel.findOneAndUpdate(
    {
      _id: postId,
      $or: [
        { status: 'scheduled', autoPublish: true, scheduledAt: { $lte: now } },
        { status: 'failed', nextAttemptAt: { $lte: now }, attempts: { $lt: MAX_AUTO_ATTEMPTS } }
      ]
    },
    { $set: { status: 'publishing', error: '' }, $unset: { publishProgress: 1 }, $inc: { attempts: 1 } },
    { new: true }
  );
  if (!post) return null;
  return publishClaimedPost(post, 'auto');
}
