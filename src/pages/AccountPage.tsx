import { VkCommunityConnections } from '../components/VkCommunityConnections';
import { ContentPlanSharing } from '../components/ContentPlanSharing';
import { LogOut, MessageCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet } from '../api/client';
import { PushSettings } from '../components/PushPrompt';
import { VkReportSettings } from '../components/VkReports';
import type { PaymentHistoryItem, SavedGroup, User } from '../api/types';
import { formatAccessEnd } from '../utils/date';

type Props = {
  user: User | null;
  groups: SavedGroup[];
  hasPaidAccess: boolean;
  onAccountChanged: () => Promise<void>;
  onLogout: () => Promise<void>;
};

export function AccountPage({ user, groups, hasPaidAccess, onAccountChanged, onLogout }: Props) {
  const [payments, setPayments] = useState<PaymentHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshingPayment, setIsRefreshingPayment] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setPayments([]);
    setMessage(null);
    apiGet<PaymentHistoryItem[]>('/api/payments/history')
      .then((items) => { if (!cancelled) setPayments(items); })
      .catch((error) => { if (!cancelled) setMessage(error instanceof Error ? error.message : 'Не удалось загрузить историю оплат.'); })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [user?.id]);

  const refreshPaymentStatus = async () => {
    setIsRefreshingPayment(true);
    setMessage(null);
    try {
      const [items] = await Promise.all([apiGet<PaymentHistoryItem[]>('/api/payments/history'), onAccountChanged()]);
      setPayments(items);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось обновить историю оплат.');
    } finally {
      setIsRefreshingPayment(false);
    }
  };

  const accessStatus = hasPaidAccess ? `Активен до ${formatAccessEnd(user?.activeTo, user?.activeToExact)}` : 'Доступ не активен';
  const paymentsCount = isLoading ? '…' : payments.length >= 20 ? '20+' : String(payments.length);
  const getPaymentStatusLabel = (status: string) => ({ paid: 'Оплачен', failed: 'Ошибка', pending: 'Ожидает оплаты' }[status] ?? status);

  return (
    <div className="profile-page">
      <div className="profile-rail">
        <section className="panel profile-account-panel">
          <h2>Мой аккаунт</h2>
          <div className="profile-account-profile">
            <div className="profile-account-avatar">{user?.first_name?.[0] ?? 'S'}</div>
            <div>
              <strong>{user?.userFullName ?? 'Гость'}</strong>
              <span className={hasPaidAccess ? 'profile-account-status active' : 'profile-account-status'}>{accessStatus}</span>
            </div>
          </div>
          <div className="profile-account-meta">
            <div><span>Сохранённых сообществ</span><b>{groups.length}</b></div>
            <div><span>Оплат</span><b>{paymentsCount}</b></div>
            <div><span>Способ входа</span><b>{user?.vkId ? 'ВКонтакте' : '—'}</b></div>
          </div>
          <Link className="primary-button profile-payment-link" to="/payment">{hasPaidAccess ? 'Продлить доступ' : 'Оплатить доступ'}</Link>
          <button className="secondary-button profile-account-logout" type="button" onClick={() => void onLogout()}>
            <LogOut size={17} />
            Выйти
          </button>
        </section>

        <section className="panel profile-settings-panel">
          <h2>Настройки</h2>
          <PushSettings />
          {user?.vkReports?.enabled && <VkReportSettings settings={user.vkReports} onChanged={onAccountChanged} />}
        </section>

        <section className="panel profile-help-panel">
          <h2>Нужна помощь?</h2>
          <p>Если оплата не прошла или доступ не открылся, напишите в поддержку.</p>
          <a className="secondary-button" href="https://vk.com/socstat_ru" target="_blank" rel="noreferrer">
            <MessageCircle size={17} />
            Написать в VK
          </a>
        </section>
      </div>
      {user?.vkCommunityPilot && <VkCommunityConnections key={user.id} />}
      {user?.id && <ContentPlanSharing key={user.id} userId={user.id} canManage={user.isAdmin} />}
      {message && <div className="form-message" role="alert">{message}</div>}
      <section className="panel profile-history">
        <div className="panel-header compact">
          <div>
            <h2>История оплат</h2>
            <p>Платежи за доступ к сервису.</p>
          </div>
          <button className="icon-button" type="button" aria-label="Обновить историю оплат" onClick={refreshPaymentStatus} disabled={isRefreshingPayment}>
            <RefreshCw size={17} className={isRefreshingPayment ? 'spin' : undefined} />
          </button>
        </div>

        {isLoading && <div className="empty-state">Загружаем историю оплат…</div>}
        {!isLoading && !message && payments.length === 0 && <div className="empty-state">Оплат пока нет.</div>}

        {payments.length > 0 && (
          <div className="table analytics-posts">
            <div className="table-row table-head payment-history-row">
              <span>Дата</span>
              <span>Период</span>
              <span>Сумма</span>
              <span>Статус</span>
              <span>Операция</span>
            </div>
            {payments.map((payment) => (
              <div className="table-row payment-history-row" key={payment.id}>
                <span>{new Date(payment.createdAt).toLocaleString('ru-RU')}</span>
                <span>{payment.period}</span>
                <span>{payment.amount} ₽</span>
                <span className={`payment-status ${payment.status}`}>{getPaymentStatusLabel(payment.status)}</span>
                <span>{payment.providerTransactionId ?? '-'}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
