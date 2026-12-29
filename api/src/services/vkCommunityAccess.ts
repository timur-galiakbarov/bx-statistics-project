import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac } from 'node:crypto';
import { env } from '../config/env.js';
import { VkCommunityToken } from '../models/VkCommunityToken.js';
import { decryptBotTokenWithKey, encryptBotTokenWithKey } from './contentPlanSecrets.js';

type Identity = { id: string; vkId?: string };
export function canConnectCommunities(user?: Identity) {
  return env.vkCommunityPilot && !!user && !!user.vkId &&
    (env.vkCommunityParticipants.has('vk:' + user.vkId) || env.vkCommunityParticipants.has('socstat:' + user.id));
}

// Участник определяется по сессии, а не по параметрам запрошенного отчёта.
export const communitySession = new AsyncLocalStorage<string>();

export function communityKeyReady() {
  return Buffer.from(env.vkCommunityKey, 'base64').length === 32;
}

function key(userId: string, groupId: string) {
  if (!communityKeyReady()) throw new Error('Community encryption unavailable');
  return createHmac('sha256', Buffer.from(env.vkCommunityKey, 'base64'))
    .update('vk-community:v1:' + userId + ':' + groupId).digest('base64');
}

export function sealCommunityToken(userId: string, groupId: string, token: string) {
  return encryptBotTokenWithKey(token, key(userId, groupId));
}

export async function communityCredential(userId: string, groupId: string) {
  if (communitySession.getStore() !== userId || !communityKeyReady()) return;
  const row = await VkCommunityToken.findOne({ userId, groupId, reconnect: false }).select('+encrypted').lean();
  if (!row) return;
  const invalidate = () => VkCommunityToken.updateOne(
    { _id: row._id, encrypted: row.encrypted }, { $set: { reconnect: true } }
  ).exec();
  try {
    return { token: decryptBotTokenWithKey(row.encrypted, key(userId, groupId)), groupId, invalidate };
  } catch {
    await invalidate();
  }
}
