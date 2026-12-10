import { Check, ExternalLink, MessageCircle, Star, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PlacementChannel, PlacementRow, PlacementSample, ShortlistItem, ShortlistStatus } from '../api/types';
import { cpmOf, formatPlacementDate, moscowDateKey, number, placementStatusLabels, plural, rubles, todayMoscowKey } from '../utils/placements';
import { trackPlacementEvent } from '../utils/visit';

const statusOrder: ShortlistStatus[] = ['new', 'contacted', 'answered', 'agreed', 'published', 'declined'];
const sampleDate = (value: string) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '';
};

export function PlacementDrawer({ row, item, channel, onClose, onToggle, onPrice, onStatus, onNote, onPublishedAt, onRemove, onRepeat }: {
  row: PlacementRow | null;
  item: ShortlistItem | null;
  channel: PlacementChannel;
  onClose: () => void;
  onToggle: (row: PlacementRow) => void;
  onPrice: (row: PlacementRow | null, price: number | null) => void;
  onStatus: (item: ShortlistItem, status: ShortlistStatus) => void;
  onNote: (item: ShortlistItem, note: string) => void;
  onPublishedAt: (item: ShortlistItem, date: string) => void;
  onRemove: (item: ShortlistItem) => void;
  onRepeat: (item: ShortlistItem) => void;
}) {
  const name = row?.name ?? item?.name ?? '';
  const photo = row?.photo ?? item?.photo ?? null;
  const url = row?.url ?? item?.url ?? '';
  const members = row?.members ?? item?.members ?? 0;
  const views = row?.views ?? item?.views ?? null;
  const viewsLower = row?.viewsLower ?? item?.viewsLower ?? null;
  const viewsUpper = row?.viewsUpper ?? item?.viewsUpper ?? null;
  const viewsToSubscribers = row?.viewsToSubscribers ?? item?.viewsToSubscribers ?? null;
  const sellsAds = row?.sellsAds ?? item?.sellsAds ?? 'unknown';
  const reason = row?.reason ?? item?.reason ?? '';
  const advertisers = row?.advertisers ?? item?.advertisers ?? '';
  const samples: PlacementSample[] = row?.samples ?? item?.samples ?? [];
  const priceHint = row?.priceHint ?? item?.priceHint ?? null;
  const promoPosts = row?.promoPosts ?? item?.promoPosts ?? 0;
  const adsPerWeek = row?.adsPerWeek ?? item?.adsPerWeek ?? 0;
  const contacts = row?.contacts ?? item?.contacts ?? [];
  const messageUrl = row?.messageUrl ?? item?.messageUrl ?? '';
  const [priceDraft, setPriceDraft] = useState(item?.price != null ? String(item.price) : '');
  const [noteDraft, setNoteDraft] = useState(item?.note ?? '');
  const [noteSaved, setNoteSaved] = useState(false);

  useEffect(() => {
    setPriceDraft(item?.price != null ? String(item.price) : '');
    setNoteDraft(item?.note ?? '');
    setNoteSaved(false);
  }, [item?.groupId, item?.price, item?.note]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  const cpm = cpmOf(item?.price ?? null, views);
  const savePrice = () => {
    const raw = priceDraft.trim();
    if (!raw) { onPrice(row, null); return; }
    const value = Number(raw.replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) return;
    if (value !== (item?.price ?? null)) onPrice(row, Math.round(value));
  };
  const saveNote = () => {
    if (!item) return;
    setNoteSaved(true);
    if (noteDraft.trim() !== item.note) onNote(item, noteDraft.trim());
    window.setTimeout(() => setNoteSaved(false), 1500);
  };
  const outcome = item?.outcome ?? null;

  return <>
    <div className="placements-overlay" onClick={onClose} />
    <aside className="placements-drawer" role="dialog" aria-modal="true" aria-label={`Площадка ${name}`}>
      <header className="placements-drawer-head">
        {photo ? <img src={photo} alt="" /> : <span className="placements-avatar">VK</span>}
        <div>
          <b>{name}</b>
          <span className="placements-drawer-sub">
            {sellsAds !== 'unknown' && <span className={`placements-sells ${sellsAds}`}><span className="placements-dot" />{sellsAds === 'yes' ? 'Продаёт рекламу' : 'Похоже, продаёт'}</span>}
            <a href={url} target="_blank" rel="noreferrer" onClick={() => trackPlacementEvent('placement_open', `vk${row?.sizeMatch ? '_match' : ''}`)}>открыть сообщество <ExternalLink size={10} aria-hidden="true" /></a>
          </span>
        </div>
        <button type="button" className="placements-drawer-close" onClick={onClose} aria-label="Закрыть"><X size={18} /></button>
      </header>

      <div className="placements-drawer-body">
        <div className="placements-drawer-metrics">
          <div><b>{number(views)}</b><small>просмотров поста{viewsLower !== null ? ` · ${number(viewsLower)}–${number(viewsUpper ?? viewsLower)}` : ''}</small></div>
          <div><b>{number(members)}</b><small>подписчиков{viewsToSubscribers !== null ? ` · ${number(viewsToSubscribers, 1)}% просм.` : ''}</small></div>
          <div><b>{number(adsPerWeek, 1)}</b><small>рекламы в неделю</small></div>
        </div>

        {reason && <section><h4>Почему подходит</h4><p className="placements-drawer-text">{reason}</p></section>}

        {samples.length > 0 && <section><h4>Посты, по которым решали</h4>
          {samples.map((sample, index) => <div className="placements-sample" key={index}>
            <span>{sample.text}</span>
            <small>{sample.ad && <em>реклама</em>}{sampleDate(sample.date)}{sample.comments !== null ? ` · ${sample.comments} ${plural(sample.comments, 'комментарий', 'комментария', 'комментариев')}` : ''}</small>
          </div>)}
        </section>}

        <section><h4>Реклама и прайс</h4>
          <dl className="placements-drawer-kv">
            <div><dt>Рекламируются</dt><dd>{advertisers || 'Данных нет'}</dd></div>
            <div><dt>Продвижение пабликов</dt><dd>{promoPosts} {plural(promoPosts, 'пост', 'поста', 'постов')} за месяц</dd></div>
            <div><dt>Опубликованный прайс</dt><dd>{priceHint || 'Не опубликован — обычно цену называют в переписке'}</dd></div>
          </dl>
        </section>

        <section><h4>Цена и CPM</h4>
          <div className="placements-price-row">
            <label className="placements-field"><span>Цена размещения, ₽</span>
              <input value={priceDraft} inputMode="decimal" placeholder="Не записана" onChange={(event) => setPriceDraft(event.target.value)}
                onBlur={savePrice} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
            </label>
            <span className="placements-cpm-box"><small>CPM</small><b>{cpm ? rubles(cpm) : '—'}</b></span>
          </div>
          {item && item.priceHistory.length > 0 && <div className="placements-price-history">
            <span>История цен:</span>
            {item.priceHistory.slice(0, 5).map((entry) => <span key={`${entry.at}-${entry.price}`}>{new Date(entry.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} — {rubles(entry.price)}</span>)}
          </div>}
          {!item && <p className="placements-drawer-hint">Добавьте площадку в кампанию, чтобы цена, заметка и результат сохранялись.</p>}
        </section>

        {item && item.status === 'published' && <section><h4>Результат размещения</h4>
          {outcome?.ready
            ? <div className={`placements-outcome is-ready is-drawer${(outcome.gained ?? 0) < 0 ? ' is-negative' : ''}`}>
              <b>{outcome.gained !== null && outcome.gained > 0 ? '+' : ''}{number(outcome.gained)} {plural(outcome.gained ?? 0, 'подписчик', 'подписчика', 'подписчиков')}</b>
              <span>{outcome.costPerSubscriber ? `${rubles(outcome.costPerSubscriber)} за подписчика` : 'цена подписчика не считается'} · CPM площадки {rubles(outcome.costPerThousand)}{outcome.from && outcome.to ? ` · ${formatPlacementDate(outcome.from)} → ${formatPlacementDate(outcome.to)}` : ''}</span>
              <small>{outcome.baselineKnown ? `Обычный прирост ${number(outcome.baseline, 1)} ${plural(Math.round(outcome.baseline ?? 0), 'подписчик', 'подписчика', 'подписчиков')} в день уже вычтен.` : 'Обычного прироста в истории не нашлось: показан сырой прирост.'}</small>
            </div>
            : <p className="placements-drawer-text">{channel.id === 'none' ? 'Выберите канал кампании — и результат посчитается по его ночным срезам.' : outcome?.reason === 'pending' ? 'Ждём первый ночной срез после выхода. Обычно результат появляется утром следующего дня.' : outcome?.reason === 'no-data' ? 'У канала ещё нет истории в ночных срезах: результат появится, когда накопятся данные.' : 'Данных для результата пока нет.'}</p>}
          <label className="placements-field placements-date-field"><span>Дата выхода</span>
            <input type="date" value={item.publishedAt ? moscowDateKey(item.publishedAt) : ''} max={todayMoscowKey()} onChange={(event) => onPublishedAt(item, event.target.value)} />
          </label>
        </section>}

        {item && item.status !== 'published' && item.lastPlacement && <section><h4>Прошлое размещение</h4>
          <p className="placements-drawer-text">Вышло {formatPlacementDate(item.lastPlacement.publishedAt)}{item.lastPlacement.gained !== null ? `: ${item.lastPlacement.gained > 0 ? '+' : ''}${number(item.lastPlacement.gained)} подписчиков` : ': данных о результате нет'}{item.lastPlacement.costPerSubscriber ? `, ${rubles(item.lastPlacement.costPerSubscriber)} за подписчика` : ''}.</p>
          {item.status !== 'new' && <button type="button" className="placements-secondary" onClick={() => onRepeat(item)}>Повторить размещение</button>}
        </section>}

        {item && <section><h4>Переговоры</h4>
          <div className="placements-drawer-fields">
            <label className="placements-field"><span>Статус</span>
              <select value={item.status} onChange={(event) => onStatus(item, event.target.value as ShortlistStatus)}>
                {statusOrder.map((status) => <option key={status} value={status}>{placementStatusLabels[status]}</option>)}
              </select>
            </label>
            <label className="placements-field"><span>Заметка{noteSaved ? ' · сохранено' : ''}</span>
              <input value={noteDraft} maxLength={500} placeholder="Например: ответят завтра" onChange={(event) => setNoteDraft(event.target.value)} onBlur={saveNote} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
            </label>
          </div>
        </section>}

        <section><h4>Контакты</h4>
          <div className="placements-drawer-contacts">
            <a className="placements-primary" href={messageUrl} target="_blank" rel="noreferrer" onClick={() => trackPlacementEvent('placement_open', 'message')}><MessageCircle size={15} aria-hidden="true" />Написать администратору</a>
            {contacts.map((contact) => <a key={contact.url} className="placements-secondary" href={contact.url} target="_blank" rel="noreferrer" onClick={() => trackPlacementEvent('placement_open', 'contact')}>{contact.label}</a>)}
          </div>
          {!contacts.length && <p className="placements-drawer-hint">Контакты не указаны — уточните цену в сообщении сообществу.</p>}
        </section>
      </div>

      <footer className="placements-drawer-foot">
        {item
          ? <><span className="placements-drawer-saved"><Check size={16} aria-hidden="true" />В кампании · {placementStatusLabels[item.status]}</span><button type="button" className="placements-secondary" onClick={() => onRemove(item)}>Убрать</button></>
          : row ? <button type="button" className="placements-primary placements-drawer-wide" onClick={() => onToggle(row)}><Star size={15} aria-hidden="true" />Добавить в кампанию</button> : null}
      </footer>
    </aside>
  </>;
}
