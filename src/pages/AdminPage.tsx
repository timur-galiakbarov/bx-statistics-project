import { Bug, CheckCircle2, ChevronDown, CreditCard, Info, Link, MoreHorizontal, RefreshCw, Search, Trash2, UserPlus, Users, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api/client';
import type {
  AdminPaymentActionResult,
  AdminActiveUsers,
  AdminPaymentHistoryItem,
  AdminPaymentsMonthlySummary,
  AdminUserAccessResult,
  AdminUserPaymentItem,
  RecentAdminUser,
  SnapshotBase,
  SnapshotDayCoverage,
  SnapshotPlatformCoverage,
  SnapshotSourceOrigin,
  User,
  VkAppInfo,
  VkManualStatsResult,
  VkOAuthDebug,
  VkPermissions,
  VkTokenStatus
} from '../api/types';
import { AdminActivityFeed } from '../components/AdminActivityFeed';
import { AdminActivityStats } from '../components/AdminActivityStats';
import { AdminFeatureFlags } from '../components/AdminFeatureFlags';
import { AdminServerMetrics } from '../components/AdminServerMetrics';
import { AdminUserActivityModal } from '../components/AdminUserActivityModal';

type Props = {
  user: User;
  onAccountChanged: () => Promise<void>;
};

type AdminSection = 'analytics' | 'users' | 'payments' | 'system';
type SystemSection = 'data' | 'server' | 'vk' | 'settings';
type ActiveUsersFilter = 'all' | 'paid' | 'withoutPayment';

const paymentStatusOptions = [
  { key: 'all', label: 'Все' },
  { key: 'paid', label: 'Только успешные' },
  { key: 'pending', label: 'Ожидает' },
  { key: 'failed', label: 'Ошибки' }
] as const;

type PaymentStatusFilter = (typeof paymentStatusOptions)[number]['key'];

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'UTC'
});

const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
  // Без timeZone: моменты времени показываются в часовом поясе браузера администратора.
});

function VkManagementCell({ user }: { user: RecentAdminUser }) {
  const management = user.vkManagement;
  const label = management?.managesCommunity === true ? 'Да' : management?.managesCommunity === false ? 'Нет' : 'Не проверен';
  return (
    <span className="admin-user-dates" data-label="Управляет ВК" title="Администратор, редактор или модератор хотя бы одного сообщества ВК">
      <span>{label}</span>
      {management?.checkedAt && <small>Проверка: {formatAdminDateTime(management.checkedAt)}</small>}
    </span>
  );
}

const snapshotPlatforms = [
  { key: 'vk', label: 'ВКонтакте' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'telegram', label: 'Telegram' }
] as const;

const snapshotStopReasons: Record<string, string> = {
  VK_TOKEN_REQUIRED: 'нет VK-токена',
  VK_KEYS_EXHAUSTED: 'лимит всех VK-ключей',
  YOUTUBE_API_KEY_REQUIRED: 'нет ключа YouTube API',
  TELEGRAM_RATE_LIMITED: 'лимит Telegram',
  TELEGRAM_NOT_CONFIGURED: 'Telegram не настроен',
  TELEGRAM_SESSION_INVALID: 'сессия Telegram недействительна',
  TELEGRAM_TIMEOUT: 'Telegram не ответил, продолжит в следующий тик',
  TELEGRAM_DAILY_LIMIT: 'суточный лимит Telegram',
  TELEGRAM_PAUSED: 'Telegram на паузе до завтра после лимита',
  TELEGRAM_REDIS_UNAVAILABLE: 'Redis недоступен'
};

const snapshotOriginLabels: Record<SnapshotSourceOrigin, string> = {
  dashboard: 'дашборды',
  competitors: 'конкуренты',
  collections: 'подборки',
  viewed: 'аналитика',
  compare: 'сравнение',
  posts: 'публикации',
  adcheck: 'проверка перед рекламой',
  placement: 'подбор площадок',
  seed: 'вручную',
  'telegram-peer': 'Telegram до 11.10'
};

const snapshotDayFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
const snapshotTimeFormatter = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });

function getSnapshotCoverageStatus(coverage: SnapshotPlatformCoverage | null): 'paid' | 'pending' | 'failed' | null {
  if (!coverage) return 'failed';
  if (coverage.sources === null || coverage.sources === 0) return null;
  if (coverage.stoppedReason || coverage.collected === 0) return 'failed';
  return coverage.collected < coverage.sources || coverage.postsPending > 0 ? 'pending' : 'paid';
}

function formatAdminDate(value: string) {
  return dateFormatter.format(new Date(value));
}

function formatAdminDateTime(value: string) {
  return dateTimeFormatter.format(new Date(value));
}

export function AdminPage({ user, onAccountChanged }: Props) {
  const [adminSection, setAdminSection] = useState<AdminSection>('analytics');
  const [systemSection, setSystemSection] = useState<SystemSection>('data');
  const [permissions, setPermissions] = useState<VkPermissions | null>(null);
  const [tokenStatus, setTokenStatus] = useState<VkTokenStatus | null>(null);
  const [appInfo, setAppInfo] = useState<VkAppInfo | null>(null);
  const [oauthDebug, setOauthDebug] = useState<VkOAuthDebug | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [manualGroupId, setManualGroupId] = useState('');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatusFilter>('paid');
  const [paymentQuery, setPaymentQuery] = useState('');
  const [payments, setPayments] = useState<AdminPaymentHistoryItem[]>([]);
  const [paymentsMonthlySummary, setPaymentsMonthlySummary] = useState<AdminPaymentsMonthlySummary | null>(null);
  const [snapshotCoverage, setSnapshotCoverage] = useState<SnapshotDayCoverage[]>([]);
  const [snapshotCoverageError, setSnapshotCoverageError] = useState<string | null>(null);
  const [isSnapshotCoverageLoading, setIsSnapshotCoverageLoading] = useState(false);
  const [snapshotBase, setSnapshotBase] = useState<SnapshotBase | null>(null);
  const [activeUsers, setActiveUsers] = useState<AdminActiveUsers | null>(null);
  const [activeUsersFilter, setActiveUsersFilter] = useState<ActiveUsersFilter>('all');
  const [isActiveUsersListOpen, setIsActiveUsersListOpen] = useState(false);
  const [isRecentUsersOpen, setIsRecentUsersOpen] = useState(false);
  const [recentUsers, setRecentUsers] = useState<RecentAdminUser[]>([]);
  const [manualPermissions, setManualPermissions] = useState<VkPermissions | null>(null);
  const [manualStats, setManualStats] = useState<VkManualStatsResult | null>(null);
  const [permissionsError, setPermissionsError] = useState<string | null>(null);
  const [tokenStatusError, setTokenStatusError] = useState<string | null>(null);
  const [appInfoError, setAppInfoError] = useState<string | null>(null);
  const [oauthDebugError, setOauthDebugError] = useState<string | null>(null);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [paymentsMonthlySummaryError, setPaymentsMonthlySummaryError] = useState<string | null>(null);
  const [activeUsersError, setActiveUsersError] = useState<string | null>(null);
  const [recentUsersError, setRecentUsersError] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [paymentActionId, setPaymentActionId] = useState<string | null>(null);
  const [accessActionUserId, setAccessActionUserId] = useState<string | null>(null);
  const [groupsResetUserId, setGroupsResetUserId] = useState<string | null>(null);
  const [accessDates, setAccessDates] = useState<Record<string, string>>({});
  const [accessModalUser, setAccessModalUser] = useState<RecentAdminUser | null>(null);
  const [paymentsModalUser, setPaymentsModalUser] = useState<RecentAdminUser | null>(null);
  const [activityModalUser, setActivityModalUser] = useState<{ id: string; name: string } | null>(null);
  const [userPayments, setUserPayments] = useState<AdminUserPaymentItem[]>([]);
  const [userPaymentsError, setUserPaymentsError] = useState<string | null>(null);
  const [isUserPaymentsLoading, setIsUserPaymentsLoading] = useState(false);
  const [openActionMenuUserId, setOpenActionMenuUserId] = useState<string | null>(null);
  const [isCreateUserModalOpen, setIsCreateUserModalOpen] = useState(false);
  const [isCreatingUser, setIsCreatingUser] = useState(false);
  const [createUserError, setCreateUserError] = useState<string | null>(null);
  const [newUser, setNewUser] = useState(() => ({
    vkId: '',
    firstName: '',
    lastName: '',
    activeTo: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  }));
  const [isPermissionsLoading, setIsPermissionsLoading] = useState(false);
  const [isTokenStatusLoading, setIsTokenStatusLoading] = useState(false);
  const [isAppInfoLoading, setIsAppInfoLoading] = useState(false);
  const [isOauthDebugLoading, setIsOauthDebugLoading] = useState(false);
  const [isPaymentsLoading, setIsPaymentsLoading] = useState(false);
  const [isPaymentsMonthlySummaryLoading, setIsPaymentsMonthlySummaryLoading] = useState(false);
  const [isActiveUsersLoading, setIsActiveUsersLoading] = useState(false);
  const [isRecentUsersLoading, setIsRecentUsersLoading] = useState(false);
  const [isManualPermissionsLoading, setIsManualPermissionsLoading] = useState(false);
  const [isManualStatsLoading, setIsManualStatsLoading] = useState(false);
  const [isAccessRestrictionsUpdating, setIsAccessRestrictionsUpdating] = useState(false);
  const [accessRestrictionsError, setAccessRestrictionsError] = useState<string | null>(null);

  const app = appInfo?.items?.[0];
  const displayedPaymentsAmount = payments.reduce((total, payment) => total + payment.amount, 0);
  const displayedPaidPayments = payments.filter((payment) => payment.status === 'paid').length;
  const monthFormatter = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const currentMonthName = monthFormatter.format(new Date());
  const previousMonthName = monthFormatter.format(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)));
  const displayedActiveUsers = activeUsers?.users.filter((activeUser) => {
    if (activeUsersFilter === 'paid') return activeUser.hasPaidPayment;
    if (activeUsersFilter === 'withoutPayment') return !activeUser.hasPaidPayment;
    return true;
  }) ?? [];

  const getPaymentStatusLabel = (status: string) => {
    if (status === 'paid') {
      return 'Оплачен';
    }

    if (status === 'failed') {
      return 'Ошибка';
    }

    if (status === 'pending') {
      return 'Ожидает';
    }

    return status;
  };

  const updatePaymentRow = (nextPayment: AdminPaymentHistoryItem | null) => {
    if (!nextPayment) {
      return;
    }

    setPayments((items) => items.map((item) => (item.id === nextPayment.id ? nextPayment : item)));
  };

  const updateUserRows = (user: AdminUserAccessResult['user']) => {
    setPayments((items) =>
      items.map((item) =>
        item.user?.id === user.id
          ? {
            ...item,
            user
          }
          : item
      )
    );
    setAccessDates((items) => ({ ...items, [user.id]: user.activeTo }));
    setRecentUsers((items) =>
      items.map((item) => (item.id === user.id ? { ...item, activeTo: user.activeTo } : item))
    );
    setAccessModalUser((item) => (item?.id === user.id ? { ...item, activeTo: user.activeTo } : item));
  };

  const loadPermissions = async () => {
    setIsPermissionsLoading(true);
    setPermissionsError(null);

    try {
      const data = await apiGet<VkPermissions>('/api/vk/permissions');
      setPermissions(data);
    } catch (nextError) {
      setPermissions(null);
      setPermissionsError(nextError instanceof Error ? nextError.message : 'Не удалось получить permissions');
    } finally {
      setIsPermissionsLoading(false);
    }
  };

  const loadTokenStatus = async () => {
    setIsTokenStatusLoading(true);
    setTokenStatusError(null);

    try {
      const data = await apiGet<VkTokenStatus>('/api/vk/token-status');
      setTokenStatus(data);
    } catch (nextError) {
      setTokenStatus(null);
      setTokenStatusError(nextError instanceof Error ? nextError.message : 'Не удалось получить статус VK token');
    } finally {
      setIsTokenStatusLoading(false);
    }
  };

  const loadAppInfo = async () => {
    setIsAppInfoLoading(true);
    setAppInfoError(null);

    try {
      const data = await apiGet<VkAppInfo>('/api/vk/app');
      setAppInfo(data);
    } catch (nextError) {
      setAppInfo(null);
      setAppInfoError(nextError instanceof Error ? nextError.message : 'Не удалось получить информацию о приложении');
    } finally {
      setIsAppInfoLoading(false);
    }
  };

  const loadOauthDebug = async () => {
    setIsOauthDebugLoading(true);
    setOauthDebugError(null);

    try {
      const data = await apiGet<VkOAuthDebug>('/api/vk/oauth-debug');
      setOauthDebug(data);
    } catch (nextError) {
      setOauthDebug(null);
      setOauthDebugError(nextError instanceof Error ? nextError.message : 'Не удалось получить OAuth debug');
    } finally {
      setIsOauthDebugLoading(false);
    }
  };

  const checkManualPermissions = async () => {
    setIsManualPermissionsLoading(true);
    setManualError(null);
    setManualPermissions(null);

    try {
      const data = await apiPost<VkPermissions>('/api/vk/debug/permissions', {
        accessToken: manualToken
      });
      setManualPermissions(data);
    } catch (nextError) {
      setManualError(nextError instanceof Error ? nextError.message : 'Не удалось проверить token');
    } finally {
      setIsManualPermissionsLoading(false);
    }
  };

  const checkManualStats = async () => {
    setIsManualStatsLoading(true);
    setManualError(null);
    setManualStats(null);

    try {
      const data = await apiPost<VkManualStatsResult>('/api/vk/debug/stats', {
        accessToken: manualToken,
        groupId: manualGroupId
      });
      setManualStats(data);
    } catch (nextError) {
      setManualError(nextError instanceof Error ? nextError.message : 'Не удалось проверить partnerStats');
    } finally {
      setIsManualStatsLoading(false);
    }
  };

  const loadPayments = async () => {
    setIsPaymentsLoading(true);
    setPaymentsError(null);

    try {
      const params = new URLSearchParams();
      params.set('status', paymentStatus);

      if (paymentQuery.trim()) {
        params.set('q', paymentQuery.trim());
      }

      const data = await apiGet<AdminPaymentHistoryItem[]>(`/api/payments/admin/history?${params.toString()}`);
      setPayments(data);
    } catch (nextError) {
      setPayments([]);
      setPaymentsError(nextError instanceof Error ? nextError.message : 'Не удалось загрузить оплаты');
    } finally {
      setIsPaymentsLoading(false);
    }
  };

  const loadPaymentsMonthlySummary = async () => {
    setIsPaymentsMonthlySummaryLoading(true);
    setPaymentsMonthlySummaryError(null);

    try {
      const data = await apiGet<AdminPaymentsMonthlySummary>('/api/payments/admin/summary');
      setPaymentsMonthlySummary(data);
    } catch (nextError) {
      setPaymentsMonthlySummary(null);
      setPaymentsMonthlySummaryError(nextError instanceof Error ? nextError.message : 'Не удалось загрузить сводку платежей');
    } finally {
      setIsPaymentsMonthlySummaryLoading(false);
    }
  };

  const loadSnapshotCoverage = async () => {
    setIsSnapshotCoverageLoading(true);
    setSnapshotCoverageError(null);

    try {
      const [coverage, base] = await Promise.all([
        apiGet<SnapshotDayCoverage[]>('/api/snapshots/coverage?days=14'),
        apiGet<SnapshotBase>('/api/snapshots/base')
      ]);
      setSnapshotCoverage(coverage);
      setSnapshotBase(base);
    } catch (nextError) {
      setSnapshotCoverage([]);
      setSnapshotBase(null);
      setSnapshotCoverageError(nextError instanceof Error ? nextError.message : 'Не удалось загрузить сбор данных');
    } finally {
      setIsSnapshotCoverageLoading(false);
    }
  };

  const loadRecentUsers = async () => {
    setIsRecentUsersLoading(true);
    setRecentUsersError(null);

    try {
      const data = await apiGet<RecentAdminUser[]>('/api/account/admin/users/recent');
      setRecentUsers(data);
    } catch (nextError) {
      setRecentUsers([]);
      setRecentUsersError(nextError instanceof Error ? nextError.message : 'Не удалось загрузить пользователей');
    } finally {
      setIsRecentUsersLoading(false);
    }
  };

  const loadActiveUsers = async () => {
    setIsActiveUsersLoading(true);
    setActiveUsersError(null);

    try {
      const data = await apiGet<AdminActiveUsers>('/api/account/admin/users/active');
      setActiveUsers(data);
    } catch (nextError) {
      setActiveUsers(null);
      setActiveUsersError(nextError instanceof Error ? nextError.message : 'Не удалось загрузить активных пользователей');
    } finally {
      setIsActiveUsersLoading(false);
    }
  };

  const confirmPayment = async (payment: AdminPaymentHistoryItem) => {
    setPaymentActionId(payment.id);
    setPaymentsError(null);

    try {
      const data = await apiPost<AdminPaymentActionResult>(`/api/payments/admin/${payment.id}/confirm`, {
        note: 'Ручное подтверждение из админки'
      });
      updatePaymentRow(data.payment);
      await loadPayments();
    } catch (nextError) {
      setPaymentsError(nextError instanceof Error ? nextError.message : 'Не удалось подтвердить оплату');
    } finally {
      setPaymentActionId(null);
    }
  };

  const cancelPayment = async (payment: AdminPaymentHistoryItem) => {
    setPaymentActionId(payment.id);
    setPaymentsError(null);

    try {
      const data = await apiPost<AdminPaymentActionResult>(`/api/payments/admin/${payment.id}/cancel`, {
        reason: 'Отменено из админки'
      });
      updatePaymentRow(data.payment);
      await loadPayments();
    } catch (nextError) {
      setPaymentsError(nextError instanceof Error ? nextError.message : 'Не удалось отменить оплату');
    } finally {
      setPaymentActionId(null);
    }
  };

  const updateUserAccess = async (
    userId: string,
    payload: { action: 'set' | 'add_days' | 'add_months'; value: string | number }
  ) => {
    setAccessActionUserId(userId);
    setPaymentsError(null);

    try {
      const data = await apiPost<AdminUserAccessResult>(`/api/payments/admin/users/${userId}/access`, payload);
      updateUserRows(data.user);
      await Promise.all([loadActiveUsers(), loadRecentUsers()]);
    } catch (nextError) {
      setPaymentsError(nextError instanceof Error ? nextError.message : 'Не удалось изменить дату доступа');
    } finally {
      setAccessActionUserId(null);
    }
  };

  const openAccessModal = (user: RecentAdminUser) => {
    setAccessDates((items) => ({ ...items, [user.id]: items[user.id] ?? user.activeTo }));
    setAccessModalUser(user);
  };

  const openPaymentsModal = async (user: RecentAdminUser) => {
    setPaymentsModalUser(user);
    setUserPayments([]);
    setUserPaymentsError(null);
    setIsUserPaymentsLoading(true);
    try {
      const data = await apiGet<AdminUserPaymentItem[]>(`/api/payments/admin/users/${user.id}/payments`);
      setUserPayments(data);
    } catch (error) {
      setUserPaymentsError(error instanceof Error ? error.message : 'Не удалось загрузить оплаты.');
    } finally {
      setIsUserPaymentsLoading(false);
    }
  };

  const openCreateUserModal = () => {
    setCreateUserError(null);
    setNewUser({ vkId: '', firstName: '', lastName: '', activeTo: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10) });
    setIsCreateUserModalOpen(true);
  };

  const createUser = async () => {
    setIsCreatingUser(true);
    setCreateUserError(null);
    try {
      await apiPost<{ user: RecentAdminUser }>('/api/account/admin/users', newUser);
      setIsCreateUserModalOpen(false);
      await Promise.all([loadActiveUsers(), loadRecentUsers()]);
    } catch (error) {
      setCreateUserError(error instanceof Error ? error.message : 'Не удалось добавить пользователя.');
    } finally {
      setIsCreatingUser(false);
    }
  };

  const resetUserGroups = async (targetUser: RecentAdminUser) => {
    if (!window.confirm(`Сбросить бесплатные сообщества пользователя «${targetUser.name}»? Отслеживаемые сообщества останутся без изменений.`)) {
      return;
    }

    setGroupsResetUserId(targetUser.id);
    setRecentUsersError(null);
    try {
      await apiPost<{ deletedCount: number }>(`/api/account/admin/users/${targetUser.id}/groups/reset`);
      await loadRecentUsers();
    } catch (error) {
      setRecentUsersError(error instanceof Error ? error.message : 'Не удалось сбросить бесплатные сообщества пользователя.');
    } finally {
      setGroupsResetUserId(null);
    }
  };

  const updateOwnAccessRestrictions = async (enabled: boolean) => {
    setIsAccessRestrictionsUpdating(true);
    setAccessRestrictionsError(null);

    try {
      await apiPost<{ enforceAccessRestrictions: boolean }>('/api/account/admin/access-restrictions', { enabled });
      await onAccountChanged();
    } catch (error) {
      setAccessRestrictionsError(error instanceof Error ? error.message : 'Не удалось изменить режим ограничений');
    } finally {
      setIsAccessRestrictionsUpdating(false);
    }
  };

  useEffect(() => {
    loadPayments();
    loadPaymentsMonthlySummary();
    loadSnapshotCoverage();
    loadActiveUsers();
    loadRecentUsers();
  }, []);

  return (
    <section className="page-grid">
      <div className="admin-tabs span-2" role="tablist" aria-label="Разделы админки">
        <button aria-selected={adminSection === 'analytics'} className={adminSection === 'analytics' ? 'active' : ''} role="tab" type="button" onClick={() => setAdminSection('analytics')}>Аналитика</button>
        <button aria-selected={adminSection === 'users'} className={adminSection === 'users' ? 'active' : ''} role="tab" type="button" onClick={() => setAdminSection('users')}>Пользователи</button>
        <button aria-selected={adminSection === 'payments'} className={adminSection === 'payments' ? 'active' : ''} role="tab" type="button" onClick={() => setAdminSection('payments')}>Платежи</button>
        <button aria-selected={adminSection === 'system'} className={adminSection === 'system' ? 'active' : ''} role="tab" type="button" onClick={() => setAdminSection('system')}>Система</button>
      </div>

      {adminSection === 'system' && (
        <div className="admin-tabs span-2 admin-subtabs" role="tablist" aria-label="Разделы системы">
          <button aria-selected={systemSection === 'data'} className={systemSection === 'data' ? 'active' : ''} role="tab" type="button" onClick={() => setSystemSection('data')}>Сбор данных</button>
          <button aria-selected={systemSection === 'server'} className={systemSection === 'server' ? 'active' : ''} role="tab" type="button" onClick={() => setSystemSection('server')}>Сервер</button>
          <button aria-selected={systemSection === 'vk'} className={systemSection === 'vk' ? 'active' : ''} role="tab" type="button" onClick={() => setSystemSection('vk')}>VK</button>
          <button aria-selected={systemSection === 'settings'} className={systemSection === 'settings' ? 'active' : ''} role="tab" type="button" onClick={() => setSystemSection('settings')}>Настройки</button>
        </div>
      )}

      {adminSection === 'system' && systemSection === 'server' && <AdminServerMetrics />}

      {adminSection === 'system' && systemSection === 'settings' && (
      <div className="panel span-2">
        <div className="panel-header compact">
          <div>
            <h2>Тестирование ограничений тарифа</h2>
            <p>Применить срок доступа к вашей админской учётной записи.</p>
          </div>
          <label className="admin-access-restrictions-switch">
            <input
              type="checkbox"
              checked={user.enforceAccessRestrictions}
              onChange={(event) => updateOwnAccessRestrictions(event.target.checked)}
              disabled={isAccessRestrictionsUpdating}
            />
            <span>Ограничения включены</span>
          </label>
        </div>
        {accessRestrictionsError && <div className="debug-error">{accessRestrictionsError}</div>}
      </div>
      )}

      {adminSection === 'system' && systemSection === 'settings' && <AdminFeatureFlags onAccountChanged={onAccountChanged} />}

      {adminSection === 'system' && systemSection === 'data' && (
      <div className="panel span-2">
        <div className="panel-header compact">
          <div>
            <h2>Ночной сбор данных</h2>
            <p>Размер базы и снятые источники из ожидаемых за последние 14 дней. Пропущенный день потом не восстановить: недостающее можно дособрать только до полуночи по Москве.</p>
          </div>
          <button className="secondary-button inline" type="button" onClick={loadSnapshotCoverage} disabled={isSnapshotCoverageLoading}>
            <RefreshCw className={isSnapshotCoverageLoading ? 'spin' : undefined} size={18} />
            Обновить
          </button>
        </div>
        {snapshotCoverageError && <div className="debug-error">{snapshotCoverageError}</div>}
        {snapshotBase && (
          <div className="table analytics-posts admin-snapshot-base">
            <div className="table-row table-head admin-snapshot-base-row">
              <span>База</span>
              <span>В ежедневном списке</span>
              <span>С историей</span>
              <span>Откуда</span>
            </div>
            {snapshotBase.platforms.map((item) => {
              const label = snapshotPlatforms.find((platform) => platform.key === item.platform)?.label ?? item.platform;
              const origins = (Object.entries(item.byOrigin) as Array<[SnapshotSourceOrigin, number]>).sort((a, b) => b[1] - a[1]);
              return (
                <div className="table-row admin-snapshot-base-row" key={item.platform}>
                  <span data-label="База">{label}</span>
                  <span data-label="В ежедневном списке">{item.sources}</span>
                  <span data-label="С историей">{item.withHistory}</span>
                  <span data-label="Откуда">
                    {origins.length ? origins.map(([origin, count]) => `${snapshotOriginLabels[origin] ?? origin} ${count}`).join(' · ') : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {snapshotCoverage.length > 0 && (
          <div className="table analytics-posts">
            <div className="table-row table-head admin-snapshot-row">
              <span>Дата</span>
              {snapshotPlatforms.map((platform) => <span key={platform.key}>{platform.label}</span>)}
              <span>Последний проход</span>
            </div>
            {snapshotCoverage.map((day, index) => (
              <div className="table-row admin-snapshot-row" key={day.date}>
                <span data-label="Дата">{snapshotDayFormatter.format(new Date(`${day.date}T00:00:00Z`))}</span>
                {snapshotPlatforms.map((platform) => {
                  const coverage = day[platform.key];
                  // Today's pass may simply not have started yet.
                  if (!coverage && index === 0) return <span data-label={platform.label} key={platform.key}><small>ещё не запускался</small></span>;
                  const status = getSnapshotCoverageStatus(coverage);
                  const previousSources = snapshotCoverage[index + 1]?.[platform.key]?.sources;
                  const added = coverage?.sources && previousSources ? coverage.sources - previousSources : 0;
                  return (
                    <span data-label={platform.label} key={platform.key}>
                      {!coverage && <span className="payment-status failed">не собрано</span>}
                      {coverage?.sources === 0 && <small>нет источников</small>}
                      {coverage?.sources === null && <>{coverage.collected}<small>сколько ожидалось, неизвестно</small></>}
                      {status && coverage?.sources ? <span className={`payment-status ${status}`}>{coverage.collected} из {coverage.sources}</span> : null}
                      {added > 0 && <small>+{added} в списке</small>}
                      {coverage && coverage.postsPending > 0 && <small>без постов: {coverage.postsPending}</small>}
                      {coverage?.stoppedReason && <small>{snapshotStopReasons[coverage.stoppedReason] ?? coverage.stoppedReason}</small>}
                    </span>
                  );
                })}
                <span data-label="Последний проход">{day.lastPassAt ? snapshotTimeFormatter.format(new Date(day.lastPassAt)) : '—'}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      )}

      {adminSection === 'analytics' && <AdminActivityStats />}

      {adminSection === 'users' && <>
      <div className="panel admin-summary-panel span-2">
        <div className="panel-header compact">
          <div>
            <h2>Пользователи с активным доступом</h2>
            <p>Доступ не истёк на текущий момент</p>
          </div>
          <button className="secondary-button inline" type="button" onClick={loadActiveUsers} disabled={isActiveUsersLoading}>
            {isActiveUsersLoading ? <RefreshCw className="spin" size={18} /> : <RefreshCw size={18} />}
            Обновить
          </button>
        </div>
        {activeUsersError && <div className="debug-error">{activeUsersError}</div>}
        {activeUsers && !activeUsersError && (
          <div className="admin-active-users-count">
            <div><span>Всего с доступом</span><strong>{activeUsers.total.toLocaleString('ru-RU')}</strong></div>
            <div><span>Есть успешная оплата</span><strong>{activeUsers.paid.toLocaleString('ru-RU')}</strong></div>
            <div><span>Без успешной оплаты</span><strong>{activeUsers.withoutPayment.toLocaleString('ru-RU')}</strong></div>
          </div>
        )}
      </div>

      <div className="panel span-2">
        <button
          aria-controls="admin-active-users-list"
          aria-expanded={isActiveUsersListOpen}
          className="panel-header compact admin-accordion-toggle"
          type="button"
          onClick={() => setIsActiveUsersListOpen((isOpen) => !isOpen)}
        >
          <div>
            <h2>Список пользователей с активным доступом</h2>
            <p>Разделение основано на наличии успешного платежа</p>
          </div>
          <ChevronDown aria-hidden="true" size={20} />
        </button>
        {isActiveUsersListOpen && <div id="admin-active-users-list">
        {activeUsers && <div className="admin-active-users-filters" role="group" aria-label="Фильтр пользователей с активным доступом">
          <button className={activeUsersFilter === 'all' ? 'active' : ''} type="button" onClick={() => setActiveUsersFilter('all')}>Все · {activeUsers.total.toLocaleString('ru-RU')}</button>
          <button className={activeUsersFilter === 'paid' ? 'active' : ''} type="button" onClick={() => setActiveUsersFilter('paid')}>Оплачивали · {activeUsers.paid.toLocaleString('ru-RU')}</button>
          <button className={activeUsersFilter === 'withoutPayment' ? 'active' : ''} type="button" onClick={() => setActiveUsersFilter('withoutPayment')}>Без оплаты · {activeUsers.withoutPayment.toLocaleString('ru-RU')}</button>
        </div>}
        {displayedActiveUsers.length === 0 && !activeUsersError && !isActiveUsersLoading && (
          <div className="empty-state">
            {activeUsersFilter === 'paid'
              ? 'Среди пользователей с активным доступом нет успешных оплат.'
              : activeUsersFilter === 'withoutPayment'
                ? 'Нет пользователей с активным доступом без успешной оплаты.'
                : 'Пользователей с активным доступом пока нет.'}
          </div>
        )}
        {displayedActiveUsers.length > 0 && (
          <div className="table analytics-posts recent-users-table">
            <div className="table-row table-head admin-active-users-row">
              <span>Пользователь</span>
              <span>VK ID</span>
              <span>Управляет ВК</span>
              <span>Последняя активность</span>
              <span>Доступ до</span>
              <span>Основание доступа</span>
            </div>
            {displayedActiveUsers.map((activeUser) => (
              <div className="table-row admin-active-users-row" key={activeUser.id}>
                <span className="admin-user-name" data-label="Пользователь">
                  <button
                    className="admin-user-name-button"
                    title="Показать действия пользователя"
                    type="button"
                    onClick={() => setActivityModalUser({ id: activeUser.id, name: activeUser.name })}
                  >
                    <strong>{activeUser.name}</strong>
                  </button>
                </span>
                <span data-label="VK ID">{activeUser.vkId ?? '—'}</span>
                <VkManagementCell user={activeUser} />
                <span data-label="Последняя активность">{formatAdminDateTime(activeUser.lastActivityAt)}</span>
                <span data-label="Доступ до">{formatAdminDate(activeUser.activeTo)}</span>
                <span data-label="Основание доступа"><span className={`admin-payment-origin ${activeUser.hasPaidPayment ? 'paid' : 'granted'}`}>{activeUser.hasPaidPayment ? 'Оплачивал' : 'Без оплаты'}</span></span>
              </div>
            ))}
          </div>
        )}
        </div>}
      </div>

      <div className="panel span-2">
        <button aria-controls="admin-recent-users" aria-expanded={isRecentUsersOpen} className="panel-header compact admin-accordion-toggle" type="button" onClick={() => setIsRecentUsersOpen((isOpen) => !isOpen)}>
          <h2>Последние активные пользователи</h2>
          <ChevronDown aria-hidden="true" size={20} />
        </button>
        {isRecentUsersOpen && <div id="admin-recent-users">
        <div className="panel-header compact">
          <div />
          <div className="admin-recent-users-actions">
            <button className="secondary-button inline" type="button" onClick={loadRecentUsers} disabled={isRecentUsersLoading}>
              {isRecentUsersLoading ? <RefreshCw className="spin" size={18} /> : <Users size={18} />}
              {isRecentUsersLoading ? 'Загружаем' : 'Обновить'}
            </button>
            <button
              aria-label="Добавить пользователя"
              className="primary-button admin-add-user-button"
              title="Добавить пользователя"
              type="button"
              onClick={openCreateUserModal}
            >
              <UserPlus size={18} />
            </button>
          </div>
        </div>

        {recentUsersError && <div className="debug-error">{recentUsersError}</div>}
        {recentUsers.length === 0 && !recentUsersError && !isRecentUsersLoading && (
          <div className="empty-state">Активных пользователей пока нет.</div>
        )}
        {recentUsers.length > 0 && (
          <div className="table analytics-posts recent-users-table">
            <div className="table-row table-head admin-recent-users-row">
              <span>Пользователь</span>
              <span>Управляет ВК</span>
              <span>Последняя активность</span>
              <span>Регистрация / вход</span>
              <span>Системная информация</span>
              <span>Доступ</span>
              <span>Действия</span>
            </div>
            {recentUsers.map((user) => (
              <div className="table-row admin-recent-users-row" key={user.id}>
                <span className="admin-user-name" data-label="Пользователь">
                  <button
                    className="admin-user-name-button"
                    title="Показать действия пользователя"
                    type="button"
                    onClick={() => setActivityModalUser({ id: user.id, name: user.name })}
                  >
                    <strong>{user.name}</strong>
                  </button>
                </span>
                <VkManagementCell user={user} />
                <span data-label="Последняя активность">{formatAdminDateTime(user.lastActivityAt)}</span>
                <span className="admin-user-dates" data-label="Регистрация / вход">
                  <small>Рег.: {formatAdminDateTime(user.registeredAt)}</small>
                  <small>Вход: {formatAdminDateTime(user.lastLoginAt)}</small>
                </span>
                <span className="admin-user-dates" data-label="Системная информация">
                  <small>VK ID: {user.vkId ?? '—'}</small>
                  <small>Bitrix ID: {user.bitrixId ?? '—'}</small>
                </span>
                <span className="admin-user-access" data-label="Доступ">
                  <span className={`user-active-status ${user.hasActiveAccess ? 'active' : 'inactive'}`}>
                    {user.hasActiveAccess ? 'Активен' : 'Не активен'}
                  </span>
                  <small>До {formatAdminDate(user.activeTo)}</small>
                </span>
                <span data-label="Действия">
                  <span className="admin-user-actions">
                    <button
                      aria-expanded={openActionMenuUserId === user.id}
                      aria-haspopup="menu"
                      aria-label={`Действия пользователя ${user.name}`}
                      className="admin-user-actions-trigger"
                      type="button"
                      onClick={() => setOpenActionMenuUserId((current) => current === user.id ? null : user.id)}
                    >
                      <MoreHorizontal size={18} />
                    </button>
                    {openActionMenuUserId === user.id && (
                      <span className="admin-user-actions-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => { setOpenActionMenuUserId(null); setActivityModalUser({ id: user.id, name: user.name }); }}>
                          Действия
                        </button>
                        <button type="button" role="menuitem" onClick={() => { setOpenActionMenuUserId(null); openAccessModal(user); }}>
                          Изменить доступ
                        </button>
                        <button type="button" role="menuitem" onClick={() => { setOpenActionMenuUserId(null); void openPaymentsModal(user); }}>
                          Оплаты
                        </button>
                        <button
                          className="danger"
                          type="button"
                          role="menuitem"
                          disabled={groupsResetUserId === user.id}
                          onClick={() => { setOpenActionMenuUserId(null); void resetUserGroups(user); }}
                        >
                          {groupsResetUserId === user.id ? <RefreshCw className="spin" size={14} /> : <Trash2 size={14} />}
                          Сбросить бесплатные
                        </button>
                      </span>
                    )}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
        </div>}
      </div>

      <AdminActivityFeed />
      </>}

      {adminSection === 'payments' && <>
      <div className="panel admin-summary-panel">
        <div className="panel-header compact">
          <div>
            <h2>Платежи по месяцам</h2>
            <p>Только оплаченные платежи за текущий и предыдущий календарные месяцы.</p>
          </div>
          <button
            className="secondary-button inline"
            type="button"
            onClick={loadPaymentsMonthlySummary}
            disabled={isPaymentsMonthlySummaryLoading}
          >
            {isPaymentsMonthlySummaryLoading ? <RefreshCw className="spin" size={18} /> : <RefreshCw size={18} />}
            Обновить
          </button>
        </div>
        {paymentsMonthlySummaryError && <div className="debug-error">{paymentsMonthlySummaryError}</div>}
        {paymentsMonthlySummary && (
          <div className="admin-monthly-payments">
            <div>
              <span>{currentMonthName}</span>
              <strong>{paymentsMonthlySummary.current.amount.toLocaleString('ru-RU')} ₽</strong>
              <small>{paymentsMonthlySummary.current.count} оплат</small>
            </div>
            <div>
              <span>{previousMonthName}</span>
              <strong>{paymentsMonthlySummary.previous.amount.toLocaleString('ru-RU')} ₽</strong>
              <small>{paymentsMonthlySummary.previous.count} оплат</small>
            </div>
          </div>
        )}
      </div>

      <div className="panel span-2">
        <div className="panel-header compact">
          <div>
            <h2>Последние 100 платежей</h2>
            <p>Статусы, суммы и пользователи. Лимит применяется на сервере.</p>
          </div>
          <button className="primary-button" type="button" onClick={loadPayments} disabled={isPaymentsLoading}>
            {isPaymentsLoading ? <RefreshCw className="spin" size={18} /> : <CreditCard size={18} />}
            {isPaymentsLoading ? 'Загружаем' : 'Загрузить оплаты'}
          </button>
        </div>

        <div className="debug-form admin-payments-filter">
          <label>
            Поиск
            <input
              value={paymentQuery}
              onChange={(event) => setPaymentQuery(event.target.value)}
              placeholder="user, VK id, operation id, payment id"
            />
          </label>
          <label>
            Статус
            <select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as PaymentStatusFilter)}>
              {paymentStatusOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button className="secondary-button inline" type="button" onClick={loadPayments} disabled={isPaymentsLoading}>
            <Search size={17} />
            Применить
          </button>
        </div>

        {paymentsError && <div className="debug-error">{paymentsError}</div>}

        {payments.length > 0 && (
          <div className="admin-payments-summary" aria-label="Сводка по показанным платежам">
            <span>Показано: <strong>{payments.length}</strong></span>
            <span>Оплачено: <strong>{displayedPaidPayments}</strong></span>
            <span>Сумма: <strong>{displayedPaymentsAmount.toLocaleString('ru-RU')} ₽</strong></span>
          </div>
        )}

        {payments.length === 0 && !paymentsError && <div className="empty-state">Оплаты ещё не загружены.</div>}

        {payments.length > 0 && (
          <div className="table analytics-posts payments-table">
            <div className="table-row table-head admin-payment-row">
              <span>Дата</span>
              <span>Пользователь</span>
              <span>Период</span>
              <span>Сумма</span>
              <span>Статус</span>
              <span>Операция</span>
              <span>Действия</span>
            </div>
            {payments.map((payment) => (
              <div className="table-row admin-payment-row" key={payment.id}>
                <span>{formatAdminDate(payment.createdAt)}</span>
                <span>
                  {payment.user ? (
                    <button
                      className="admin-user-name-button"
                      title="Показать действия пользователя"
                      type="button"
                      onClick={() => setActivityModalUser({ id: payment.user!.id, name: payment.user!.name })}
                    >
                      <strong>{payment.user.name}</strong>
                    </button>
                  ) : (
                    <strong>Пользователь не найден</strong>
                  )}
                  {payment.user ? (
                    <>
                      <small>id: {payment.user.id}</small>
                      <small>vk id: {payment.user.vkId} / до {formatAdminDate(payment.user.activeTo)}</small>
                    </>
                  ) : (
                    <small>{payment.id}</small>
                  )}
                </span>
                <span>{payment.period}</span>
                <span>{payment.amount} ₽</span>
                <span className={`payment-status ${payment.status}`}>{getPaymentStatusLabel(payment.status)}</span>
                <span>{payment.providerTransactionId ?? '-'}</span>
                <span className="admin-payment-actions">
                  {payment.status !== 'paid' && (
                    <button
                      className="icon-button has-tooltip"
                      type="button"
                      aria-label="Подтвердить оплату"
                      data-tooltip="Подтвердить оплату"
                      disabled={paymentActionId === payment.id}
                      onClick={() => confirmPayment(payment)}
                    >
                      {paymentActionId === payment.id ? <RefreshCw className="spin" size={17} /> : <CheckCircle2 size={17} />}
                    </button>
                  )}
                  {payment.status !== 'failed' && (
                    <button
                      className="icon-button has-tooltip"
                      type="button"
                      aria-label="Отменить оплату"
                      data-tooltip="Отменить оплату"
                      disabled={paymentActionId === payment.id}
                      onClick={() => cancelPayment(payment)}
                    >
                      {paymentActionId === payment.id ? <RefreshCw className="spin" size={17} /> : <XCircle size={17} />}
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      </>}

      {accessModalUser && (
        <div className="admin-access-modal-backdrop" role="presentation" onMouseDown={() => setAccessModalUser(null)}>
          <section
            aria-labelledby="admin-access-modal-title"
            aria-modal="true"
            className="admin-access-modal"
            onMouseDown={(event) => event.stopPropagation()}
            role="dialog"
          >
            <button aria-label="Закрыть" className="icon-button" type="button" onClick={() => setAccessModalUser(null)}>
              <XCircle size={18} />
            </button>
            <h2 id="admin-access-modal-title">Изменить доступ</h2>
            <p>
              <strong>{accessModalUser.name}</strong>
              {accessModalUser.vkId ? ` · VK ID ${accessModalUser.vkId}` : ''}
              <br />
              Текущая дата: {formatAdminDate(accessModalUser.activeTo)}
            </p>
            <div className="admin-access-actions">
              <button
                className="mini-button"
                type="button"
                disabled={accessActionUserId === accessModalUser.id}
                onClick={() => updateUserAccess(accessModalUser.id, { action: 'add_days', value: 7 })}
              >
                +7 дней
              </button>
              <button
                className="mini-button"
                type="button"
                disabled={accessActionUserId === accessModalUser.id}
                onClick={() => updateUserAccess(accessModalUser.id, { action: 'add_months', value: 1 })}
              >
                +1 месяц
              </button>
              <input
                type="date"
                value={accessDates[accessModalUser.id] ?? accessModalUser.activeTo}
                disabled={accessActionUserId === accessModalUser.id}
                onChange={(event) => setAccessDates((items) => ({ ...items, [accessModalUser.id]: event.target.value }))}
              />
              <button
                className="mini-button"
                type="button"
                disabled={accessActionUserId === accessModalUser.id}
                onClick={() =>
                  updateUserAccess(accessModalUser.id, {
                    action: 'set',
                    value: accessDates[accessModalUser.id] ?? accessModalUser.activeTo
                  })
                }
              >
                Задать дату
              </button>
            </div>
          </section>
        </div>
      )}

      {paymentsModalUser && (
        <div className="admin-access-modal-backdrop" role="presentation" onMouseDown={() => setPaymentsModalUser(null)}>
          <section
            aria-labelledby="admin-user-payments-modal-title"
            aria-modal="true"
            className="admin-access-modal admin-user-payments-modal"
            onMouseDown={(event) => event.stopPropagation()}
            role="dialog"
          >
            <button aria-label="Закрыть" className="icon-button" type="button" onClick={() => setPaymentsModalUser(null)}>
              <XCircle size={18} />
            </button>
            <h2 id="admin-user-payments-modal-title">Оплаты</h2>
            <p>
              <strong>{paymentsModalUser.name}</strong>
              {paymentsModalUser.vkId ? ` · VK ID ${paymentsModalUser.vkId}` : ''}
            </p>
            {isUserPaymentsLoading && <div className="admin-user-payments-loading"><RefreshCw className="spin" size={18} /> Загружаем</div>}
            {userPaymentsError && <div className="debug-error">{userPaymentsError}</div>}
            {!isUserPaymentsLoading && !userPaymentsError && userPayments.length === 0 && (
              <div className="empty-state">Оплат нет.</div>
            )}
            {userPayments.length > 0 && (
              <>
                <ul className="admin-user-payments-list">
                  {userPayments.map((payment) => (
                    <li key={payment.id}>
                      <span className="admin-user-dates">
                        <strong>{payment.amount} ₽ · {payment.period}</strong>
                        <small>Создан: {formatAdminDateTime(payment.createdAt)}</small>
                        {payment.paidAt && <small>Оплачен: {formatAdminDateTime(payment.paidAt)}</small>}
                        {payment.providerTransactionId && <small>ЮMoney: {payment.providerTransactionId}</small>}
                      </span>
                      <span className={`payment-status ${payment.status}`}>{getPaymentStatusLabel(payment.status)}</span>
                    </li>
                  ))}
                </ul>
                <p className="admin-user-payments-total">
                  Успешных: {userPayments.filter((payment) => payment.status === 'paid').length} на{' '}
                  {userPayments.filter((payment) => payment.status === 'paid').reduce((total, payment) => total + payment.amount, 0).toLocaleString('ru-RU')} ₽
                </p>
              </>
            )}
          </section>
        </div>
      )}

      {activityModalUser && (
        <AdminUserActivityModal
          fallbackName={activityModalUser.name}
          userId={activityModalUser.id}
          onClose={() => setActivityModalUser(null)}
        />
      )}

      {isCreateUserModalOpen && (
        <div className="admin-access-modal-backdrop" role="presentation" onMouseDown={() => !isCreatingUser && setIsCreateUserModalOpen(false)}>
          <section aria-labelledby="admin-create-user-modal-title" aria-modal="true" className="admin-access-modal" onMouseDown={(event) => event.stopPropagation()} role="dialog">
            <button aria-label="Закрыть" className="icon-button" disabled={isCreatingUser} type="button" onClick={() => setIsCreateUserModalOpen(false)}>
              <XCircle size={18} />
            </button>
            <h2 id="admin-create-user-modal-title">Добавить пользователя</h2>
            <p>Пользователь сможет войти через VK с указанным ID. Доступ и пробный период будут активны до выбранной даты.</p>
            <div className="admin-create-user-form">
              <label>VK ID<input autoFocus disabled={isCreatingUser} inputMode="numeric" value={newUser.vkId} onChange={(event) => setNewUser((current) => ({ ...current, vkId: event.target.value }))} /></label>
              <label>Имя<input disabled={isCreatingUser} value={newUser.firstName} onChange={(event) => setNewUser((current) => ({ ...current, firstName: event.target.value }))} /></label>
              <label>Фамилия<input disabled={isCreatingUser} value={newUser.lastName} onChange={(event) => setNewUser((current) => ({ ...current, lastName: event.target.value }))} /></label>
              <label>Доступ до<input disabled={isCreatingUser} type="date" value={newUser.activeTo} onChange={(event) => setNewUser((current) => ({ ...current, activeTo: event.target.value }))} /></label>
            </div>
            {createUserError && <div className="debug-error">{createUserError}</div>}
            <div className="admin-access-actions"><button className="primary-button" disabled={isCreatingUser} type="button" onClick={() => void createUser()}>{isCreatingUser ? <RefreshCw className="spin" size={17} /> : <UserPlus size={17} />}{isCreatingUser ? 'Добавляем' : 'Добавить'}</button><button className="secondary-button" disabled={isCreatingUser} type="button" onClick={() => setIsCreateUserModalOpen(false)}>Отмена</button></div>
          </section>
        </div>
      )}

      {adminSection === 'system' && systemSection === 'vk' && <>
      <div className="panel span-2">
        <div className="panel-header compact">
          <div>
            <h2>Дебаг панель</h2>
            <p>Проверка текущих прав VK token для авторизованного пользователя.</p>
          </div>
          <div className="debug-actions">
            <button
              className="primary-button"
              type="button"
              onClick={loadPermissions}
              disabled={isPermissionsLoading}
            >
              {isPermissionsLoading ? <RefreshCw className="spin" size={18} /> : <Bug size={18} />}
              {isPermissionsLoading ? 'Проверяем' : 'Получить permissions'}
            </button>
            <button
              className="secondary-button inline"
              type="button"
              onClick={loadTokenStatus}
              disabled={isTokenStatusLoading}
            >
              {isTokenStatusLoading ? <RefreshCw className="spin" size={18} /> : <Info size={18} />}
              {isTokenStatusLoading ? 'Проверяем' : 'Статус token'}
            </button>
            <button className="secondary-button inline" type="button" onClick={loadAppInfo} disabled={isAppInfoLoading}>
              {isAppInfoLoading ? <RefreshCw className="spin" size={18} /> : <Info size={18} />}
              {isAppInfoLoading ? 'Проверяем' : 'Информация о приложении'}
            </button>
            <button
              className="secondary-button inline"
              type="button"
              onClick={loadOauthDebug}
              disabled={isOauthDebugLoading}
            >
              {isOauthDebugLoading ? <RefreshCw className="spin" size={18} /> : <Link size={18} />}
              {isOauthDebugLoading ? 'Проверяем' : 'OAuth debug'}
            </button>
          </div>
        </div>

        {permissionsError && <div className="debug-error">{permissionsError}</div>}
        {tokenStatusError && <div className="debug-error">{tokenStatusError}</div>}
        {appInfoError && <div className="debug-error">{appInfoError}</div>}
        {oauthDebugError && <div className="debug-error">{oauthDebugError}</div>}

        {tokenStatus && (
          <div className="debug-grid">
            <div className="debug-summary">
              <strong>VK token</strong>
              <span>
                сохранён: {String(tokenStatus.hasToken)} / истёк: {String(tokenStatus.isExpired)}
              </span>
            </div>
            <div className="debug-summary">
              <strong>Срок</strong>
              <span>
                expiresAt: {tokenStatus.expiresAt ?? 'без срока'} / updatedAt:{' '}
                {tokenStatus.updatedAt ?? 'не указан'}
              </span>
            </div>
            <pre className="debug-json">{JSON.stringify(tokenStatus, null, 2)}</pre>
          </div>
        )}

        {permissions && (
          <div className="debug-grid">
            <div className="debug-summary">
              <strong>Mask</strong>
              <span>{permissions.mask}</span>
            </div>
            <div className="debug-summary">
              <strong>Dashboard</strong>
              <span>
                groups: {String(permissions.requiredForDashboard.groups)}, stats:{' '}
                {String(permissions.requiredForDashboard.stats)}, wall:{' '}
                {String(permissions.requiredForDashboard.wall)}
              </span>
            </div>
            <pre className="debug-json">{JSON.stringify(permissions, null, 2)}</pre>
          </div>
        )}

        {appInfo && (
          <div className="debug-grid">
            <div className="debug-summary">
              <strong>Приложение</strong>
              <span>
                {app?.title ?? 'Без названия'} / type: {app?.type ?? 'не указан'} / id: {app?.id ?? 'не указан'}
              </span>
            </div>
            <pre className="debug-json">{JSON.stringify(appInfo, null, 2)}</pre>
          </div>
        )}

        {oauthDebug && (
          <div className="debug-grid">
            <div className="debug-summary">
              <strong>OAuth</strong>
              <span>
                scope: {oauthDebug.scope} / revoke: {String(oauthDebug.forceRevoke)}
              </span>
            </div>
            <pre className="debug-json">{JSON.stringify(oauthDebug, null, 2)}</pre>
          </div>
        )}
      </div>

      <div className="panel span-2">
        <div className="panel-header compact">
          <div>
            <h2>Ручная проверка VK token</h2>
            <p>Token не сохраняется, используется только для одного debug-запроса.</p>
          </div>
        </div>

        <div className="debug-form">
          <label>
            VK access token
            <textarea
              value={manualToken}
              onChange={(event) => setManualToken(event.target.value)}
              placeholder="access_token из старого socstat.ru или VK OAuth"
              rows={3}
            />
          </label>
          <label>
            ID сообщества для partnerStats
            <input
              value={manualGroupId}
              onChange={(event) => setManualGroupId(event.target.value)}
              placeholder="например 125792332"
            />
          </label>
          <div className="debug-actions left">
            <button
              className="primary-button"
              type="button"
              onClick={checkManualPermissions}
              disabled={isManualPermissionsLoading}
            >
              {isManualPermissionsLoading ? <RefreshCw className="spin" size={18} /> : <Bug size={18} />}
              Проверить permissions
            </button>
            <button
              className="secondary-button inline"
              type="button"
              onClick={checkManualStats}
              disabled={isManualStatsLoading}
            >
              {isManualStatsLoading ? <RefreshCw className="spin" size={18} /> : <Info size={18} />}
              Проверить partnerStats
            </button>
          </div>
        </div>

        {manualError && <div className="debug-error">{manualError}</div>}

        {manualPermissions && (
          <div className="debug-grid">
            <div className="debug-summary">
              <strong>Manual permissions</strong>
              <span>
                mask: {manualPermissions.mask} / stats: {String(manualPermissions.requiredForDashboard.stats)} /
                groups: {String(manualPermissions.requiredForDashboard.groups)}
              </span>
            </div>
            <pre className="debug-json">{JSON.stringify(manualPermissions, null, 2)}</pre>
          </div>
        )}

        {manualStats !== null && (
          <div className="debug-grid">
            <div className="debug-summary">
              <strong>Manual partnerStats</strong>
              <span>Сырой ответ VK для указанного сообщества.</span>
            </div>
            <pre className="debug-json">{JSON.stringify(manualStats, null, 2)}</pre>
          </div>
        )}
      </div>
      </>}
    </section>
  );
}
