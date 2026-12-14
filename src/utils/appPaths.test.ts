import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appHref, APP_BASENAME } from './appPaths';

test('ссылки из документа живут под базовым путём приложения', () => {
  assert.equal(APP_BASENAME, '/app');
  assert.equal(appHref('/analytics/report'), '/app/analytics/report');
  assert.equal(appHref('analytics/report'), '/app/analytics/report');
});
