import { createHash, randomBytes } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { env } from '../config/env.js';
import { VkCommunityToken } from '../models/VkCommunityToken.js';
import { getVkAccessToken } from '../repositories/accountRepository.js';
import { redis } from '../services/redis.js';
import { vkApiRequest } from '../services/vkClient.js';
import { canConnectCommunities, communityKeyReady, sealCommunityToken } from '../services/vkCommunityAccess.js';

type Group = { id: string; name: string };
export const communityRouter = Router();
communityRouter.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!canConnectCommunities(req.user)) {
    res.sendStatus(404);
    return;
  }
  next();
});

async function administered(userId: string) {
  const token = await getVkAccessToken(userId);
  if (!token) throw new Error('No user token');
  const groups = new Map<string, Group>();
  let offset = 0;
  while (true) {
    const page = await vkApiRequest<{ count: number; items: { id: number; name: string }[] }>(
      'groups.get', token, { filter: 'admin', extended: 1, count: 1000, offset }
    );
    const before = groups.size;
    for (const item of page.items) groups.set(String(item.id), { id: String(item.id), name: item.name });
    offset += page.items.length;
    if (offset >= page.count || before === groups.size) return groups;
  }
}

communityRouter.get('/', async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const saved = await VkCommunityToken.find({ userId }).select('groupId name reconnect').lean();
    const groups = await administered(userId).catch(() => null);
    const list = new Map(groups ?? []);
    const connected = new Map(saved.map(row => [row.groupId, row]));
    for (const row of saved) {
      if (!list.has(row.groupId)) list.set(row.groupId, { id: row.groupId, name: row.name });
    }
    res.json({ success: true, data: {
      ready: communityKeyReady() && !!env.vkClientSecret && redis.isReady,
      unavailable: !groups,
      groups: [...list.values()].map(group => ({
        ...group, admin: !!groups?.has(group.id), connected: connected.has(group.id),
        reconnect: !!connected.get(group.id)?.reconnect
      }))
    } });
  } catch (error) { next(error); }
});

function stateKey(req: Request, state: string) {
  const session = req.cookies?.[env.sessionCookie];
  if (!session || !req.user) throw new Error('Missing session');
  return 'vk:communities:' + createHash('sha256').update(JSON.stringify([req.user.id, session, state])).digest('hex');
}

export function selection(ids: unknown, groups: Map<string, Group>) {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !groups.has(id))) return [];
  return [...new Set<string>(ids)].map(id => groups.get(id)!);
}

communityRouter.post('/start', async (req, res) => {
  try {
    if (!req.is('application/json') || !communityKeyReady() || !env.vkClientSecret || !redis.isReady) {
      res.status(503).json({ message: 'Подключение пока не настроено.' });
      return;
    }
    const selected = selection(req.body?.ids, await administered(req.user!.id));
    if (!selected.length) {
      res.status(400).json({ message: 'Обновите список и выберите сообщества, которыми вы управляете.' });
      return;
    }
    const state = 'community_' + randomBytes(24).toString('hex');
    const params = new URLSearchParams({
      client_id: env.vkClientId, redirect_uri: env.vkPublicRedirectUrl, response_type: 'code',
      group_ids: selected.map(group => group.id).join(','), scope: 'photos', v: '5.199', state
    });
    await redis.set(stateKey(req, state), JSON.stringify(selected), { EX: 600 });
    res.json({ success: true, data: { url: 'https://oauth.vk.com/authorize?' + params } });
  } catch {
    res.status(502).json({ message: 'Не удалось проверить права в VK. Обновите список и попробуйте ещё раз.' });
  }
});

export function approvedTokens(payload: unknown, groups: Group[]) {
  const approved = new Map<string, string>();
  if (!payload || typeof payload !== 'object' || 'error' in payload) return approved;
  const data = payload as Record<string, unknown>;
  const items = Array.isArray(data.groups) ? data.groups : [];
  for (const group of groups) {
    const token = items.find(row => String(row?.group_id) === group.id)?.access_token ?? data['access_token_' + group.id];
    if (typeof token === 'string' && token.trim()) approved.set(group.id, token);
  }
  return approved;
}

export const finishCommunityAuth: RequestHandler = async (req, res, next) => {
  const { state, code } = req.query;
  if (typeof state !== 'string' || !state.startsWith('community_')) return next();
  const back = (status: string) => {
    const url = new URL('/app/account', env.authSuccessRedirectUrl);
    url.searchParams.set('communities', status);
    res.redirect(url.toString());
  };
  if (!req.user || !canConnectCommunities(req.user) || !redis.isReady) return back('failed');
  try {
    const raw = await redis.getDel(stateKey(req, state));
    if (!raw) return back('expired');
    if (req.query.error === 'access_denied') return back('cancelled');
    if (typeof code !== 'string' || !code || !communityKeyReady()) return back('failed');
    const groups: Group[] = JSON.parse(raw);
    const response = await fetch('https://oauth.vk.com/access_token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ client_id: env.vkClientId, client_secret: env.vkClientSecret,
        redirect_uri: env.vkPublicRedirectUrl, code })
    });
    if (!response.ok) return back('failed');
    const tokens = approvedTokens(await response.json(), groups);
    if (!tokens.size) return back('failed');
    const userId = req.user.id;
    await VkCommunityToken.bulkWrite(groups.filter(group => tokens.has(group.id)).map(({ id: groupId, name }) => ({
      updateOne: {
        filter: { userId, groupId }, upsert: true,
        update: { $set: { name, encrypted: sealCommunityToken(userId, groupId, tokens.get(groupId)!), reconnect: false } }
      }
    })));
    back(tokens.size === groups.length ? 'connected' : 'partial');
  } catch { back('failed'); }
};

communityRouter.delete('/:id', async (req, res, next) => {
  try {
    await VkCommunityToken.deleteOne({ userId: req.user!.id, groupId: req.params.id });
    res.json({ success: true, data: true });
  } catch (error) { next(error); }
});
