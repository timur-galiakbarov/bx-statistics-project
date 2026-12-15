import { AlertCircle, ArrowRight, Check, LoaderCircle, ShieldCheck, UserRound } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { apiGet, apiPost } from '../api/client';
import { invitationPath } from '../utils/contentPlanInvitation';
import '../components/contentPlanInvite.css';
import './contentPlanInvite.css';

type InvitationStatus = 'pending' | 'expired' | 'revoked' | 'used' | 'accepted' | 'unavailable' | 'self';
type InvitationPreview = {
  status: InvitationStatus;
  role: 'editor';
  inviter: { name: string; photo?: string } | null;
  expiresAt: string;
  viewer: { id: string; name: string; photo?: string } | null;
  canAccept: boolean;
  canOpenCabinet: boolean;
  accessActive: boolean;
  ownerAvailable: boolean;
  cabinetId?: string;
};
type AcceptedResult = { ownerId: string };
type AuthStart = { authorizeUrl: string };

type Props = {
  token: string;
  onOpenCabinet: (ownerId: string) => Promise<void>;
  onLogout: () => Promise<void>;
};

const stateCopy: Record<Exclude<InvitationStatus, 'pending' | 'accepted' | 'self'>, { title: string; text: string }> = {
  expired: {
    title: 'Срок действия истёк',
    text: 'Приглашение действует семь дней. Попросите владельца кабинета создать новое.'
  },
  revoked: {
    title: 'Приглашение отозвано',
    text: 'Владелец отозвал эту ссылку. Попросите его создать новое приглашение.'
  },
  used: {
    title: 'Приглашение уже использовано',
    text: 'Одна ссылка рассчитана на одного человека. Попросите владельца отправить новую.'
  },
  unavailable: {
    title: 'Кабинет владельца сейчас недоступен',
    text: 'Попробуйте открыть ссылку позже или попросите владельца создать новое приглашение.'
  }
};

function Avatar({ name, photo, size = 48 }: { name: string; photo?: string; size?: number }) {
  return photo
    ? <img className="invite-public-avatar" src={photo} alt="" width={size} height={size} />
    : <span className="invite-public-avatar invite-public-avatar-fallback" style={{ width: size, height: size }} aria-hidden="true">
      {name.slice(0, 1).toLocaleUpperCase() || 'S'}
    </span>;
}

export function ContentPlanInvitePage({ token, onOpenCabinet, onLogout }: Props) {
  const location = useLocation();
  const [preview, setPreview] = useState<InvitationPreview>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [openError, setOpenError] = useState('');
  const [busy, setBusy] = useState<'login' | 'switch' | 'join' | 'open' | null>(null);
  const [joinedOwnerId, setJoinedOwnerId] = useState<string>();
  const autoOpened = useRef(false);
  const invitePath = invitationPath(token);
  const authErrorMessage = new URLSearchParams(location.search).get('authError') === 'VK_TOKEN_EXCHANGE_FAILED'
    ? 'VK не принял код входа. Попробуйте войти ещё раз — приглашение сохранится.'
    : '';

  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Приглашение в Socstat';
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow';
    document.head.appendChild(robots);
    return () => {
      document.title = previousTitle;
      robots.remove();
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await apiGet<InvitationPreview>('/api/content-plan-invitations/' + encodeURIComponent(token));
      setPreview(data);
    } catch (error) {
      setPreview(undefined);
      setLoadError(error instanceof Error ? error.message : 'Не удалось проверить приглашение.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function startVkAuth() {
    const result = await apiPost<AuthStart>('/api/auth/vk/start', { next: invitePath });
    window.location.assign(result.authorizeUrl);
  }

  async function login() {
    setBusy('login');
    setActionError('');
    try {
      await startVkAuth();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Не удалось начать вход через ВК.');
      setBusy(null);
    }
  }

  async function switchAccount() {
    setBusy('switch');
    setActionError('');
    try {
      await onLogout();
      setPreview((current) => current ? { ...current, viewer: null, canAccept: false, canOpenCabinet: false } : current);
      await startVkAuth();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Не удалось сменить аккаунт.');
      setBusy(null);
    }
  }

  async function openCabinet(ownerId: string) {
    setBusy('open');
    setOpenError('');
    try {
      await onOpenCabinet(ownerId);
    } catch (error) {
      setOpenError(error instanceof Error ? error.message : 'Не удалось открыть контент-план.');
      setBusy(null);
    }
  }

  async function join() {
    if (!preview?.canAccept || busy) return;
    setBusy('join');
    setActionError('');
    let ownerId: string;
    try {
      const result = await apiPost<AcceptedResult>(
        '/api/content-plan-invitations/' + encodeURIComponent(token) + '/accept'
      );
      ownerId = result.ownerId;
      setJoinedOwnerId(ownerId);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Не удалось присоединиться. Попробуйте ещё раз.');
      setBusy(null);
      return;
    }
    await openCabinet(ownerId);
  }

  useEffect(() => {
    if (autoOpened.current || joinedOwnerId) return;
    if (!preview?.canOpenCabinet || !preview.cabinetId) return;
    autoOpened.current = true;
    void openCabinet(preview.cabinetId);
  }, [preview?.canOpenCabinet, preview?.cabinetId, joinedOwnerId]);

  const joined = Boolean(joinedOwnerId) || Boolean(preview?.status === 'accepted' && preview.accessActive && preview.ownerAvailable);

  return <main className="invite-public-page">
    <header className="invite-public-top">
      <a className="invite-public-brand" href="/">
        <strong>socstat.ru</strong>
        <span>Аналитика соцсетей</span>
      </a>
      <span className="invite-public-top-label">Совместный контент-план</span>
    </header>

    {loading ? <section className="invite-public-card invite-public-loading" aria-live="polite">
      <LoaderCircle className="spin" size={24} aria-hidden="true" />
      <h1>Проверяем приглашение…</h1>
      <p>Это займёт несколько секунд.</p>
    </section> : loadError ? <section className="invite-public-card invite-public-message-card">
      <AlertCircle size={26} aria-hidden="true" />
      <h1>Приглашение не открылось</h1>
      <p>{loadError}</p>
      <div className="invite-public-state-actions">
        <button type="button" className="primary-button" onClick={() => void load()} disabled={loading}>
          {loading ? 'Проверяем…' : 'Проверить снова'}
        </button>
        <a className="secondary-button" href="/">На главную</a>
      </div>
    </section> : preview && <section
      className={`invite-public-card ${preview.status === 'pending' ? 'invite-public-card-offer' : 'invite-public-card-state'}`}
      aria-labelledby="invite-public-title"
    >
      {preview.inviter && <div className="invite-public-head">
        <div className="invite-public-inviter">
          <Avatar name={preview.inviter.name} photo={preview.inviter.photo} />
          <div>
            <span>Приглашает</span>
            <strong>{preview.inviter.name}</strong>
          </div>
        </div>
        <div className="invite-public-role">
          <span>Роль</span>
          <strong>Редактор</strong>
        </div>
      </div>}

      {joined ? <div className="invite-public-body invite-public-state">
        <h1 id="invite-public-title">Вы уже присоединились</h1>
        <p>Открываем контент-план. Это можно сделать только после обновления данных аккаунта, поэтому сначала проверяем доступ.</p>
        {openError && <div className="invite-public-error" role="alert">
          <p>{openError}</p>
          {(joinedOwnerId || preview.cabinetId) && <button type="button" className="primary-button" disabled={busy === 'open'}
            onClick={() => void openCabinet(joinedOwnerId ?? preview.cabinetId!)}>
            {busy === 'open' ? 'Открываем…' : 'Открыть контент-план'}
          </button>}
        </div>}
        {!openError && <p className="invite-public-status" role="status">
          <LoaderCircle className="spin" size={17} aria-hidden="true" />
          {busy === 'open' ? 'Открываем контент-план…' : 'Готовим кабинет…'}
        </p>}
      </div> : preview.status === 'pending' ? <>
        <div className="invite-public-body">
          <h1 id="invite-public-title">Редактор контент-плана</h1>
          <p className="invite-public-lead">
            {preview.inviter?.name ?? 'Владелец кабинета'} открывает вам доступ ко всем постам своего контент-плана:
            создавать, редактировать, планировать и публиковать.
          </p>
          <p className="invite-public-note">
            Подключениями и оплатой управляет владелец. Тариф и лимиты генерации общие — отдельная подписка не нужна.
          </p>
        </div>

        <aside className="invite-public-rights" aria-label="Права редактора">
          <h2>Что вы сможете</h2>
          <ul>
            <li><Check size={17} aria-hidden="true" />Работать со всеми постами контент-плана</li>
            <li><Check size={17} aria-hidden="true" />Создавать, редактировать и удалять посты</li>
            <li><Check size={17} aria-hidden="true" />Планировать и публиковать</li>
            <li><Check size={17} aria-hidden="true" />Пользоваться общими лимитами генерации</li>
          </ul>
          <h2>Что остаётся владельцу</h2>
          <ul className="invite-public-owner-list">
            <li><ShieldCheck size={17} aria-hidden="true" />Подключения каналов и ботов</li>
            <li><ShieldCheck size={17} aria-hidden="true" />Оплата и тариф</li>
          </ul>
          <p>Личный кабинет редактора остаётся отдельным.</p>
        </aside>

        <div className="invite-public-actions">
          {(actionError || authErrorMessage) && <div className="invite-public-error" role="alert">
            <p>{actionError || authErrorMessage}</p>
          </div>}

          {preview.viewer ? <>
            <div className="invite-public-account">
              <Avatar name={preview.viewer.name} photo={preview.viewer.photo} size={42} />
              <div>
                <span>Вы вошли как</span>
                <strong>{preview.viewer.name}</strong>
              </div>
              <button type="button" className="invite-public-switch" disabled={busy !== null}
                onClick={() => void switchAccount()}>
                {busy === 'switch' ? 'Меняем аккаунт…' : 'Войти под другим аккаунтом'}
              </button>
            </div>
            <button type="button" className="primary-button invite-public-primary" disabled={busy !== null || !preview.canAccept}
              onClick={() => void join()}>
              {busy === 'join' ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <UserRound size={18} aria-hidden="true" />}
              {busy === 'join' ? 'Присоединяемся…' : 'Присоединиться'}
            </button>
            <p className="invite-public-hint">Участник появится в кабинете только после нажатия «Присоединиться».</p>
          </> : <>
            <div className="invite-public-login-card">
              <div>
                <strong>Нужно войти через ВКонтакте</strong>
                <p>Если у вас ещё нет аккаунта Socstat, он создастся автоматически. Отдельная регистрация, пароль и вход через Telegram не нужны.</p>
                <p>Вход через ВК нужен, даже если приглашение пришло в Telegram.</p>
              </div>
              <button type="button" className="invite-vk-button" disabled={busy !== null} onClick={() => void login()}>
                <span className="invite-vk-icon" aria-hidden="true"><img src="/vk-logo.png" alt="" /></span>
                {busy === 'login' ? 'Переходим во ВКонтакте…' : 'Войти через ВК и продолжить'}
                {busy !== 'login' && <ArrowRight size={18} aria-hidden="true" />}
              </button>
            </div>
          </>}
        </div>
      </> : <div className="invite-public-body invite-public-state">
        <h1 id="invite-public-title">
          {preview.status === 'self'
            ? 'Это ваше собственное приглашение'
            : preview.status === 'accepted'
              ? 'Приглашение уже принято'
              : stateCopy[preview.status].title}
        </h1>
        <p>
          {preview.status === 'self'
            ? 'Вы уже владелец этого кабинета, поэтому присоединяться к нему как редактор не нужно.'
            : preview.status === 'accepted'
              ? preview.ownerAvailable
                ? 'Доступ к кабинету сейчас не действует. Повторное открытие ссылки не восстанавливает отозванный доступ.'
                : 'Кабинет владельца сейчас недоступен. Попробуйте открыть ссылку позже.'
              : stateCopy[preview.status].text}
        </p>
        {preview.status === 'self' && <Link className="primary-button" to="/content-plan">Открыть контент-план</Link>}
      </div>}

      {preview.status === 'pending' && <p className="invite-public-footnote">
        Приглашение действует до {new Date(preview.expiresAt).toLocaleString('ru-RU', {
          day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
        })}. Ссылка персональная: её можно использовать один раз.
      </p>}
    </section>}

    <footer className="invite-public-footer">
      <span>Socstat</span>
      <span>Планирование, публикации и аналитика соцсетей</span>
    </footer>
  </main>;
}
