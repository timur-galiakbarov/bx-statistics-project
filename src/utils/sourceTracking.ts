import type { SavedGroup, SocialPlatform } from '../api/types';

export type TrackableSource = {
  platform: SocialPlatform;
  externalId: string;
  name: string;
  handle?: string;
  url?: string;
  photo?: string;
  membersCount?: number | null;
};

export type SourceTrackingState = {
  isTracked: boolean;
  trackedSince?: string;
};

function sourceTokens(platform: SocialPlatform, externalId?: string | null, handle?: string | null) {
  const tokens = new Set<string>();
  const id = externalId?.trim();
  if (id) tokens.add(platform === 'telegram' ? id.replace(/^@/, '').toLowerCase() : id);
  const normalizedHandle = handle?.trim().replace(/^@/, '').toLowerCase();
  if (normalizedHandle) tokens.add(normalizedHandle);
  return tokens;
}

export function sourceIdentityKey(platform: SocialPlatform, externalId: string, handle?: string) {
  return `${platform}:${platform === 'telegram' ? (handle ?? externalId).replace(/^@/, '').toLowerCase() : externalId}`;
}

/** Возвращает состояние отслеживания по любой записи источника и самую раннюю дату текущего отслеживания. */
export function getSourceTracking(
  groups: SavedGroup[],
  source: Pick<TrackableSource, 'platform' | 'externalId' | 'handle'>
): SourceTrackingState {
  const wanted = sourceTokens(source.platform, source.externalId, source.handle);
  const tracked = groups.filter((group) => {
    if (group.platform !== source.platform || !group.isTracked) return false;
    const candidates = sourceTokens(group.platform, group.externalId, group.handle);
    return [...wanted].some((token) => candidates.has(token));
  });
  if (!tracked.length) return { isTracked: false };

  const dates = tracked
    .map((group) => group.trackedSince)
    .filter((value): value is string => Boolean(value))
    .map((value) => ({ value, time: Date.parse(value) }))
    .filter(({ time }) => Number.isFinite(time))
    .sort((left, right) => left.time - right.time);

  return { isTracked: true, trackedSince: dates[0]?.value };
}

export function buildTrackSourceRequest(source: TrackableSource) {
  return {
    platform: source.platform,
    group: {
      externalId: source.externalId,
      name: source.name,
      handle: source.handle,
      url: source.url,
      photo: source.photo,
      membersCount: source.membersCount
    }
  };
}

export function untrackSourcePath(source: Pick<TrackableSource, 'platform' | 'externalId' | 'handle'>) {
  const query = source.handle ? `?handle=${encodeURIComponent(source.handle)}` : '';
  return `/api/account/groups/tracked/${encodeURIComponent(source.platform)}/${encodeURIComponent(source.externalId)}${query}`;
}
