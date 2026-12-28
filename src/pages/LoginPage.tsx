import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { checkLoginSession } from '../utils/accountLoading';
import { apiGet, apiPost } from '../api/client';
import { getAfterLoginPath, rememberAfterLogin } from '../utils/afterLogin';

type Props = {
  onDevLogin: () => Promise<void>;
};

function VkIcon() {
  return (
    <span aria-hidden="true" className="vk-icon">
      <img alt="" src="/vk-logo.png" />
    </span>
  );
}

export function LoginPage({ onDevLogin }: Props) {
  const [searchParams] = useSearchParams();
  const authError = searchParams.get('authError');
  const details = searchParams.get('details');
  const next = searchParams.get('next');
  const safeNext = getAfterLoginPath(next);
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Лендинг ведёт на /app/login?next=…; запоминаем адрес на случай, если вход вернёт на /dashboard.
  useEffect(() => {
    rememberAfterLogin(next);
  }, [next]);

  useEffect(() => {
    if (busy) return;
    let current = true;
    const resume = async () => {
      if (document.visibilityState !== 'visible') return;
      const session = await checkLoginSession(apiGet);
      if (current && session === 'active') await onDevLogin();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    return () => {
      current = false;
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
    };
  }, [busy, onDevLogin]);

  async function startVk(path = '/api/auth/vk/start') {
    setBusy(true);
    setLoginError('');
    try {
      if (path === '/api/auth/vk/start') {
        const session = await checkLoginSession(apiGet);
        if (session === 'active') {
          await onDevLogin();
          setBusy(false);
          return;
        }
        if (session === 'error') throw new Error('Не удалось проверить вход. Попробуйте ещё раз.');
      }
      const result = await apiPost<{ authorizeUrl: string }>(path, { next: safeNext ?? undefined });
      window.location.assign(result.authorizeUrl);
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : 'Не удалось начать вход через ВК.');
      setBusy(false);
    }
  }
  const authErrorMessage =
    authError === 'VK_TOKEN_EXCHANGE_FAILED'
      ? 'VK не принял код авторизации. Обычно это значит, что ссылка была открыта повторно, код устарел или вход был начат в другой вкладке.'
      : null;

  return (
    <main className="login-page">
      <section className="login-panel">
        <div className="login-logo" aria-hidden="true">
          <VkIcon />
        </div>
        <div className="login-brand">
          <span className="login-product-name">socstat.ru</span>
          <h1>Вход в систему</h1>
          <p>Отслеживайте статистику, публикации и динамику аудитории сообществ.</p>
        </div>
        {authErrorMessage && (
          <div className="login-error">
            <strong>{authErrorMessage}</strong>
            {details && <span>{details}</span>}
          </div>
        )}
        {loginError && <div className="login-error"><strong>{loginError}</strong></div>}
        <div className="login-actions">
          <button className="vk-login-button" type="button" disabled={busy} onClick={() => void startVk()}>
            <VkIcon />
            {busy ? 'Переходим во ВКонтакте…' : 'Войти через VK'}
          </button>
          <a className="login-promo-link" href="/">
            ← Подробнее о сервисе
          </a>
        </div>
        {import.meta.env.DEV && (
          <div className="login-dev-tools">
            <div className="login-dev-actions">
              <button className="secondary-button" type="button" disabled={busy}
                onClick={() => void startVk('/api/auth/vk/implicit-start')}>
                VK legacy token
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => {
                  apiPost('/api/auth/dev').then(onDevLogin);
                }}
              >
                Dev-вход
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
