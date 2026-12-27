import {
  BarChart3,
  CalendarClock,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  GitCompare,
  Home,
  MapPin,
  LogOut,
  Menu,
  Newspaper,
  Sparkles,
  Shield,
  ShieldCheck,
  Users
} from 'lucide-react';
import { IconButton } from '@alfalab/core-components-icon-button';
import { NavLink, Navigate, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiGet, apiPost, vkReconnectEvent } from './api/client';
import type { SavedGroup, User } from './api/types';
import { isAccessActive } from './components/AccessLock';
import { CompareShowcase, PostsShowcase } from './components/FeatureShowcase';
import { PushPrompt } from './components/PushPrompt';
import { isVkReportPromptDismissed, VkReportPrompt, wasVkReportPromptShownThisVisit } from './components/VkReports';
import { DashboardPage } from './pages/DashboardPage';
import { AccountPage } from './pages/AccountPage';
import { PaymentPage } from './pages/PaymentPage';
import { loadAccountData, mergeCounts, refreshCounts } from './utils/accountLoading';
import { getLegacyPaymentPath } from './utils/accountNavigation';
import { AdCheckPage } from './pages/AdCheckPage';
import { AdminPage } from './pages/AdminPage';
import { PlacementsPage } from './pages/PlacementsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { ComparePage } from './pages/ComparePage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PostsPage } from './pages/PostsPage';
import { ContentPage } from './pages/ContentPage';
import { ContentPlanPage } from './pages/ContentPlanPage';
import { ContentPlanInvitePage } from './pages/ContentPlanInvitePage';
import { VkImplicitCallbackPage } from './pages/VkImplicitCallbackPage';
import { getAfterLoginPath, takeAfterLogin } from './utils/afterLogin';
import { formatAccessEnd } from './utils/date';
import { safeAnalyticsPath } from './utils/analyticsPath';
import { startVisitHeartbeat, trackPageView } from './utils/visit';

type NavItem = { to: string; label: string; icon: typeof Home; description?: string; adminOnly?: boolean; feature?: 'placements' | 'contentPlan' };

// Подпись под пунктом объясняет, зачем он нужен. feature — пункт показывается, только когда переключатель фичи
// включён этому пользователю.
const navItems: NavItem[] = [
  { to: '/dashboard', label: 'Дашборд', icon: Home, description: 'Ваши источники за период' },
  { to: '/analytics', label: 'Аналитика', icon: BarChart3, description: 'Отчёты по сообществам и каналам' },
  { to: '/content-plan', label: 'Контент-план', icon: CalendarClock, description: 'Календарь публикаций и автопостинг', feature: 'contentPlan' },
  { to: '/placements', label: 'Площадки для рекламы', icon: MapPin, description: 'AI подберёт площадки ВК', feature: 'placements' },
  { to: '/compare', label: 'Сравнение', icon: GitCompare, description: 'Метрики до 10 сообществ рядом' },
  { to: '/posts', label: 'Идеи для постов', icon: Newspaper, description: 'Лучшие посты в вашей нише' },
  { to: '/content', label: 'Контент', icon: Sparkles, description: 'Проекты, идеи и черновики с ИИ', adminOnly: true },
  { to: '/ad-check', label: 'Проверка канала', icon: ClipboardCheck, adminOnly: true },
  { to: '/payment', label: 'Оплата', icon: CreditCard }
];

const adminNavItem: NavItem = { to: '/admin', label: 'Админка', icon: Shield, adminOnly: true };
// Отчёт тянет recharts для печатных графиков: грузим его отдельным чанком, а не вместе с приложением.
const AnalyticsReportPage = lazy(() => import('./pages/AnalyticsReportPage').then((module) => ({ default: module.AnalyticsReportPage })));

function TelegramAnalyticsRedirect() {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  searchParams.set('platform', 'telegram');
  return <Navigate replace to={`/analytics?${searchParams.toString()}`} />;
}

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const inviteMatch = useMatch('/invite/:token');
  const inviteToken = inviteMatch?.params.token
    ?? (location.pathname.replace(/\/+$/, '') === '/invite' ? 'invalid' : undefined);
  const isInvitePage = Boolean(inviteToken);
  const [user, setUser] = useState<User | null>(null);
  const isSendingGoalsRef = useRef(false);
  const [groups, setGroups] = useState<SavedGroup[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [accountError, setAccountError] = useState(false);
  const sessionVersion = useRef(0);
  const countsVersion = useRef(0);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [vkReconnect, setVkReconnect] = useState(false);
  useEffect(() => {
    const prompt = () => setVkReconnect(true);
    window.addEventListener(vkReconnectEvent, prompt);
    return () => window.removeEventListener(vkReconnectEvent, prompt);
  }, []);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [contentPlanHeader, setContentPlanHeader] = useState<HTMLDivElement | null>(null);
  const [expiredAccessEnd, setExpiredAccessEnd] = useState<string>();
  const menuRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const accountQueue = useRef<Promise<unknown>>(Promise.resolve());
  const analyticsUrl = useMemo(() => safeAnalyticsPath(location.pathname, location.search), [location.pathname, location.search]);
  const topMailLastUrlRef = useRef(analyticsUrl);

  const clearAccount = useCallback(() => {
    sessionVersion.current++;
    setUser(null);
    setGroups([]);
    setAccountError(false);
    setIsUnauthorized(true);
  }, []);

  // Запросы обновления аккаунта идут по очереди: старый ответ не перетрёт свежий
  // и не вернёт приглашённого на дашборд из-за устаревшего contentPlanEnabled.
  const refreshAccount = useCallback(() => {
    const session = sessionVersion.current;
    const batch = ++countsVersion.current;
    const current = () => session === sessionVersion.current;
    const task = accountQueue.current.catch(() => undefined).then(async () => {
      if (!current()) return null;
      const result = await loadAccountData(apiGet);
      if (!current()) return null;
      setIsLoading(false);
      if (result.status === 'unauthorized') {
        clearAccount();
        return null;
      }
      setIsUnauthorized(false);
      setAccountError(result.status === 'error');
      if (result.status !== 'ready') return null;

      setUser(result.user);
      setGroups(result.groups);
      void refreshCounts(result.groups, apiGet, () => current() && batch === countsVersion.current, counts => {
        setGroups(previous => mergeCounts(previous, counts));
      }, clearAccount);
      return result.user;
    });
    accountQueue.current = task;
    return task;
  }, [clearAccount]);

  const loadAccount = useCallback(async () => {
    await refreshAccount();
  }, [refreshAccount]);

  useEffect(() => {
    void refreshAccount();
    return () => { sessionVersion.current++; };
  }, [refreshAccount]);

  useEffect(() => {
    const exact = user?.activeToExact;
    if (!exact) return;
    const remaining = new Date(exact).getTime() - Date.now();
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => {
      setExpiredAccessEnd(exact);
      void loadAccount();
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [loadAccount, user?.activeToExact]);

  useEffect(() => {
    if (isInvitePage) return;
    if (import.meta.env.PROD) {
      window.ym?.(38791285, 'hit', analyticsUrl);
    }

    if (topMailLastUrlRef.current !== analyticsUrl) {
      topMailLastUrlRef.current = analyticsUrl;
      window._tmr?.push({ id: '3798785', type: 'pageView', url: analyticsUrl });
    }
  }, [analyticsUrl, isInvitePage]);

  useEffect(() => {
    if (user && !isInvitePage) {
      trackPageView(location.pathname);
    }
  }, [location.pathname, user?.id, isInvitePage]);

  useEffect(() => (user ? startVisitHeartbeat() : undefined), [user?.id]);

  // Если вход начинали с лендинга или dev-входа, сервер может вернуть на /dashboard — ведём туда, куда звали.
  useEffect(() => {
    if (!user) {
      return;
    }

    const next = takeAfterLogin();
    // На странице приглашения возврат уже обработан сервером. Старый адрес
    // из localStorage только забираем, чтобы он не увёл с приглашения.
    if (isInvitePage) return;
    if (next && (next !== '/placements' || user.placementsEnabled)) {
      navigate(next, { replace: true });
    }
  }, [user?.id, isInvitePage]);

  useEffect(() => {
    if (!user) {
      return;
    }

    // Регистрация и оплата фиксируются на сервере, а в счётчики VK Ads и Метрики уходят отсюда.
    if (isSendingGoalsRef.current) {
      return;
    }

    isSendingGoalsRef.current = true;
    apiGet<Array<{ id: string; goal: string; value?: number }>>('/api/account/goals')
      .then((goals) => {
        if (!goals.length) {
          return;
        }

        goals.forEach(({ goal, value }) => {
          window._tmr?.push({ type: 'reachGoal', id: '3798785', goal, ...(value ? { value } : {}) });
          window.ym?.(38791285, 'reachGoal', goal, value ? { order_price: value, currency: 'RUB' } : undefined);
        });

        return apiPost('/api/account/goals/ack', { ids: goals.map(({ id }) => id) });
      })
      .catch(() => undefined)
      .finally(() => {
        isSendingGoalsRef.current = false;
      });
  }, [user]);

  useEffect(() => {
    if (!user || isInvitePage) {
      return;
    }

    const events = new EventSource('/api/account/events');
    const refreshAccount = () => void loadAccount();
    events.addEventListener('account-updated', refreshAccount);

    return () => {
      events.removeEventListener('account-updated', refreshAccount);
      events.close();
    };
  }, [loadAccount, user?.id, isInvitePage]);

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!isMobileMenuOpen) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    const focusableSelector = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMobileMenuOpen(false);
        return;
      }

      if (event.key !== 'Tab' || !menuRef.current) return;
      const focusable = Array.from(menuRef.current.querySelectorAll<HTMLElement>(focusableSelector));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeyDown);
    window.setTimeout(() => menuRef.current?.querySelector<HTMLElement>(focusableSelector)?.focus(), 0);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      menuButtonRef.current?.focus();
    };
  }, [isMobileMenuOpen]);

  const logout = async () => {
    await apiPost('/api/auth/logout');
    clearAccount();
  };

  const openInvitedCabinet = useCallback(async (ownerId: string) => {
    // Сначала получаем свежий профиль: иначе старый contentPlanEnabled успеет
    // перенаправить приглашённого на дашборд до открытия нужного кабинета.
    const fresh = await refreshAccount();
    if (!fresh) throw new Error('Не удалось обновить данные аккаунта. Попробуйте ещё раз.');
    if (!fresh.contentPlanEnabled) throw new Error('Контент-план сейчас недоступен. Попробуйте открыть его позже.');
    navigate(`/content-plan?cabinet=${encodeURIComponent(ownerId)}`, { replace: true });
  }, [navigate, refreshAccount]);

  const closeMobileMenu = () => setIsMobileMenuOpen(false);

  const legacyPaymentPath = getLegacyPaymentPath(location.search, location.hash);
  const isContentPlanPage = location.pathname.replace(/\/+$/, '') === '/content-plan' && Boolean(user?.contentPlanEnabled);
  const title = useMemo(() => {
    if (location.pathname === '/account') return 'Профиль';
    return [...navItems, adminNavItem].find((item) => location.pathname.startsWith(item.to))?.label ?? 'Socstat';
  }, [location.pathname]);
  const featureEnabled: Record<NonNullable<NavItem['feature']>, boolean> = {
    placements: Boolean(user?.placementsEnabled),
    contentPlan: Boolean(user?.contentPlanEnabled)
  };
  const visibleNavItems = [...navItems, adminNavItem].filter((item) => (!item.adminOnly || user?.isAdmin) && (!item.feature || featureEnabled[item.feature]));
  // «Только для админов» показываем и у фич, которые сейчас включены в режиме admins.
  const showAdminBadge = (item: NavItem) => Boolean(item.adminOnly || (item.feature === 'contentPlan' && user?.isAdmin && user.contentPlanMode === 'admins'));
  const hasPaidAccess = (user?.isAdmin && !user.enforceAccessRestrictions)
    || ((!user?.activeToExact || user.activeToExact !== expiredAccessEnd)
      && isAccessActive(user?.activeTo, user?.activeToExact));
  const isTrialActive = Boolean(user?.trialEndsAt && new Date(user.trialEndsAt).getTime() >= Date.now());
  // Одна плашка за раз и одна просьба за визит: пока не подключён отчёт во VK, предлагаем его,
  // а запрос push после показанной в этом визите плашки отчёта ждёт следующего визита.
  const showVkReportPrompt = Boolean(user?.vkReports?.enabled && !user.vkReports.vkConnected && groups.length > 0 && !isVkReportPromptDismissed());

  if (inviteToken) {
    return <ContentPlanInvitePage key={inviteToken} token={inviteToken} onOpenCabinet={openInvitedCabinet} onLogout={logout} />;
  }

  if (location.pathname === '/auth/vk/implicit-callback') {
    return <VkImplicitCallbackPage />;
  }

  if (isLoading) {
    return <div className="boot">Загрузка socstat...</div>;
  }

  if (isUnauthorized) {
    return <LoginPage onDevLogin={loadAccount} />;
  }

  const retryAccount = accountError && (
    <div className="form-message" role="alert">
      Не удалось загрузить данные аккаунта.{' '}
      <button type="button" className="secondary-button" onClick={loadAccount}>Повторить</button>
    </div>
  );
  if (!user) return <div className="boot">{retryAccount}</div>;

  if (location.pathname === '/login') {
    return <Navigate to={getAfterLoginPath(new URLSearchParams(location.search).get('next')) ?? '/dashboard'} replace />;
  }

  return (
    <div className="app-shell">
      {isMobileMenuOpen && <button aria-label="Закрыть меню" className="mobile-menu-backdrop" type="button" onClick={closeMobileMenu} />}
      <aside aria-label="Основная навигация" className={`sidebar ${isMobileMenuOpen ? 'mobile-open' : ''}`} id="main-navigation" ref={menuRef}>
        <div className="brand">
          <strong>socstat.ru</strong>
          <span>Аналитика соцсетей</span>
        </div>
        <nav className="nav">
          {visibleNavItems.map((item) => (
            <NavLink key={item.to} to={item.to} onClick={closeMobileMenu}>
              <item.icon size={18} />
              <span className="nav-text">
                <span className="nav-label">{item.label}{item.feature === 'contentPlan' && <span className="beta-badge">Beta</span>}</span>
                {item.description && <small>{item.description}</small>}
              </span>
              {showAdminBadge(item) && <span className="nav-admin-badge" title="Только для администратора" aria-label="Только для администратора"><ShieldCheck size={15} aria-hidden="true" /></span>}
            </NavLink>
          ))}
        </nav>
        {user && <div className="mobile-menu-account">
          <NavLink className="profile-pill" to="/account" onClick={closeMobileMenu}>
            <Users size={18} />
            <span>{user.userFullName}</span>
            <small className={`profile-access-status ${hasPaidAccess ? 'active' : 'inactive'}`}>
              {hasPaidAccess ? `Активен до ${formatAccessEnd(user.activeTo, user.activeToExact)}` : 'Доступ не активен'}
            </small>
          </NavLink>
          <button className="mobile-menu-logout" type="button" onClick={() => { closeMobileMenu(); void logout(); }}>
            <LogOut size={18} /> Выйти
          </button>
        </div>}
      </aside>

      <main className="main">
        <header className={isContentPlanPage ? 'topbar has-cabinet-switcher' : 'topbar'}>
          <div className="topbar-title">
            <button
              aria-controls="main-navigation"
              aria-expanded={isMobileMenuOpen}
              aria-label={isMobileMenuOpen ? 'Закрыть меню' : 'Открыть меню'}
              className="mobile-menu-button"
              ref={menuButtonRef}
              type="button"
              onClick={() => setIsMobileMenuOpen((open) => !open)}
            >
              <Menu size={24} />
            </button>
            <h1>{title}</h1>
          </div>
          {isContentPlanPage && <div className="topbar-cabinet-slot" ref={setContentPlanHeader} />}
          {user && (
            <div className="topbar-actions">
              <NavLink className="profile-pill" to="/account">
                <Users size={17} />
                <span>{user.userFullName}</span>
                <small className={`profile-access-status ${hasPaidAccess ? 'active' : 'inactive'}`}>
                  {hasPaidAccess ? `Активен до ${formatAccessEnd(user.activeTo, user.activeToExact)}` : 'Не активен'}
                </small>
                <ChevronRight size={16} />
              </NavLink>
              <IconButton
                aria-label="Выйти"
                icon={LogOut}
                onClick={logout}
                size={40}
                view="transparent"
              />
            </div>
          )}
        </header>

        {retryAccount}
        {user && vkReconnect && (
          <div className="form-message" role="alert">
            Доступ к ВКонтакте нужно обновить.{' '}
            <a href={`${import.meta.env.VITE_API_BASE ?? ''}/api/auth/vk/start`}>Переподключить ВК</a>{' '}
            <button type="button" className="secondary-button" onClick={() => setVkReconnect(false)}>Закрыть</button>
          </div>
        )}
        {showVkReportPrompt && user?.vkReports && <VkReportPrompt settings={user.vkReports} onChanged={loadAccount} />}
        {!showVkReportPrompt && !wasVkReportPromptShownThisVisit() && hasPaidAccess && groups.length > 0 && <PushPrompt activeTo={user?.activeTo} isTrial={isTrialActive} />}

        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route
            path="/dashboard"
            element={
              <DashboardPage
                groups={groups}
                hasPaidAccess={Boolean(hasPaidAccess)}
                isTrialActive={isTrialActive}
                freeGroupsDisabled={Boolean(user?.freeGroupsDisabled)}
                vkReports={user?.vkReports}
                onGroupsChanged={loadAccount}
              />
            }
          />
          <Route path="/account" element={legacyPaymentPath
            ? <Navigate replace to={legacyPaymentPath} />
            : <AccountPage user={user} groups={groups} hasPaidAccess={hasPaidAccess} onAccountChanged={loadAccount} onLogout={logout} />} />
          <Route path="/payment" element={<PaymentPage user={user} hasPaidAccess={hasPaidAccess} onAccountChanged={loadAccount} />} />
          <Route
            path="/analytics"
            element={<AnalyticsPage key={user?.activeToExact && hasPaidAccess ? 'day-access' : 'analytics'} isAdmin={Boolean(user?.isAdmin)} groups={groups} hasPaidAccess={Boolean(hasPaidAccess)} isTrialActive={isTrialActive} activeTo={user?.activeTo} reportPass={user?.reportPass ?? null} onAccountChange={loadAccount} />}
          />
          <Route path="/analytics/report" element={<Suspense fallback={<div className="page-grid"><div className="panel span-2">Загружаем отчёт…</div></div>}><AnalyticsReportPage /></Suspense>} />
          <Route path="/ad-check" element={user?.isAdmin ? <AdCheckPage /> : <Navigate to="/dashboard" replace />} />
          <Route path="/placements" element={user?.placementsEnabled ? <PlacementsPage groups={groups} /> : <Navigate to="/dashboard" replace />} />
          <Route path="/content-plan" element={user?.contentPlanEnabled ? <ContentPlanPage key={user.id || user.vkId} userId={user.id || user.vkId || ''} adminOnly={user.contentPlanMode === 'admins'} isAdmin={user.isAdmin} headerSlot={contentPlanHeader} /> : <Navigate to="/dashboard" replace />} />
          <Route path="/compare" element={hasPaidAccess ? <ComparePage groups={groups} user={user} /> : <CompareShowcase />} />
          <Route path="/posts" element={hasPaidAccess ? <PostsPage groups={groups} /> : <PostsShowcase />} />
          <Route path="/content" element={user?.isAdmin ? <ContentPage /> : <Navigate to="/dashboard" replace />} />
          <Route path="/telegram" element={<TelegramAnalyticsRedirect />} />
          <Route
            path="/admin"
            element={
              user?.isAdmin ? <AdminPage user={user} onAccountChanged={loadAccount} /> : <Navigate to="/dashboard" replace />
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        <footer className="app-footer">
          Нашли ошибку?{' '}
          <a href="https://vk.com/socstat_ru" target="_blank" rel="noreferrer">
            Сообщите нам
          </a>
          .
        </footer>
      </main>
    </div>
  );
}
