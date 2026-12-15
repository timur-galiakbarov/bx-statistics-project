import { safeRelayDiagnostics, safeTransportError, uploadMetadataSummary } from './vkPhotoDiagnostics.js';
import { createHmac, randomUUID } from 'node:crypto';
import { mediaReadUrl } from './contentPlanMedia.js';
import { DomainError } from '../errors/domainError.js';
import { getVkAccessToken } from '../repositories/accountRepository.js';
import { ContentPlanChannelModel } from '../models/ContentPlanChannel.js';
import { decryptContentPlanSecret, encryptContentPlanSecret } from './contentPlanSecrets.js';
import { VkApiError, vkApiRequest } from './vkClient.js';

export type VkManagedGroup = {
  id: number;
  name: string;
  screenName: string;
  membersCount: number;
  photo: string;
};

export type VkGroupsResult = { items: VkManagedGroup[] };

async function requireVkToken(userId: string) {
  const token = await getVkAccessToken(userId);
  if (!token) {
    throw new DomainError('Подключите ВК в профиле, чтобы выбрать сообщество.', {
      status: 409,
      code: 'VK_TOKEN_REQUIRED'
    });
  }
  return token;
}

async function managedGroups(token: string) {
  const data = await vkApiRequest<{ items: Array<Record<string, unknown> & { id: number }> }>('groups.get', token, {
    filter: 'admin',
    extended: 1,
    fields: 'members_count,screen_name,photo_200',
    count: 1000
  });
  return data.items;
}

function mapGroup(group: Record<string, unknown> & { id: number }): VkManagedGroup {
  return {
    id: group.id,
    name: String(group.name ?? ''),
    screenName: String(group.screen_name ?? ''),
    membersCount: Number(group.members_count ?? 0),
    photo: String(group.photo_200 ?? '')
  };
}

export async function listVkGroups(userId: string): Promise<VkGroupsResult> {
  const token = await requireVkToken(userId);
  const items = await managedGroups(token);
  return { items: items.map(mapGroup) };
}

export async function connectVkGroup(userId: string, groupId: unknown, communityToken: unknown) {
  const id = Number(groupId);
  if (!Number.isInteger(id) || id <= 0) {
    throw new DomainError('Не удалось определить группу ВК.', { status: 400, code: 'VK_GROUP_INVALID' });
  }
  const token = typeof communityToken === 'string' ? communityToken.trim() : '';
  if (token.length < 20) {
    throw new DomainError('Вставьте ключ доступа сообщества ВК.', { status: 400, code: 'VK_COMMUNITY_TOKEN_REQUIRED' });
  }

  const oauthToken = await requireVkToken(userId);
  const groups = await managedGroups(oauthToken);
  const group = groups.find((item) => Number(item.id) === id);
  if (!group) {
    throw new DomainError('Вы не администратор этой группы ВК.', { status: 422, code: 'VK_GROUP_NOT_ADMIN' });
  }

  // Проверяем, что ключ вообще рабочий. Для некоторых типов токенов
  // groups.getById закрыт — тогда проверим доступ при первой публикации.
  let verified = true;
  try {
    const info = await vkApiRequest<any>('groups.getById', token, { group_id: id, fields: 'screen_name' });
    const resolved = Array.isArray(info) ? info[0] : info?.groups?.[0] ?? info;
    if (resolved && Number(resolved.id) !== id) {
      throw new DomainError('Ключ принадлежит другому сообществу.', { status: 422, code: 'VK_COMMUNITY_TOKEN_INVALID' });
    }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if (error instanceof VkApiError && [27, 28, 1051].includes(error.vkCode ?? -1)) {
      verified = false;
    } else if (error instanceof VkApiError) {
      throw new DomainError('Ключ не подошёл. Создайте ключ в настройках этого сообщества.', {
        status: 422,
        code: 'VK_COMMUNITY_TOKEN_INVALID'
      });
    } else {
      throw error;
    }
  }

  const screenName = String(group.screen_name ?? '');
  const doc = await ContentPlanChannelModel.findOneAndUpdate(
    { userId, platform: 'vk', externalId: String(id) },
    {
      $set: {
        botId: null,
        accessTokenEncrypted: encryptContentPlanSecret(token),
        title: String(group.name ?? 'Группа ВК'),
        handle: screenName ? 'vk.com/' + screenName : '',
        avatarUrl: String(group.photo_200 ?? ''),
        avatarCheckedAt: new Date(),
        status: 'connected',
        canPost: true,
        lastCheckedAt: new Date(),
        error: verified ? '' : 'ВК не подтвердил ключ при подключении; проверим при публикации.'
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  return {
    id: String(doc._id),
    platform: 'vk' as const,
    title: doc.title,
    handle: doc.handle ?? '',
    avatar: doc.avatarUrl ?? '',
    status: doc.status,
    canPost: doc.canPost,
    error: doc.error ?? ''
  };
}

export async function getVkTokenForChannel(channel: { _id?: any; userId: any }): Promise<string> {
  const doc = channel._id
    ? await ContentPlanChannelModel.findById(channel._id).select('+accessTokenEncrypted').lean<{ accessTokenEncrypted?: string }>()
    : null;
  const encrypted = doc?.accessTokenEncrypted;
  if (!encrypted) {
    throw new DomainError('Ключ доступа сообщества не сохранён. Подключите группу заново.', {
      status: 409,
      code: 'VK_COMMUNITY_TOKEN_REQUIRED'
    });
  }
  return decryptContentPlanSecret(encrypted);
}

function relaySettings() {
  const url = process.env.CONTENT_PLAN_VK_PHOTO_RELAY_URL;
  const secret = process.env.CONTENT_PLAN_VK_PHOTO_RELAY_SECRET;
  if (!url || !/^https:\/\/functions\.yandexcloud\.net\/[a-z0-9]+$/.test(url) || !secret || secret.length < 32) return null;
  return { url, secret };
}

export const vkPhotoEnabled = () => Boolean(relaySettings());

const relayErrorCodes = new Set([
  'RELAY_FORBIDDEN', 'RELAY_EXPIRED', 'RELAY_BUCKET_MISSING', 'RELAY_REQUEST_INVALID',
  'RELAY_SOURCE_URL_INVALID', 'RELAY_DESTINATION_URL_INVALID', 'RELAY_SOURCE_FETCH_FAILED',
  'RELAY_IMAGE_INVALID', 'RELAY_IMAGE_SIZE_INVALID', 'RELAY_VK_UPLOAD_FAILED', 'RELAY_VK_RESPONSE_INVALID'
]);

// Из ответа ВК берём только известное имя параметра, а не исходный текст с его значением.
function invalidPhotoParameter(message: string): string | undefined {
  const parameter = '(group_id|user_id|photo|photos_list|server|hash)';
  const problem = '(?:undefined|missing|invalid|required|empty|not valid)';
  const patterns = [
    new RegExp(`(?:^|:\\s*)${parameter}\\s+(?:is\\s+)?${problem}\\b`, 'i'),
    new RegExp(`(?:^|:\\s*)invalid\\s+${parameter}\\b`, 'i')
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(message);
    if (match) return match[1].toLowerCase();
  }
  return undefined;
}

class VkPhotoTransferError extends DomainError {
  constructor(message: string, readonly retryable: boolean) {
    super(message, { status: 502, code: 'VK_PHOTO_UPLOAD_FAILED' });
  }
}

export const VK_PHOTO_MAX_ATTEMPTS = 3;
const photoRetryDelays = [2_000, 5_000];

export async function uploadVkWallPhoto(userId: string, groupId: string, mediaId: string,
  onAttempt?: (attempt: number, waiting: boolean) => Promise<void>) {
  for (let attempt = 1; attempt <= VK_PHOTO_MAX_ATTEMPTS; attempt++) {
    await onAttempt?.(attempt, attempt > 1);
    if (attempt > 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, photoRetryDelays[attempt - 2]));
      await onAttempt?.(attempt, false);
    }
    try { return await uploadVkWallPhotoAttempt(userId, groupId, mediaId, attempt); }
    catch (error) {
      if (!(error instanceof VkPhotoTransferError) || !error.retryable || attempt === VK_PHOTO_MAX_ATTEMPTS) throw error;
    }
  }
  throw new Error('Photo retry limit reached');
}

async function uploadVkWallPhotoAttempt(userId: string, groupId: string, mediaId: string, attempt: number) {
  const relay = relaySettings();
  if (!relay) throw new DomainError('Загрузка фото в ВК не настроена.', { status: 503, code: 'VK_PHOTO_DISABLED' });
  const token = await requireVkToken(userId);
  const requestId = randomUUID();
  const startedAt = Date.now();
  let relayDiagnostics: Record<string, unknown> = {};
  let metadata: ReturnType<typeof uploadMetadataSummary> | undefined;
  let relayBodyFormat: 'json' | 'invalid-json' | undefined;
  let stage = 'photos.getWallUploadServer';
  let relayStatus: number | undefined;
  let relayCode: string | undefined;
  let invalidParameter: string | undefined;
  try {
    const { upload_url } = await vkApiRequest<{ upload_url: string }>('photos.getWallUploadServer', token, { group_id: groupId });
    // Запас до предела функции (60 с) учитывает небольшое расхождение часов API и функции.
    const body = JSON.stringify({ requestId, source: mediaReadUrl(mediaId), destination: upload_url, expiresAt: Date.now() + 30_000 });
    stage = 'photoRelay';
    const response = await fetch(relay.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Socstat-Request-Id': requestId, 'X-Socstat-Signature': createHmac('sha256', relay.secret).update(body).digest('hex') },
      body, redirect: 'error', signal: AbortSignal.timeout(25_000)
    });
    relayStatus = response.status;
    const raw = await response.text();
    let data: unknown;
    try { data = JSON.parse(raw); relayBodyFormat = 'json'; }
    catch { relayBodyFormat = 'invalid-json'; throw new Error('Invalid relay JSON'); }
    const payload = data && typeof data === 'object' ? data as Record<string, unknown> : {};
    relayDiagnostics = safeRelayDiagnostics(payload.diagnostics);
    if (!response.ok) {
      if (typeof payload.code === 'string' && relayErrorCodes.has(payload.code)) relayCode = payload.code;
      // Старый обработчик ещё не возвращает code, но его ответ имеет известный текст.
      if (!relayCode && response.status === 502 && payload.error === 'VK upload failed') relayCode = 'RELAY_VK_UPLOAD_FAILED';
      throw new Error('Photo transfer failed');
    }
    metadata = uploadMetadataSummary(data);
    const { server, photo, hash } = payload;
    if (typeof server !== 'number' || !Number.isSafeInteger(server) || server <= 0) {
      invalidParameter = 'server';
    } else if (typeof photo !== 'string' || !photo.trim() || /^\[\s*\]$/.test(photo.trim())) {
      invalidParameter = 'photo';
    } else if (typeof hash !== 'string' || !hash.trim()) {
      invalidParameter = 'hash';
    }
    if (invalidParameter || typeof server !== 'number' || typeof photo !== 'string' || typeof hash !== 'string') {
      throw new Error('Invalid VK upload metadata');
    }
    stage = 'photos.saveWallPhoto';
    const [saved] = await vkApiRequest<Array<{ id: number; owner_id: number; access_key?: string }>>(
      'photos.saveWallPhoto', token, { group_id: groupId, server, photo, hash }, 'POST'
    );
    if (!saved || !Number.isSafeInteger(saved.id) || !Number.isSafeInteger(saved.owner_id)) throw new Error('Missing VK attachment');
    return `photo${saved.owner_id}_${saved.id}${saved.access_key ? '_' + saved.access_key : ''}`;
  } catch (error) {
    const vkCode = error instanceof VkApiError && Number.isSafeInteger(error.vkCode) ? error.vkCode : undefined;
    if (error instanceof VkApiError && vkCode === 100) {
      invalidParameter = invalidPhotoParameter(error.message);
    }
    const timeout = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name);
    // Не логируем error целиком: сообщение и URL могут содержать ключи доступа.
    console.error(JSON.stringify({ event: 'vk_photo_upload_failed', requestId, attempt, stage, durationMs: Date.now() - startedAt,
      vkCode, relayStatus, relayCode, invalidParameter, timeout, relayBodyFormat,
      metadata, relay: relayDiagnostics, ...safeTransportError(error) }));
    const details = [
      `Этап: ${stage}`,
      ...(vkCode !== undefined ? [`код ВК: ${vkCode}`] : []),
      ...(invalidParameter ? [`неверный параметр: ${invalidParameter}`] : []),
      ...(relayStatus !== undefined && stage === 'photoRelay' ? [`HTTP: ${relayStatus}`] : []),
      ...(relayCode ? [relayCode] : []),
      ...(timeout ? ['превышено время ожидания'] : [])
    ];
    const diagnostic = ' ' + details.join('; ') + `. Номер запроса: ${requestId}.`;
    if (error instanceof VkApiError && error.vkCode === 6) {
      throw new DomainError('ВК ограничил частоту запросов. Повторите через минуту.' + diagnostic, { status: 429, code: 'VK_RATE_LIMITED' });
    }
    if (error instanceof VkApiError && [3, 5, 7, 15, 27, 28, 1051].includes(error.vkCode ?? -1)) {
      throw new DomainError('ВК не разрешил загрузить фото с доступом профиля. Проверьте права приложения и переподключите профиль ВК.' + diagnostic, {
        status: 422, code: 'VK_PHOTO_PERMISSION_DENIED'
      });
    }
    const permanentRelayError = relayCode && !['RELAY_VK_UPLOAD_FAILED', 'RELAY_VK_RESPONSE_INVALID'].includes(relayCode);
    const retryable = stage === 'photoRelay' && !permanentRelayError && (
      (invalidParameter === 'photo' && ['empty', 'empty-array'].includes(metadata?.photoState ?? '')) ||
      (relayStatus !== undefined && relayStatus >= 500) ||
      (relayStatus === undefined && (timeout || error instanceof TypeError))
    );
    throw new VkPhotoTransferError('Не удалось прикрепить фото в ВК. Запись не отправлена.' + diagnostic, Boolean(retryable));
  }
}

export async function sendVkPost(token: string, groupId: string, text: string, attachment?: string | string[]) {
  const attachments = Array.isArray(attachment) ? attachment : attachment ? [attachment] : [];
  try {
    const result = await vkApiRequest<{ post_id: number }>(
      'wall.post',
      token,
      {
        owner_id: -Math.abs(Number(groupId)),
        from_group: 1,
        message: text,
        ...(attachments.length ? { attachments: attachments.join(',') } : {}),
        ...(attachments.length > 1 ? { primary_attachments_mode: 'carousel' } : {})
      },
      'POST'
    );
    return {
      postId: result.post_id,
      url: `https://vk.com/wall-${Math.abs(Number(groupId))}_${result.post_id}`
    };
  } catch (error) {
    if (error instanceof VkApiError) {
      if (error.vkCode === 5) {
        throw new DomainError('Ключ доступа сообщества недействителен. Создайте новый ключ в настройках сообщества.', {
          status: 401,
          code: 'VK_TOKEN_INVALID'
        });
      }
      if ([27, 28, 1051].includes(error.vkCode ?? -1)) {
        throw new DomainError('ВК не принимает этот ключ для публикации. Создайте ключ в настройках сообщества с правом управления.', {
          status: 422,
          code: 'VK_COMMUNITY_TOKEN_INVALID'
        });
      }
      if (error.vkCode === 6) {
        throw new DomainError('ВК ограничил частоту запросов. Повторите через минуту.', { status: 429, code: 'VK_RATE_LIMITED' });
      }
      if ([7, 15, 214, 219].includes(error.vkCode ?? -1)) {
        throw new DomainError('Нет прав на публикацию в этой группе. Проверьте, что стена открыта и ключ создан администратором.', {
          status: 422,
          code: 'VK_PERMISSION_DENIED'
        });
      }
      if (error.vkCode === 100) {
        throw new DomainError('ВК отклонил текст поста. Проверьте разметку и длину.', {
          status: 422,
          code: 'VK_POST_INVALID'
        });
      }
    }
    throw new DomainError('ВК не подтвердил публикацию. Проверьте группу перед повтором.', {
      status: 502,
      code: 'VK_PUBLISH_FAILED'
    });
  }
}

/** wall.delete принимает пользовательский токен администратора сообщества. */
export async function deleteVkPost(userId: string, groupId: string, postId: string): Promise<void> {
  const group = Number(groupId);
  const post = Number(postId);
  if (!/^\d+$/.test(groupId) || !Number.isSafeInteger(group) || group <= 0 ||
      !/^\d+$/.test(postId) || !Number.isSafeInteger(post) || post <= 0) {
    throw new DomainError('Не удалось определить публикацию ВК. Запись сохранена в контент-плане.', {
      status: 409, code: 'VK_DELETE_TARGET_INVALID'
    });
  }
  const token = await getVkAccessToken(userId);
  if (!token) {
    throw new DomainError('Подключите профиль ВК с правами администратора сообщества для удаления публикации.', {
      status: 409, code: 'VK_TOKEN_REQUIRED'
    });
  }
  try {
    const result = await vkApiRequest<number>('wall.delete', token, {
      owner_id: -group, post_id: post
    }, 'POST', AbortSignal.timeout(20_000));
    if (result !== 1) throw new Error('Deletion not confirmed');
  } catch (error) {
    if (error instanceof VkApiError) {
      if (error.vkCode === 5) {
        throw new DomainError('Переподключите профиль ВК, чтобы удалить публикацию.', {
          status: 401, code: 'VK_DELETE_TOKEN_INVALID'
        });
      }
      if (error.vkCode === 6) {
        throw new DomainError('ВК ограничил частоту запросов. Повторите удаление через минуту.', {
          status: 429, code: 'VK_RATE_LIMITED'
        });
      }
      if ([7, 15, 20, 27, 28, 1051, 200, 203].includes(error.vkCode ?? -1)) {
        throw new DomainError('ВК не разрешил удалить публикацию. Проверьте права профиля администратора и доступ приложения к стене.', {
          status: 422, code: 'VK_DELETE_PERMISSION_DENIED'
        });
      }
    }
    throw new DomainError('ВК не подтвердил удаление. Проверьте сообщество перед повтором. Запись сохранена в контент-плане.', {
      status: 502, code: 'VK_DELETE_UNKNOWN'
    });
  }
}
