import { vkDiagnostics, vkRequestUser } from './vkDiagnostics.js';
import { createHash } from 'node:crypto';

const VK_API_BASE_URL = 'https://api.vk.com/method';
const VK_API_VERSION = '5.131';
const VK_TOO_MANY_REQUESTS_CODE = 6;
const VK_PERMISSION_DENIED_CODES = new Set([7, 15]);
const VK_INTERNAL_ERROR_CODE = 10;
// VK отвечает 3 (unknown method), когда метод отключён или переименован.
const VK_UNKNOWN_METHOD_CODE = 3;
const VK_RETRY_DELAYS_MS = [450, 900, 1500];

type VkApiPayload<T> = {
  response?: T;
  error?: {
    error_code: number;
    error_msg: string;
    request_params?: Array<{ key: string; value: string }>;
  };
};

export class VkApiError extends Error {
  status: number;
  code: string;
  vkCode?: number;
  method?: string;
  groupId?: string;

  constructor(message: string, options: { status?: number; code?: string; vkCode?: number } = {}) {
    super(message);
    this.name = 'VkApiError';
    this.status = options.status ?? 502;
    this.code = options.code ?? 'VK_API_ERROR';
    this.vkCode = options.vkCode;
  }
}

// Только разрешённые поля. Тело ошибки и параметры запроса могут содержать токен.
export function describeVkFailure(error: VkApiError, userId: string | undefined, userToken: boolean) {
  if (error.method) {
    console.error('vk_api_error', JSON.stringify({
      method: error.method, vkCode: error.vkCode ?? null,
      userId: userId ?? null, groupId: error.groupId ?? null
    }));
  }
  if (userToken && (error.vkCode === 5 || error.code === 'VK_TOKEN_REQUIRED')) {
    return { code: 'VK_RECONNECT_REQUIRED', message: 'Чтобы продолжить, войдите через ВКонтакте ещё раз.', vkCode: error.vkCode };
  }
  return { code: error.code, message: error.message, vkCode: error.vkCode };
}

/** VK uses both 7 (permission denied) and 15 (access denied) for restricted data. */
export function isVkPermissionDeniedError(error: unknown): error is VkApiError {
  return error instanceof VkApiError && VK_PERMISSION_DENIED_CODES.has(error.vkCode ?? -1);
}

/**
 * stats.get answers 10 (internal error) instead of 15 for some communities on every period and
 * stats group — seen on a 400k group the user manages. Treat it like restricted statistics.
 * Code 3 covers a method VK disabled: for such a community statistics are unavailable either way.
 */
export function isVkStatsUnavailableError(error: unknown): error is VkApiError {
  return (
    isVkPermissionDeniedError(error) ||
    (error instanceof VkApiError && error.vkCode === 9) ||
    (error instanceof VkApiError && (error.vkCode === VK_INTERNAL_ERROR_CODE || error.vkCode === VK_UNKNOWN_METHOD_CODE))
  );
}

function delay(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function performVkApiRequest<T>(
  method: string,
  accessToken: string,
  params: Record<string, string | number | boolean | undefined>,
  httpMethod: 'GET' | 'POST' = 'GET',
  signal?: AbortSignal
) {
  const query = new URLSearchParams({
    access_token: accessToken,
    v: VK_API_VERSION
  });

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      query.set(key, String(value));
    }
  }

  // Длинный текст сообщения не помещается в URL, поэтому messages.send идёт POST-ом.
  const response = httpMethod === 'POST'
    ? await fetch(`${VK_API_BASE_URL}/${method}`, { method: 'POST', body: query, signal })
    : await fetch(`${VK_API_BASE_URL}/${method}?${query.toString()}`, { signal });
  const payload = (await response.json()) as VkApiPayload<T>;

  if (!response.ok || payload.error) {
    throw new VkApiError(payload.error?.error_msg ?? 'VK API request failed', {
      vkCode: payload.error?.error_code
    });
  }

  if (payload.response === undefined) {
    throw new VkApiError('VK API returned an empty response');
  }

  return payload.response;
}

// Один бюджет для чтения с тем же ключом во всех вкладках, включая фоновые
// счётчики. В очереди храним только отпечаток ключа. Публикации не задерживаем.
const readQueues = new Map<string, Promise<void>>();
async function scheduleRead<T>(token: string, run: () => Promise<T>) {
  const key = createHash('sha256').update(token).digest('hex');
  const previous = readQueues.get(key);
  let release!: () => void;
  const slot = new Promise<void>(resolve => { release = resolve; });
  readQueues.set(key, slot);
  await previous;
  const started = performance.now();
  let interval = 360;
  try {
    return await run();
  } catch (error) {
    if (error instanceof VkApiError && error.vkCode === 6) interval = 1100;
    throw error;
  } finally {
    setTimeout(() => {
      if (readQueues.get(key) === slot) readQueues.delete(key);
      release();
    }, Math.max(0, interval - (performance.now() - started)));
  }
}

const pendingReads = new Map<string, Promise<unknown>>();

// Объединяем только совпадающие чтения до завершения запроса, включая повторы.
// Запросы со своим сигналом отмены должны оставаться независимыми.
export function shareVkRead<T>(
  userId: string, method: string, token: string, params: Record<string, unknown>, run: () => Promise<T>
): Promise<T> {
  const key = createHash('sha256').update(JSON.stringify([userId, method, token, params])).digest('hex');
  const pending = pendingReads.get(key);
  if (pending) {
    vkDiagnostics.record(method, 'joined');
    return pending as Promise<T>;
  }
  const result = run().finally(() => pendingReads.delete(key));
  pendingReads.set(key, result);
  return result;
}

export async function vkApiRequest<T>(
  method: string,
  accessToken: string,
  params: Record<string, string | number | boolean | undefined>,
  httpMethod: 'GET' | 'POST' = 'GET',
  signal?: AbortSignal
) {
  const run = () => sendWithRetry<T>(method, accessToken, params, httpMethod, signal);
  if (!signal && method === 'wall.get' && httpMethod === 'GET') {
    return shareVkRead(vkRequestUser.getStore() ?? '', method, accessToken, params, run);
  }
  return run();
}

async function sendWithRetry<T>(
  method: string,
  accessToken: string,
  params: Record<string, string | number | boolean | undefined>,
  httpMethod: 'GET' | 'POST' = 'GET',
  signal?: AbortSignal
) {
  const queued = /^(groups\.get(ById)?|groups\.search|wall\.get|partnerStats\..+)$/.test(method);
  const send = async (attempt: number) => {
    signal?.throwIfAborted();
    try {
      const result = await performVkApiRequest<T>(method, accessToken, params, httpMethod, signal);
      vkDiagnostics.record(method, 'success', { retry: attempt > 0 });
      return result;
    } catch (error) {
      vkDiagnostics.record(method, 'failure', { retry: attempt > 0, code: error instanceof VkApiError ? error.vkCode : undefined });
      throw error;
    }
  };
  for (let attempt = 0; attempt <= VK_RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await (queued ? scheduleRead(accessToken, () => send(attempt)) : send(attempt));
    } catch (error) {
      if (
        error instanceof VkApiError &&
        error.vkCode === VK_TOO_MANY_REQUESTS_CODE &&
        attempt < VK_RETRY_DELAYS_MS.length
      ) {
        await delay(VK_RETRY_DELAYS_MS[attempt]);
        continue;
      }

      if (error instanceof VkApiError) {
        error.method = method;
        const id = String(params.group_id ?? params.owner_id ?? '');
        if (/^-?[1-9]\d{0,14}$/.test(id)) error.groupId = id.replace(/^-/, '');
      }
      throw error;
    }
  }

  throw new VkApiError('VK API request failed');
}
