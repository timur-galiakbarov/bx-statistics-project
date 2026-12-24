import { VkApiError, vkApiRequest } from './vkClient.js';

type Group = { id: number; screen_name?: string; deactivated?: string };

export async function searchVkGroups(token: string, query: string, count: number, offset: number) {
  const q = query.trim();
  const link = q.match(/^(?:https?:\/\/)?(?:(?:m|www)\.)?vk\.(?:com|ru)\/([^?#]*)/i);
  const ref = link ? link[1].replace(/\/+$/, '') : q;
  const numeric = ref.match(/^(?:club|public|event|-)?([1-9]\d*)$/i);
  if (!link && !numeric && !/^@[\w.]+$/.test(ref)) {
    return vkApiRequest<{ count: number; items: Group[] }>('groups.search', token, { q, count, offset });
  }

  const groupId = numeric?.[1] ?? ref.replace(/^@/, '');
  const empty = { count: 0, items: [] };
  if (!/^[\w.]+$/.test(groupId)) return empty;
  try {
    const [group] = await vkApiRequest<Group[]>('groups.getById', token, {
      group_id: groupId,
      fields: 'members_count,screen_name,photo_50,photo_100,photo_200'
    });
    if (!group?.id || group.deactivated) return empty;
    return { count: 1, items: offset || !count ? [] : [group] };
  } catch (error) {
    if (error instanceof VkApiError && error.vkCode === 100) return empty;
    throw error;
  }
}
