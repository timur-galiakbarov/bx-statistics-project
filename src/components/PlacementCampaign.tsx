import { ArrowRight, CalendarDays, MessageCircle, Pencil, RefreshCw, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { PlacementChannel, ShortlistItem, ShortlistStatus } from '../api/types';
import { campaignTotals, cpmOf, formatPlacementDate, number, placementStatusLabels, plural, rubles } from '../utils/placements';
import { trackPlacementEvent } from '../utils/visit';

const columns: Array<{ key: 'new' | 'progress' | 'agreed' | 'published'; title: string; hint: string; statuses: ShortlistStatus[] }> = [
  { key: 'new', title: 'Новые', hint: 'добавили, но ещё не писали', statuses: ['new'] },
  { key: 'progress', title: 'В переписке', hint: 'написали или ждём ответ', statuses: ['contacted', 'answered'] },
  { key: 'agreed', title: 'Договорились', hint: 'цена и дата согласованы', statuses: ['agreed'] },
  { key: 'published', title: 'Вышло', hint: 'пост опубликован', statuses: ['published'] }
];

const statusOrder: ShortlistStatus[] = ['new', 'contacted', 'answered', 'agreed', 'published', 'declined'];

export function PlacementCampaign({ items, channel, budget, onBudget, onStatus, onRemove, onOpen, onRepeat, onSearch }: {
  items: ShortlistItem[];
  channel: PlacementChannel;
  budget: number | null;
  onBudget: (value: number | null) => void;
  onStatus: (item: ShortlistItem, status: ShortlistStatus) => void;
  onRemove: (item: ShortlistItem) => void;
  onOpen: (item: ShortlistItem) => void;
  onRepeat: (item: ShortlistItem) => void;
  onSearch: () => void;
}) {
  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetDraft, setBudgetDraft] = useState('');
  const [showDeclined, setShowDeclined] = useState(false);
  const totals = campaignTotals(items);
  const declined = items.filter((item) => item.status === 'declined');
  const resultCount = totals.measured.length;

  const startBudget = () => {
    setEditingBudget(true);
    setBudgetDraft(budget ? String(budget) : '');
  };
  const saveBudget = () => {
    setEditingBudget(false);
    const value = Number(budgetDraft.replace(/\s/g, '').replace(',', '.'));
    onBudget(Number.isFinite(value) && value > 0 ? Math.round(value) : null);
  };

  if (!items.length) {
    return <section className="placements-campaign placements-campaign-empty">
      <Star size={22} aria-hidden="true" />
      <div>
        <strong>В кампании пока пусто</strong>
        <span>Отмечайте площадки в подборе — здесь появятся переговоры, цены и результат размещений{channel.id === 'none' ? '' : ` для «${channel.name}»`}.</span>
      </div>
      <button type="button" className="placements-primary" onClick={onSearch}>Перейти к подбору</button>
    </section>;
  }

  const card = (item: ShortlistItem) => {
    const cpm = cpmOf(item.price, item.views);
    const outcome = item.outcome;
    return <article key={item.groupId} className="placements-card" role="button" tabIndex={0} onClick={() => onOpen(item)}
      onKeyDown={(event) => { if (event.target !== event.currentTarget) return; if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(item); } }}>
      <div className="placements-card-head">
        {item.photo ? <img src={item.photo} alt="" loading="lazy" /> : <span className="placements-avatar">VK</span>}
        <b>{item.name}</b>
        {item.sellsAds !== 'unknown' && <span className={`placements-dot-sells ${item.sellsAds}`} title={item.sellsAds === 'yes' ? 'Продаёт рекламу' : 'Похоже, продаёт рекламу'} />}
      </div>
      <div className="placements-card-nums">
        {item.price != null ? <><b>{rubles(item.price)}</b><small>{cpm ? `${rubles(cpm)} за 1 000` : 'CPM без просмотров'}</small></> : <span className="placements-card-noprice">Цена не записана</span>}
      </div>
      {item.note && <p className="placements-card-note">{item.note}</p>}
      {item.status === 'published' && <div className={`placements-outcome${outcome?.ready ? ' is-ready' : ''}${(outcome?.gained ?? 0) < 0 ? ' is-negative' : ''}`}>
        {outcome?.ready
          ? <>
            <b>{outcome.gained !== null && outcome.gained > 0 ? '+' : ''}{number(outcome.gained)} {plural(outcome.gained ?? 0, 'подписчик', 'подписчика', 'подписчиков')}</b>
            <span>{outcome.costPerSubscriber ? `${rubles(outcome.costPerSubscriber)} за подписчика` : 'цена подписчика не считается'} · CPM площадки {rubles(outcome.costPerThousand)}{outcome.days > 1 ? ` · за ${outcome.days} дн.` : ''}{!outcome.baselineKnown ? ' · без обычного прироста' : ''}</span>
          </>
          : <span className="placements-outcome-wait">
            {channel.id === 'none' ? 'Выберите канал — и покажем результат по срезам.' : outcome?.reason === 'pending' ? 'Ждём ночной срез после выхода.' : outcome?.reason === 'no-data' ? 'Нет истории канала: срезы ещё не накопились.' : 'Результат появится после первого среза.'}
          </span>}
      </div>}
      {item.lastPlacement && item.status !== 'published' && <p className="placements-card-last">
        Прошлое размещение {formatPlacementDate(item.lastPlacement.publishedAt)}: {item.lastPlacement.gained !== null ? `${item.lastPlacement.gained > 0 ? '+' : ''}${number(item.lastPlacement.gained)} подписчиков` : 'без данных'}{item.lastPlacement.costPerSubscriber ? ` · ${rubles(item.lastPlacement.costPerSubscriber)} за подписчика` : ''}
      </p>}
      <div className="placements-card-foot">
        {item.publishedAt ? <span className="placements-date"><CalendarDays size={11} aria-hidden="true" />{formatPlacementDate(item.publishedAt)}</span> : <span />}
        <div className="placements-card-actions" onClick={(event) => event.stopPropagation()}>
          <select className="placements-status" value={item.status} onChange={(event) => onStatus(item, event.target.value as ShortlistStatus)} aria-label={`Статус: ${item.name}`}>
            {statusOrder.map((status) => <option key={status} value={status}>{placementStatusLabels[status]}</option>)}
          </select>
          {item.status === 'published'
            ? <button type="button" className="placements-card-link" onClick={() => onRepeat(item)}><RefreshCw size={12} aria-hidden="true" />Повторить</button>
            : <a className="placements-card-link" href={item.messageUrl} target="_blank" rel="noreferrer" onClick={() => trackPlacementEvent('placement_open', 'message')}><MessageCircle size={12} aria-hidden="true" />Написать</a>}
          <button type="button" className="placements-card-remove" onClick={() => onRemove(item)} aria-label={`Убрать из кампании: ${item.name}`} title="Убрать из кампании"><Trash2 size={13} aria-hidden="true" /></button>
        </div>
      </div>
    </article>;
  };

  return <section className="placements-campaign">
    <div className="placements-campaign-head">
      <div><small>В кампании</small><b>{totals.live.length}</b><span>{totals.published.length ? `${totals.published.length} ${plural(totals.published.length, 'вышла', 'вышли', 'вышло')}` : 'ничего не вышло'}</span></div>
      <div>
        <small>Бюджет</small>
        <b>{totals.sum ? rubles(totals.sum) : '0 ₽'}</b>
        {editingBudget
          ? <input className="placements-budget-input" autoFocus value={budgetDraft} inputMode="numeric" placeholder="Бюджет"
            onChange={(event) => setBudgetDraft(event.target.value)} onBlur={saveBudget}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setEditingBudget(false); }} aria-label="Бюджет кампании" />
          : <span>{budget ? `из ${rubles(budget)}` : 'бюджет не задан'} <button type="button" className="placements-inline-button" onClick={startBudget} aria-label="Изменить бюджет"><Pencil size={10} aria-hidden="true" /></button></span>}
      </div>
      <div><small>Ожидаемые просмотры</small><b>{totals.views ? `~${number(totals.views)}` : '—'}</b><span>по площадкам с ценой</span></div>
      <div><small>Цена 1 000 просмотров</small><b>{totals.cpm ? rubles(totals.cpm) : '—'}</b><span>до размещения</span></div>
      <div className={resultCount && totals.gained > 0 ? 'is-good' : ''}>
        <small>Вышло</small>
        <b>{resultCount ? `${totals.gained > 0 ? '+' : ''}${number(totals.gained)} ${plural(totals.gained, 'подписчик', 'подписчика', 'подписчиков')}` : '—'}</b>
        <span>{resultCount && totals.costPerSubscriber ? `${rubles(totals.costPerSubscriber)} за подписчика` : channel.id === 'none' ? 'выберите канал' : totals.published.length ? 'ждём ночной срез' : 'появится после выхода'}</span>
      </div>
    </div>

    <div className="placements-board-cols">
      {columns.map((column) => {
        const list = items.filter((item) => column.statuses.includes(item.status));
        const sum = list.filter((item) => item.price != null).reduce((total, item) => total + (item.price ?? 0), 0);
        return <section className="placements-col" key={column.key}>
          <div className="placements-col-head"><b>{column.title} <span>{list.length}</span></b><span className="placements-col-sum">{sum ? rubles(sum) : ''}</span></div>
          {list.map(card)}
          {!list.length && <p className="placements-col-empty">{column.hint}</p>}
        </section>;
      })}
    </div>

    {declined.length > 0 && <div className="placements-declined">
      <button type="button" className="placements-declined-toggle" onClick={() => setShowDeclined(!showDeclined)} aria-expanded={showDeclined}>
        <Trash2 size={13} aria-hidden="true" />Отказы · {declined.length}
        <ArrowRight size={13} className={showDeclined ? 'is-open' : ''} aria-hidden="true" />
      </button>
      {showDeclined && <div className="placements-declined-list">
        {declined.map((item) => <div className="placements-declined-row" key={item.groupId}>
          <span>{item.name}</span>
          <button type="button" className="placements-inline-button" onClick={() => onStatus(item, 'new')}>Вернуть в работу</button>
        </div>)}
      </div>}
    </div>}

    <details className="placements-method placements-campaign-method">
      <summary>Как считается результат</summary>
      <p>Подписчики канала снимаются каждую ночь. Результат размещения — прирост за сутки после выхода за вычетом обычного дневного прироста за неделю до него. Если в тот же день вышли другие посты, результат будет завышен; это оценка, а не атрибуция. «Повторить» сохраняет прошлые цифры и возвращает площадку в «Новые».</p>
    </details>
  </section>;
}
