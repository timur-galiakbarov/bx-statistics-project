import { createContext, useContext, useMemo } from 'react';
import { apiGet, apiPost, apiPatch, apiDelete } from './client';

export const ContentPlanOwnerContext = createContext('');

/** Каждый запрос хранит свой кабинет: ответ старого окна не попадёт в новый кабинет. */
export function scopedContentPlanPath(path: string, ownerId: string) {
  if (!ownerId || !/^\/api\/content-plan(?:\/|\?|$)/.test(path)) return path;
  return path + (path.includes('?') ? '&' : '?') + 'ownerId=' + encodeURIComponent(ownerId);
}

export function useContentPlanApi() {
  const ownerId = useContext(ContentPlanOwnerContext);
  return useMemo(() => ({
    apiGet: (<T,>(path: string) => apiGet<T>(scopedContentPlanPath(path, ownerId))) as typeof apiGet,
    apiPost: (<T,>(path: string, body?: unknown, options?: { keepalive?: boolean }) => apiPost<T>(scopedContentPlanPath(path, ownerId), body, options)) as typeof apiPost,
    apiPatch: (<T,>(path: string, body: unknown) => apiPatch<T>(scopedContentPlanPath(path, ownerId), body)) as typeof apiPatch,
    apiDelete: (<T,>(path: string) => apiDelete<T>(scopedContentPlanPath(path, ownerId))) as typeof apiDelete
  }), [ownerId]);
}
