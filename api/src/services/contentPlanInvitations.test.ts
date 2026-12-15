import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildInvitationMessage,
  generateInvitationToken,
  hashInvitationToken,
  invitationPath,
  validInvitationToken
} from './contentPlanInvitations.js';
import { DomainError } from '../errors/domainError.js';

test('токен приглашения случаен, URL-безопасен и не хранится в открытом виде', () => {
  const first = generateInvitationToken();
  const second = generateInvitationToken();
  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, second);
  assert.match(hashInvitationToken(first), /^[a-f0-9]{64}$/);
  assert.notEqual(hashInvitationToken(first), first);
  assert.equal(validInvitationToken(first), first);
  assert.equal(invitationPath(first), `/invite/${first}`);
});

test('некорректный токен отклоняется до обращения к базе', () => {
  for (const value of [undefined, null, '', 'short', `${generateInvitationToken()}x`, 'a'.repeat(42), 'a'.repeat(43) + '/']) {
    assert.throws(() => validInvitationToken(value), (error: unknown) => (
      error instanceof DomainError && error.status === 404 && error.code === 'INVITATION_INVALID'
    ));
  }
});

test('сообщение содержит имя приглашающего, назначение, ссылку и правило личной отправки', () => {
  const token = generateInvitationToken();
  const url = `https://socstat.ru/app${invitationPath(token)}`;
  const message = buildInvitationMessage('Анна Морозова', url);
  assert.match(message, /Анна Морозова/);
  assert.match(message, /редактором контент-плана/);
  assert.match(message, /создавать, редактировать, планировать и публиковать/);
  assert.match(message, /Подключениями и оплатой управляет владелец/);
  assert.match(message, /Тариф и лимиты генерации общие/);
  assert.ok(message.includes(url));
  assert.match(message, /7 дней/);
  assert.match(message, /одному человеку/);
  assert.match(message, /лично/);
  assert.doesNotMatch(message, /отправлено|доставлено/i);
});

test('если имя владельца пустое, сообщение всё равно понятно', () => {
  const message = buildInvitationMessage('  ', 'https://socstat.ru/app/invite/token');
  assert.match(message, /^Владелец кабинета приглашает/);
});
