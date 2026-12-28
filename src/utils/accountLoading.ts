import type { SavedGroup, User } from '../api/types';

export type SourceCount = { id: string; membersCount: number | null };

function unauthorized(error: unknown) {
  return error instanceof Error && 'status' in error && error.status === 401;
}

export async function loadAccountData(get: <T>(path: string) => Promise<T>) {
  const [profile, groups] = await Promise.allSettled([
    get<{ user: User }>('/api/account/me'),
    get<SavedGroup[]>('/api/account/groups')
  ]);
  if (profile.status === 'fulfilled' && groups.status === 'fulfilled') {
    return { status: 'ready', user: profile.value.user, groups: groups.value } as const;
  }
  const expired = [profile, groups].some(result => result.status === 'rejected' && unauthorized(result.reason));
  return { status: expired ? 'unauthorized' : 'error' } as const;
}

export function mergeCounts(groups: SavedGroup[], counts: SourceCount[]) {
  const values = new Map(counts.map(({ id, membersCount }) => [id, membersCount]));
  return groups.map(group => {
    const value = values.get(group.id);
    return value === undefined ? group : { ...group, membersCount: value, followersCount: value };
  });
}

// Каждая партия загружается независимо от первоначальной загрузки кабинета.
export async function refreshCounts(
  groups: SavedGroup[],
  get: (path: string) => Promise<SourceCount[]>,
  current: () => boolean,
  apply: (counts: SourceCount[]) => void,
  onUnauthorized: () => void
) {
  const batchSize = 12;
  for (let i = 0; i < groups.length && current(); i += batchSize) {
    const ids = groups.slice(i, i + batchSize).map(group => group.id).join(',');
    let counts: SourceCount[];
    try {
      counts = await get(`/api/account/groups/counts?ids=${ids}`);
    } catch (error) {
      if (unauthorized(error)) {
        if (current()) onUnauthorized();
        return;
      }
      continue;
    }
    if (current() && counts.length) apply(counts);
  }
}

// Старая вкладка входа может пережить авторизацию в другой вкладке.
export async function checkLoginSession(get: (path: string) => Promise<unknown>) {
  try {
    await get('/api/account/me');
    return 'active';
  } catch (error) {
    return unauthorized(error) ? 'expired' : 'error';
  }
}
