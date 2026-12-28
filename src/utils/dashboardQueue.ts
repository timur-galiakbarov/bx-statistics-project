import type { SavedGroup } from '../api/types';

export function dashboardRowKey(group: SavedGroup) {
  return [group.id, group.externalId, group.platform, group.source].join(':');
}

// Смена фильтра или прокрутка меняет приоритет следующего запроса.
export function takeDashboardRow(pending: SavedGroup[], visible: Set<string>) {
  const index = pending.findIndex(group => visible.has(group.id));
  return pending.splice(Math.max(0, index), 1)[0];
}
