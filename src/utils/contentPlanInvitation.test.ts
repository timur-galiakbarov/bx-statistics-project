import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInvitationMessage } from '../../api/src/services/contentPlanInvitations';
import { telegramShareUrl } from './contentPlanInvitation';

test('Telegram получает штатную ссылку Share с выбором чата, без публикации на стене', () => {
  const invite = 'https://socstat.ru/app/invite/' + 'a'.repeat(43);
  const message = buildInvitationMessage('Анна Морозова', invite);
  const share = new URL(telegramShareUrl(message, invite));
  assert.equal(share.origin + share.pathname, 'https://t.me/share/url');
  assert.equal(share.searchParams.get('url'), invite);
  const text = share.searchParams.get('text') ?? '';
  assert.match(text, /Анна Морозова/);
  assert.match(text, /редактором контент-плана/);
  assert.equal(text.includes(invite), false, 'Ссылка передаётся отдельным параметром');
  assert.equal(share.toString().includes('vk.com'), false);
  assert.equal(/отправлено|доставлено/i.test(share.toString()), false);
});
