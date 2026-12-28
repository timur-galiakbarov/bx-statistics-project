import assert from 'node:assert/strict';
import test from 'node:test';
import type { SavedGroup } from '../api/types';
import { checkLoginSession, loadAccountData, mergeCounts, refreshCounts } from './accountLoading';

const groups: SavedGroup[] = Array.from({ length: 190 }, (_, i) => ({
  id: String(i), externalId: String(i), vkGroupId: String(i), name: 'Group ' + i,
  platform: 'vk', source: 'bookmark', isTracked: true, url: '', membersCount: 1
}));
const failure = (status: number) => Object.assign(new Error(), { status });

test('профиль и 190 групп готовы без запросов к платформам', async () => {
  const paths: string[] = [];
  const result = await loadAccountData(async <T>(path: string) => {
    paths.push(path);
    return (path.endsWith('/me') ? { user: { id: 'user' } } : groups) as T;
  });
  assert.deepEqual(paths, ['/api/account/me', '/api/account/groups']);
  assert.deepEqual(result, { status: 'ready', user: { id: 'user' }, groups });
});

test('только 401 в профиле или списке групп требует входа, даже при двух ошибках', async () => {
  for (const endpoint of ['me', 'groups']) {
    for (const error of [failure(403), failure(429), failure(500), failure(504), new TypeError('network')]) {
      const result = await loadAccountData(async <T>(path: string) => {
        if (path.endsWith(endpoint)) throw error;
        return {} as T;
      });
      assert.equal(result.status, 'error');
    }
    const result = await loadAccountData(async path => { throw failure(path.endsWith(endpoint) ? 401 : 504); });
    assert.equal(result.status, 'unauthorized');
  }
});

test('после таймаута первой партии оставшиеся счётчики обновляются без потери порядка и сохранённых данных', async () => {
  let updated = groups;
  const requested: string[] = [];
  await refreshCounts(groups, async path => {
    const ids = path.split('ids=')[1].split(',');
    assert.ok(ids.length <= 12);
    requested.push(...ids);
    if (ids.includes('0')) throw failure(504);
    return ids.map(id => ({ id, membersCount: id === '12' ? 0 : id === '13' ? null : 74 }));
  }, () => true, counts => { updated = mergeCounts(updated, counts); }, () => assert.fail());
  assert.deepEqual(requested, groups.map(group => group.id));
  assert.deepEqual(updated.map(group => group.id), requested);
  assert.equal(updated[0], groups[0]);
  assert.equal(updated[12].membersCount, 0);
  assert.equal(updated[13].followersCount, null);
  assert.equal(updated[189].membersCount, 74);
  assert.equal(groups[189].membersCount, 1);
});

test('устаревшая загрузка не меняет счётчики и не сбрасывает новую сессию', async () => {
  for (const expired of [true, false]) {
    let current = true;
    let calls = 0;
    await refreshCounts(groups, async () => {
      calls++;
      current = false;
      if (expired) throw failure(401);
      return [{ id: '0', membersCount: 2 }];
    }, () => current, () => assert.fail(), () => assert.fail());
    assert.equal(calls, 1);
  }
});

test('401 в активной фоновой загрузке прекращает запросы и требует входа', async () => {
  let logins = 0;
  await refreshCounts(groups, async () => { throw failure(401); }, () => true,
    () => assert.fail(), () => { logins++; });
  assert.equal(logins, 1);
});

test('старая вкладка видит вход в другой вкладке, новый OAuth нужен только при 401', async () => {
  let loggedIn = false;
  const get = async (path: string) => {
    assert.equal(path, '/api/account/me');
    if (!loggedIn) throw failure(401);
    return { user: { id: 'existing' } };
  };
  assert.equal(await checkLoginSession(get), 'expired');
  loggedIn = true;
  assert.equal(await checkLoginSession(get), 'active');
  for (const error of [failure(429), failure(504), new TypeError('network')]) {
    assert.equal(await checkLoginSession(async () => { throw error; }), 'error');
  }
});
