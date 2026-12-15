/** Убирает токен приглашения из адреса, который уходит в счётчики и аналитику визитов. */
export function safeAnalyticsPath(pathname: string, search = '') {
  const safePathname = pathname.replace(/^\/invite\/[^/]+\/?$/, '/invite');
  let safeSearch = search;
  try {
    const params = new URLSearchParams(search);
    const next = params.get('next');
    if (next && (next.includes('/invite/') || next.includes('/api/content-plan-invitations/'))) {
      params.delete('next');
    }
    const value = params.toString();
    safeSearch = value ? `?${value}` : '';
  } catch {
    safeSearch = '';
  }
  return `${safePathname}${safeSearch}`;
}
