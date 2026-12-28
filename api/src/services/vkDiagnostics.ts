import { AsyncLocalStorage } from 'node:async_hooks';

export const vkRequestUser = new AsyncLocalStorage<string>();

type Event = 'success' | 'failure' | 'paused' | 'cardHit' | 'cardJoined' | 'cardsRequested' | 'joined';
function bucket(userId: string, method: string) {
  return {
    userId, method, attempts: 0, retries: 0, success: 0, failure: 0, paused: 0,
    cardHit: 0, cardJoined: 0, joined: 0, cardsRequested: 0, errors: {} as Record<string, number>
  };
}

function createVkDiagnostics() {
  const counters = new Map<string, ReturnType<typeof bucket>>();
  function flush() {
    for (const row of counters.values()) console.info('vk_request_stats', JSON.stringify(row));
    counters.clear();
  }
  function record(method: string, event: Event, options: { code?: number; retry?: boolean; count?: number } = {}) {
    const userId = vkRequestUser.getStore();
    if (!userId || !/^[a-zA-Z]+\.[a-zA-Z]+$/.test(method)) return;
    const key = userId + ':' + method;
    if (!counters.has(key) && counters.size >= 5000) flush();
    const row = counters.get(key) ?? bucket(userId, method);
    counters.set(key, row);
    row[event] += options.count ?? 1;
    if (event === 'success' || event === 'failure') {
      row.attempts++;
      if (options.retry) row.retries++;
    }
    if (event === 'failure') {
      const code = Number.isInteger(options.code) ? String(options.code) : 'other';
      row.errors[code] = (row.errors[code] ?? 0) + 1;
    }
  }
  return { record, flush };
}

export const vkDiagnostics = createVkDiagnostics();
setInterval(vkDiagnostics.flush, 60_000).unref();
