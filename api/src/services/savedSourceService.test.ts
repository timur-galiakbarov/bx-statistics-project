import assert from 'node:assert/strict';
import test from 'node:test';
import type { SavedGroup } from '../store/types.js';
import { createSavedSourceRefresher } from './savedSourceService.js';

function source(platform: SavedGroup['platform'], id = '42'): SavedGroup {
  return { id, platform, externalId: id, vkGroupId: id, name: 'Money Planner', url: '', source: 'free', isTracked: true, membersCount: 1 };
}

test('заменяет сохранённую единицу на 74, сохраняет порядок и не меняет входные данные', async () => {
  const groups = [source('vk'), source('telegram'), source('youtube')];
  const refresh = createSavedSourceRefresher(async () => 74);
  const result = await refresh('user', groups);
  assert.deepEqual(result.map((group) => group.membersCount), [74, 74, 74]);
  assert.deepEqual(result.map((group) => group.platform), ['vk', 'telegram', 'youtube']);
  assert.deepEqual(groups.map((group) => group.membersCount), [1, 1, 1]);
});

test('ошибка одного источника не мешает остальным; ноль и скрытый счётчик не заменяются старым числом', async () => {
  const refresh = createSavedSourceRefresher(async (_, group) => {
    if (group.platform === 'vk') throw new Error('unavailable');
    return group.platform === 'telegram' ? 0 : null;
  });
  const result = await refresh('user', [source('vk'), source('telegram'), { ...source('youtube'), followersCount: 1 }]);
  assert.deepEqual(result.map((group) => group.membersCount), [1, 0, null]);
  assert.equal(result[2].followersCount, null);
});

test('объединяет одновременные запросы и кэширует счётчик отдельно для каждого пользователя', async () => {
  let calls = 0;
  const refresh = createSavedSourceRefresher(async () => { calls++; return 74; });
  await Promise.all([refresh('user', [source('vk'), source('vk')]), refresh('user', [source('vk')])]);
  const result = await refresh('user', [{ ...source('vk'), name: 'Новое название' }]);
  assert.equal(calls, 1);
  assert.equal(result[0].name, 'Новое название');
  await refresh('another-user', [source('vk')]);
  assert.equal(calls, 2);
});

test('некорректный счётчик сохраняет старое значение и допускает повторную загрузку', async () => {
  let calls = 0;
  const refresh = createSavedSourceRefresher(async () => ++calls === 1 ? undefined : 74);
  assert.equal((await refresh('user', [source('vk')]))[0].membersCount, 1);
  assert.equal((await refresh('user', [source('vk')]))[0].membersCount, 74);
});
