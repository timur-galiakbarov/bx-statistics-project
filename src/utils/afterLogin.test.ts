import assert from 'node:assert/strict';
import test from 'node:test';
import { getAfterLoginPath } from './afterLogin';

test('после входа можно вернуться на приглашение и на прежнюю страницу площадок', () => {
  const invite = '/invite/' + 'a'.repeat(43);
  assert.equal(getAfterLoginPath(invite), invite);
  assert.equal(getAfterLoginPath('/placements'), '/placements');
  for (const value of [null, '/dashboard', 'https://evil.example', '//evil.example/app', '/invite/short', invite + '?x=1']) {
    assert.equal(getAfterLoginPath(value), null, String(value));
  }
});
