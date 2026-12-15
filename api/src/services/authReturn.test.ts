import assert from 'node:assert/strict';
import test from 'node:test';
import { generateInvitationToken } from './contentPlanInvitations.js';
import { appReturnUrl, invitationReturnPath, safeReturnPath } from './authReturn.js';

test('возврат после входа разрешён только на страницы своего приложения', () => {
  const invite = invitationReturnPath(generateInvitationToken());
  assert.equal(safeReturnPath(invite), invite);
  assert.equal(safeReturnPath('/placements'), '/placements');
  for (const value of [
    null,
    undefined,
    '/dashboard',
    '/content-plan',
    'https://evil.example/invite/' + 'a'.repeat(43),
    '//evil.example/app',
    '/invite/short',
    '/invite/' + 'a'.repeat(43) + '?next=/dashboard',
    '/placements?x=1'
  ]) {
    assert.equal(safeReturnPath(value), null, String(value));
  }
});

test('полный адрес возврата строится от адреса приложения и не допускает внешний путь', () => {
  const invite = invitationReturnPath(generateInvitationToken());
  assert.equal(
    appReturnUrl(invite, 'https://socstat.ru/app/dashboard'),
    `https://socstat.ru/app${invite}`
  );
  assert.equal(appReturnUrl('https://evil.example/app', 'https://socstat.ru/app/dashboard'), null);
});
