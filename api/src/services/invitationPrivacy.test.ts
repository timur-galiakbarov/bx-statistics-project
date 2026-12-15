import assert from 'node:assert/strict';
import test from 'node:test';
import { generateInvitationToken } from './contentPlanInvitations.js';
import { redactInvitationTokens } from './invitationPrivacy.js';

test('токен приглашения вырезается из адресов логов и аналитики', () => {
  const token = generateInvitationToken();
  const values = [
    `/app/invite/${token}`,
    `/api/content-plan-invitations/${token}`,
    `/api/auth/vk/start?next=%2Finvite%2F${token}`,
    `/api/auth/vk/start?next=/invite/${token}`
  ];
  for (const value of values) {
    const redacted = redactInvitationTokens(value);
    assert.equal(redacted.includes(token), false, redacted);
    assert.match(redacted, /\[redacted\]/);
  }
  assert.equal(redactInvitationTokens('/app/dashboard?next=/content-plan'), '/app/dashboard?next=/content-plan');
});
