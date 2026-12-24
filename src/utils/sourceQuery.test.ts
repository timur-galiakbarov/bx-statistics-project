import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesVkGroup, vkSearchQuery } from './sourceQuery';

test('поиск сохраняет домен ВК, отбрасывает параметры и выбирает сообщество по ID или адресу', () => {
  const group = { id: 123, screen_name: 'example' };
  assert.equal(vkSearchQuery(' https://m.vk.ru/example/?from=test#x '), 'https://m.vk.ru/example/');
  assert.equal(vkSearchQuery('Клуб #1'), 'Клуб #1');
  for (const query of ['123', 'club123', 'vk.ru/public123', 'https://m.vk.com/event123/?a=1', 'www.vk.com/Example#x', '@example']) {
    assert.equal(matchesVkGroup(group, query), true);
  }
  assert.equal(matchesVkGroup(group, 'vk.com/club124'), false);
});
