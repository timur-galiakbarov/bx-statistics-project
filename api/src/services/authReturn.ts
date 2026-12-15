/**
 * Возврат после входа разрешён только на внутренние адреса приложения.
 * Список намеренно короткий: рекламные ссылки умеют возвращать на /placements,
 * приглашения — только на страницу своего токена.
 */
const ALLOWED_PATHS = new Set(['/placements']);
const INVITE_PATH = /^\/invite\/[A-Za-z0-9_-]{32,128}$/;

export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const path = value.trim();
  if (ALLOWED_PATHS.has(path)) return path;
  return INVITE_PATH.test(path) ? path : null;
}

export function invitationReturnPath(token: string) {
  return `/invite/${token}`;
}

/** Собирает полный адрес приложения из безопасного внутреннего пути. */
export function appReturnUrl(path: string, authSuccessRedirectUrl: string) {
  const safePath = safeReturnPath(path);
  if (!safePath) return null;
  const base = new URL(authSuccessRedirectUrl);
  return new URL(`/app${safePath}`, base).toString();
}
