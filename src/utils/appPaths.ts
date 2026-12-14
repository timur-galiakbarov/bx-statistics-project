/** Базовый путь приложения: роутер и статические ссылки должны совпадать. */
export const APP_BASENAME = '/app';

/** Ссылка для обычного перехода по документу (новая вкладка, письмо, ярлык). */
export function appHref(path: string) {
  return `${APP_BASENAME}${path.startsWith('/') ? path : `/${path}`}`;
}
