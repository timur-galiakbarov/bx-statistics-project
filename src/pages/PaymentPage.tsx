import { BarChart3, CalendarClock, ChevronDown, CreditCard, GitCompare, Lightbulb, RefreshCw, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiGet, apiPost } from '../api/client';
import { useDayOfferImpression } from '../components/DayPlanOffer';
import type { PaymentIntent, PaymentPlan, User } from '../api/types';
import { formatRub, getMonthlyPriceRub, getPaymentPlanOptions, getSelectedPaymentPlan } from '../utils/pricing';

type Props = {
  user: User | null;
  hasPaidAccess: boolean;
  onAccountChanged: () => Promise<void>;
};

export function PaymentPage({ user, hasPaidAccess, onAccountChanged }: Props) {
  const [searchParams] = useSearchParams();
  const requestedPlan = searchParams.get('plan') ?? 'month';
  const isPaymentReturn = searchParams.get('payment') === 'success';
  const [plans, setPlans] = useState<PaymentPlan[]>([]);
  const [selectedId, setSelectedId] = useState(requestedPlan);
  const [paymentType, setPaymentType] = useState<'AC' | 'PC'>('AC');
  const [isLoading, setIsLoading] = useState(true);
  const [isCreatingPayment, setIsCreatingPayment] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const options = getPaymentPlanOptions(plans);
  const selected = getSelectedPaymentPlan(options, selectedId);
  const dayOfferRef = useDayOfferImpression<HTMLLabelElement>(plans.some((plan) => plan.id === 'day') ? 'account' : undefined);

  useEffect(() => { setSelectedId(requestedPlan); }, [requestedPlan]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setMessage(null);
    setPlans([]);
    apiGet<PaymentPlan[]>('/api/payments/plans?offer=account')
      .then((items) => { if (!cancelled) setPlans(items); })
      .catch((error) => { if (!cancelled) setMessage(error instanceof Error ? error.message : 'Не удалось загрузить цены. Обновите страницу.'); })
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [user?.id, user?.activeTo, user?.activeToExact, hasPaidAccess]);

  const createPayment = async () => {
    if (!selected || isCreatingPayment) return;
    setIsCreatingPayment(true);
    setMessage(null);
    try {
      const intent = await apiPost<PaymentIntent>('/api/payments/create', { planId: selected.id, paymentType });
      const form = document.createElement('form');
      form.action = intent.action;
      form.method = intent.method;
      form.target = '_self';
      Object.entries(intent.fields).forEach(([name, value]) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
      });
      document.body.appendChild(form);
      form.submit();
      form.remove();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось перейти к оплате. Попробуйте ещё раз.');
    } finally {
      setIsCreatingPayment(false);
    }
  };

  const refreshPaymentStatus = async () => {
    setIsRefreshing(true);
    setMessage(null);
    try {
      await onAccountChanged();
      setMessage('Статус доступа обновлён.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось обновить статус оплаты.');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="payment-page">
      {isPaymentReturn && (
        <div className="payment-return-banner" role="status">
          <strong>Возврат после оплаты</strong>
          <span>После подтверждения платежа срок доступа обновится.</span>
          <button className="secondary-button inline" type="button" onClick={refreshPaymentStatus} disabled={isRefreshing}>
            <RefreshCw size={17} className={isRefreshing ? 'spin' : undefined} />
            {isRefreshing ? 'Обновляем' : 'Проверить оплату'}
          </button>
        </div>
      )}
      <section className="panel payment-panel" id="pricing-purchase" aria-labelledby="payment-term-title">
        <h2 id="payment-term-title">Срок доступа</h2>
        {isLoading ? <div className="empty-state">Загружаем цены…</div> : options.length > 0 ? (
          <fieldset className="payment-options" aria-labelledby="payment-term-title" disabled={isCreatingPayment}>
            {options.map((plan) => {
              const monthly = getMonthlyPriceRub(plan);
              return (
                <label className="payment-option" key={plan.id} ref={plan.id === 'day' ? dayOfferRef : undefined}>
                  <span className="payment-option-title">
                    <input type="radio" name="accessTerm" value={plan.id} checked={selected?.id === plan.id} onChange={() => { setSelectedId(plan.id); setMessage(null); }} />
                    {plan.title}
                  </span>
                  <strong>{formatRub(plan.priceRub)} ₽</strong>
                  <small>{plan.months && plan.months > 1 && monthly !== null ? `≈ ${formatRub(monthly)} ₽ / мес.` : plan.durationLabel ?? (plan.id === 'month' ? 'За весь месяц' : 'За весь срок')}</small>
                </label>
              );
            })}
          </fieldset>
        ) : <div className="empty-state">Цены временно недоступны.</div>}
        <div className="payment-actions">
          <div className="payment-method">
            <label htmlFor="payment-method">Способ оплаты</label>
            <div className="payment-method-control">
              {paymentType === 'AC' ? <CreditCard size={17} aria-hidden="true" /> : <Wallet size={17} aria-hidden="true" />}
              <select id="payment-method" value={paymentType} disabled={isCreatingPayment || !selected} onChange={(event) => setPaymentType(event.target.value === 'PC' ? 'PC' : 'AC')}>
                <option value="AC">Банковская карта</option>
                <option value="PC">Кошелёк ЮMoney</option>
              </select>
              <ChevronDown size={14} aria-hidden="true" />
            </div>
          </div>
          <button className="primary-button payment-submit" aria-live="polite" type="button" disabled={isCreatingPayment || !selected || isLoading} onClick={() => void createPayment()}>
            {isCreatingPayment ? 'Готовим оплату…' : selected ? `Оплатить ${formatRub(selected.priceRub)} ₽` : 'Оплатить'}
          </button>
        </div>
        <p className="payment-note">Разовая оплата. Без подписки и автоматических списаний.{hasPaidAccess && ' Оплаченный срок добавится к текущему доступу.'}</p>
        {message && <div className="form-message" role="status">{message}</div>}
      </section>
      <section className="panel payment-benefits" aria-labelledby="payment-benefits-title">
        <header className="payment-benefits-heading">
          <h2 id="payment-benefits-title">Возможности Socstat</h2>
          <div className="payment-benefits-platforms" aria-label="ВКонтакте, Telegram и YouTube">
            <img src="/vk-network-logo.png" alt="ВКонтакте" width="22" height="22" />
            <img src="/telegram-logo.svg" alt="Telegram" width="22" height="22" />
            <img src="/youtube-logo.png" alt="YouTube" width="22" height="22" />
          </div>
        </header>
        <ul>
          <li>
            <span className="payment-feature-icon" aria-hidden="true"><BarChart3 size={23} strokeWidth={1.6} /></span>
            <div><h3>Аналитика сообществ и каналов</h3><p>Просмотры, реакции и динамика аудитории за нужный период.</p></div>
          </li>
          <li>
            <span className="payment-feature-icon" aria-hidden="true"><CalendarClock size={23} strokeWidth={1.6} /></span>
            <div><h3>Автопостинг ВКонтакте и Telegram</h3><p>Подготовьте посты заранее — Socstat опубликует их по расписанию.</p>{!user?.contentPlanEnabled && <small>Контент-план пока недоступен вашему аккаунту.</small>}</div>
          </li>
          <li>
            <span className="payment-feature-icon" aria-hidden="true"><GitCompare size={23} strokeWidth={1.6} /></span>
            <div><h3>Сравнение с конкурентами</h3><p>Смотрите, кто растёт быстрее и какие публикации собирают больше просмотров.</p></div>
          </li>
          <li>
            <span className="payment-feature-icon" aria-hidden="true"><Lightbulb size={23} strokeWidth={1.6} /></span>
            <div><h3>Идеи для постов</h3><p>Находите популярные публикации в своей нише и темы для своего контента.</p></div>
          </li>

        </ul>
      </section>
    </div>
  );
}
