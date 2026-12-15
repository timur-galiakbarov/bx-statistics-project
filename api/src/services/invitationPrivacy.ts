const INVITE_PATH_TOKEN = /(\/invite\/)[A-Za-z0-9_-]{32,128}/g;
const API_INVITE_TOKEN = /(\/api\/content-plan-invitations\/)[A-Za-z0-9_-]{32,128}/g;
const NEXT_INVITE_TOKEN = /([?&]next=)(?:%2F|\/)invite(?:%2F|\/)[A-Za-z0-9_-]{32,128}/gi;

/** Токен приглашения не должен попадать в логи, аналитику и сохранённые визиты. */
export function redactInvitationTokens(value: string) {
  return value
    .replace(API_INVITE_TOKEN, '$1[redacted]')
    .replace(INVITE_PATH_TOKEN, '$1[redacted]')
    .replace(NEXT_INVITE_TOKEN, '$1/invite/[redacted]');
}
