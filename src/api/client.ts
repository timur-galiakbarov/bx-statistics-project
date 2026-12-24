import { getVisitId } from '../utils/visitId';

export type ApiResult<T> = {
  success?: boolean;
  data: T;
};

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export const vkReconnectEvent = 'socstat:vk-reconnect';
const apiBase = import.meta.env.VITE_API_BASE ?? '';

// Сервер привязывает действия пользователя к текущему визиту для статистики в админке.
const visitHeaders = () => ({ 'X-Socstat-Visit': getVisitId() });

async function getErrorMessage(response: Response, path: string) {
  try {
    const result = (await response.json()) as { message?: string; error?: string };
    if (result.error === 'VK_RECONNECT_REQUIRED') window.dispatchEvent(new Event(vkReconnectEvent));
    return result.message ?? result.error ?? `API ${response.status}: ${path}`;
  } catch {
    return `API ${response.status}: ${path}`;
  }
}

export async function apiGet<T>(path: string): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    credentials: 'include',
    headers: visitHeaders()
  });

  if (!response.ok) {
    throw new ApiError(await getErrorMessage(response, path), response.status);
  }

  const result = (await response.json()) as ApiResult<T>;
  // Сводка и сравнение возвращают HTTP 200 даже при отказе одного источника.
  if (/^\/api\/(dashboard\/summary|compare|posts\/analyze)\b/.test(path)) {
    type Row = { error?: { code?: string } | null };
    const data = result.data as { groups?: Row[]; items?: Row[] };
    if ((data.groups ?? data.items)?.some((row) => row.error?.code === 'VK_RECONNECT_REQUIRED')) {
      window.dispatchEvent(new Event(vkReconnectEvent));
    }
  }
  return result.data;
}

export async function apiPost<T>(path: string, body?: unknown, options: { keepalive?: boolean } = {}): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    method: 'POST',
    credentials: 'include',
    keepalive: options.keepalive,
    headers: {
      'Content-Type': 'application/json',
      ...visitHeaders()
    },
    body: body ? JSON.stringify(body) : undefined
  });

  if (!response.ok) {
    throw new ApiError(await getErrorMessage(response, path), response.status);
  }

  const result = (await response.json()) as ApiResult<T>;
  return result.data;
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json', ...visitHeaders() }, body: JSON.stringify(body) });
  if (!response.ok) throw new ApiError(await getErrorMessage(response, path), response.status);
  return ((await response.json()) as ApiResult<T>).data;
}

export async function apiDelete<T>(path: string): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: visitHeaders()
  });

  if (!response.ok) {
    throw new ApiError(await getErrorMessage(response, path), response.status);
  }

  const result = (await response.json()) as ApiResult<T>;
  return result.data;
}
