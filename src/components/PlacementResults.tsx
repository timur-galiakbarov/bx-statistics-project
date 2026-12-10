import { Check, ExternalLink, Lock, MessageCircle, Star } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PlacementChannel, PlacementLockedRow, PlacementRow, PlacementSearchResult, ShortlistItem } from '../api/types';
import { campaignTotals, channelRatio, compact, cpmOf, isOpenRow, number, placementStatusLabels, plural, rubles } from '../utils/placements';
import { trackPlacementEvent } from '../utils/visit';

type SizeKey = 'all' | 'match' | 'small' | 'medium' | 'large';
type SortKey = 'fit' | 'views' | 'members' | 'cpm';

const sizes: Array<{ key: Exclude<SizeKey, 'all'>; label: string; test: (members: number) => boolean }> = [
  { key: 'small', label: 'до 50 тыс.', test: (members) => members < 50_000 },
  { key: 'medium', label: '50–500 тыс.', test: (members) => members >= 50_000 && members < 500_000 },
  { key: 'large', label: 'больше 500 тыс.', test: (members) => members >= 500_000 }
];

export function PlacementResults({ result, channel, items, budget, onToggle, onPrice, onOpen, onEdit, onOpenCampaign }: {
  result: PlacementSearchResult;
  channel: PlacementChannel;
  items: ShortlistItem[];
  budget: number | null;
  onToggle: (row: PlacementRow) => void;
  onPrice: (row: PlacementRow, price: number | null) => void;
  onOpen: (row: PlacementRow) => void;
  onEdit: () => void;
  onOpenCampaign: () => void;
}) {
  const saved = useMemo(() => new Map(items.map((item) => [item.groupId, item])), [items]);
  const matchCount = result.sizeRange ? result.rows.filter((row) => row.members >= result.sizeRange!.min && row.members <= result.sizeRange!.max).length : 0;
  const [size, setSize] = useState<SizeKey>(matchCount ? 'match' : 'all');
  const [sort, setSort] = useState<SortKey>('fit');
  const [sellsOnly, setSellsOnly] = useState(false);
  const [editingPrice, setEditingPrice] = useState<number | null>(null);
  const [priceDraft, setPriceDraft] = useState('');
  const priceInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSize(matchCount ? 'match' : 'all');
    setSort('fit');
    setSellsOnly(false);
    setEditingPrice(null);
  }, [result, matchCount]);
  useEffect(() => { if (editingPrice !== null) priceInput.current?.focus(); }, [editingPrice]);

  const totals = campaignTotals(items);
  const ownMembers = channel.members || (result.ownGroup && String(result.ownGroup.id) === channel.id ? result.ownGroup.members : 0);
  const matchesSize = (row: PlacementRow | PlacementLockedRow, key: SizeKey) => key === 'all' || (key === 'match'
    ? Boolean(result.sizeRange && row.members >= result.sizeRange.min && row.members <= result.sizeRange.max)
    : Boolean(sizes.find((item) => item.key === key)?.test(row.members)));
  const cpmFor = (row: PlacementRow | PlacementLockedRow) => isOpenRow(row) ? cpmOf(saved.get(row.id)?.price ?? null, row.views) : null;

  const filtered = result.rows
    .filter((row) => matchesSize(row, size))
    .filter((row) => !sellsOnly || (isOpenRow(row) && row.sellsAds !== 'unknown'));
  const rows = sort === 'fit' ? filtered : [...filtered].sort((left, right) => {
    if (!isOpenRow(left)) return 1;
    if (!isOpenRow(right)) return -1;
    if (sort === 'members') return right.members - left.members;
    if (sort === 'views') return (right.views ?? -1) - (left.views ?? -1);
    return (cpmFor(right) ?? -1) - (cpmFor(left) ?? -1);
  });

  const topicRows = rows.filter((row) => row.kind === 'topic');
  const cityRows = rows.filter((row) => row.kind === 'city');
  const lockedCount = result.rows.filter((row) => row.locked).length;
  const openRows = result.rows.filter(isOpenRow);
  const yes = openRows.filter((row) => row.sellsAds === 'yes').length;
  const likely = openRows.filter((row) => row.sellsAds === 'likely').length;
  const sellsCount = openRows.filter((row) => row.sellsAds !== 'unknown').length;
  const resetFilters = () => { setSize('all'); setSellsOnly(false); };

  const startPrice = (row: PlacementRow) => {
    setEditingPrice(row.id);
    setPriceDraft(saved.get(row.id)?.price != null ? String(saved.get(row.id)!.price) : '');
  };
  const savePrice = (row: PlacementRow) => {
    const raw = priceDraft.trim();
    setEditingPrice(null);
    if (!raw) { onPrice(row, null); return; }
    const value = Number(raw.replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) return;
    if (value !== (saved.get(row.id)?.price ?? null)) onPrice(row, Math.round(value));
  };

  // Счётчики чипов учитывают включённый фильтр продажи рекламы — как и сам список.
  const countBy = (test: (row: PlacementLockedRow | PlacementRow) => boolean) => result.rows.filter((row) => test(row) && (!sellsOnly || (isOpenRow(row) && row.sellsAds !== 'unknown'))).length;
  const sizeOptions: Array<{ key: SizeKey; label: string; count: number }> = [
    { key: 'all', label: 'Все', count: countBy(() => true) },
    ...(result.sizeRange ? [{ key: 'match' as const, label: 'Рядом с вашей', count: countBy((row) => row.members >= result.sizeRange!.min && row.members <= result.sizeRange!.max) }] : []),
    ...sizes.map((item) => ({ key: item.key as SizeKey, label: item.label, count: countBy((row) => item.test(row.members)) }))
  ];

  const renderRow = (row: PlacementRow | PlacementLockedRow) => {
    const item = saved.get(row.id);
    if (!isOpenRow(row)) {
      return <div className="placements-row is-locked" key={row.id}>
        <span />
        <div className="placements-name">
          {row.photo ? <img src={row.photo} alt="" loading="lazy" /> : <span className="placements-avatar">VK</span>}
          <span className="placements-name-body">
            <span className="placements-name-line"><b>{row.name}</b><a href={row.url} target="_blank" rel="noreferrer" aria-label="Открыть сообщество"><ExternalLink size={11} /></a></span>
            <span className="placements-meta">{number(row.members)} подписчиков · подробности с тарифом</span>
          </span>
        </div>
        <div className="placements-cell placements-cell-lock"><Lock size={14} aria-hidden="true" /><span>С тарифом</span></div>
      </div>;
    }
    const cpm = cpmOf(item?.price ?? null, row.views);
    const ratio = channelRatio(row.members, ownMembers);
    return <div className={`placements-row${item ? ' is-in' : ''}`} key={row.id}>
      <input className="placements-check" type="checkbox" checked={Boolean(item)} onChange={() => onToggle(row)}
        aria-label={`${item ? 'Убрать из кампании' : 'Добавить в кампанию'}: ${row.name}`} />
      <div className="placements-name" role="button" tabIndex={0} onClick={() => onOpen(row)}
        onKeyDown={(event) => { if (event.target !== event.currentTarget) return; if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(row); } }}
        aria-label={`Подробнее: ${row.name}`}>
        {row.photo ? <img src={row.photo} alt="" loading="lazy" /> : <span className="placements-avatar">VK</span>}
        <span className="placements-name-body">
          <span className="placements-name-line">
            <b>{row.name}</b>
            {ratio && <span className="placements-ratio">{ratio}</span>}
            <a href={row.url} target="_blank" rel="noreferrer" aria-label="Открыть сообщество" onClick={(event) => { event.stopPropagation(); trackPlacementEvent('placement_open', `vk${row.sizeMatch ? '_match' : ''}`); }}><ExternalLink size={11} /></a>
          </span>
          <span className="placements-meta">
            {row.dead
              ? <span className="placements-dead-note">{row.silent ? 'Нет постов за 30 дней' : 'Мало просмотров'}</span>
              : <span className={`placements-sells ${row.sellsAds}`}><span className="placements-dot" />{row.sellsAds === 'yes' ? 'Продаёт рекламу' : 'Похоже, продаёт'}</span>}
            {ratio && <span className="placements-ratio is-mobile">{ratio}</span>}
            {item && item.status !== 'new' && <span className="placements-status is-inline">{placementStatusLabels[item.status]}</span>}
            <span className="placements-reason">{row.reason}</span>
          </span>
        </span>
      </div>
      <div className="placements-cell placements-cell-views"><b>{number(row.views)}</b><small>{row.viewsLower !== null ? `${compact(row.viewsLower)}–${compact(row.viewsUpper ?? row.viewsLower)}` : row.viewsEarly ? 'по старым постам' : 'типичный пост'}</small></div>
      <div className="placements-cell placements-cell-subs"><b>{number(row.members)}</b><small>{row.viewsToSubscribers === null ? 'просмотров нет' : `${number(row.viewsToSubscribers, 1)}% просм.`}</small></div>
      <div className="placements-cell placements-cell-ads"><b>{number(row.adsPerWeek, 1)}</b><small>{row.complete ? 'с маркировкой' : 'по 100 постам'}</small></div>
      <div className="placements-cell placements-cell-price">
        {editingPrice === row.id
          ? <input ref={priceInput} className="placements-price-input" value={priceDraft} inputMode="decimal" placeholder="0"
            onChange={(event) => setPriceDraft(event.target.value)} onBlur={() => savePrice(row)}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setEditingPrice(null); }} aria-label={`Цена размещения: ${row.name}`} />
          : item?.price != null
            ? <button type="button" className="placements-price-value" onClick={() => startPrice(row)} title="Изменить цену">{rubles(item.price)}</button>
            : <button type="button" className="placements-price-empty" onClick={() => startPrice(row)}>＋ цена</button>}
      </div>
      <div className="placements-cell placements-cell-cpm"><b>{cpm ? rubles(cpm) : '—'}</b></div>
      <div className="placements-act">
        <a className="placements-write" href={row.messageUrl} target="_blank" rel="noreferrer" title="Написать администратору во ВКонтакте"
          onClick={() => trackPlacementEvent('placement_open', `message${row.sizeMatch ? '_match' : ''}`)}><MessageCircle size={14} aria-hidden="true" /><span>Написать</span></a>
      </div>
    </div>;
  };

  const budgetPct = budget && totals.sum ? Math.min(100, Math.round(totals.sum / budget * 100)) : 0;
  const overBudget = Boolean(budget && totals.sum > budget);

  return <section className="placements-results">
    <div className="placements-result-head">
      <div>
        <h2>{rows.length} {plural(rows.length, 'площадка', 'площадки', 'площадок')}{rows.length !== result.rows.length && <small> из {result.rows.length}</small>}</h2>
        <p>Из {result.candidates} сообществ. {yes} продают рекламу открыто{likely > 0 ? `, ещё ${likely} — похоже, продают` : ''}. Просмотры — медиана последних постов.</p>
      </div>
      <span className="placements-stamp">Обновлено {new Date(result.loadedAt).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</span>
    </div>

    <div className="placements-toolbar" role="group" aria-label="Фильтры площадок">
      {sizeOptions.map((option) => <button key={option.key} type="button" className="placements-chip" aria-pressed={size === option.key}
        disabled={option.key === 'match' && matchCount === 0}
        onClick={() => { setSize(option.key); if (option.key !== 'all' && option.key !== 'match') trackPlacementEvent('placement_filter', option.key); }}>
        {option.label} <small>{option.count}</small>
      </button>)}
      <button type="button" className="placements-chip placements-chip-check" aria-pressed={sellsOnly}
        onClick={() => { setSellsOnly(!sellsOnly); if (!sellsOnly) trackPlacementEvent('placement_filter', 'sells'); }}>
        <span className="placements-chip-box"><Check size={10} aria-hidden="true" /></span>Продают рекламу <small>{sellsCount}</small>
      </button>
      <label className="placements-sort">Сортировать
        <select value={sort} onChange={(event) => setSort(event.target.value as SortKey)}>
          <option value="fit">по соответствию</option>
          <option value="views">по просмотрам</option>
          <option value="cpm">по цене 1 000 просмотров</option>
          <option value="members">по подписчикам</option>
        </select>
      </label>
    </div>

    <div className="placements-board">
      <div className="placements-thead" aria-hidden="true">
        <span /><span>Сообщество</span><span>Просмотры поста</span><span>Подписчики</span><span>Реклама/нед.</span><span>Цена</span><span>CPM</span><span />
      </div>
      {topicRows.length > 0 && <section aria-label="Тематические сообщества">
        {cityRows.length > 0 && <h3 className="placements-group">Тематические сообщества <span>{topicRows.length}</span></h3>}
        {topicRows.map(renderRow)}
      </section>}
      {cityRows.length > 0 && <section aria-label="Городские сообщества">
        <h3 className="placements-group">Городские сообщества <span>{cityRows.length}</span></h3>
        {cityRows.map(renderRow)}
      </section>}
      {rows.length === 0 && <div className="placements-no-results">
        <h3>{result.rows.length ? 'Нет площадок с такими условиями' : 'Подходящих площадок не нашлось'}</h3>
        <p>{result.rows.length ? `В подборе ${result.rows.length} ${plural(result.rows.length, 'площадка', 'площадки', 'площадок')}. Попробуйте другой размер или уберите ограничение по продаже рекламы.` : 'Уточните описание продукта и аудитории или измените город.'}</p>
        <button type="button" className="placements-secondary" onClick={result.rows.length ? resetFilters : onEdit}>{result.rows.length ? `Показать все ${result.rows.length}` : 'Изменить запрос'}</button>
      </div>}
    </div>

    {lockedCount > 0 && <div className="placements-paywall">
      <Lock size={16} aria-hidden="true" />
      <span>Просмотры и подробности ещё {lockedCount} {plural(lockedCount, 'площадки', 'площадок', 'площадок')} доступны с тарифом.</span>
      <Link className="placements-secondary" to="/payment" onClick={() => trackPlacementEvent('placement_paywall_click', 'rows')}>Посмотреть тарифы</Link>
    </div>}

    <div className="placements-footnote">
      <span>Отобрано из {result.candidates} сообществ. Данные обновлены {new Date(result.loadedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}.</span>
      <details className="placements-method">
        <summary>О подборе и данных</summary>
        {result.audience && <p><b>Аудитория:</b> {result.audience}</p>}
        {result.ownGroup && <p>В канале подбора {number(result.ownGroup.members)} подписчиков{result.ownGroup.views !== null ? `, типичный пост набирает ${number(result.ownGroup.views)} просмотров` : ''}.{result.ownGroup.closed ? ' Группа закрытая: подбор по названию и описанию.' : ''}</p>}
        <p>AI читает описание и канал: бизнес это или сообщество, нужен ли город, кто аудитория и какие сообщества искать. Ищем поиском VK, AI отсеивает страницы компаний и конкурентов, затем читает последние посты лучших сообществ и объясняет, подходит ли площадка и кто там рекламируется.</p>
        <p>«Продаёт рекламу» — за месяц были маркированные рекламные посты или хотя бы два поста с продвижением других сообществ. «Похоже, продаёт» — рекламы не видно, но о ней говорят контакты или описание. Прайс берём из описания и закреплённого поста, если он там есть.</p>
        <p>Просмотры поста — медиана последних постов старше трёх дней, разброс — от 25-го до 75-го процентиля. «Мало просмотров» — меньше 100 или меньше 0,3% подписчиков. Рекламу видим только маркированную, поэтому цифра — нижняя оценка. В карточке площадки — посты, по которым решали. Сообщества из кампании Socstat отслеживает каждую ночь.</p>
        {result.queries.length > 0 && <p>Запросы AI: {result.queries.join(', ')}.</p>}
      </details>
    </div>

    {items.length > 0 && <div className="placements-selectbar" role="status" aria-live="polite">
      <div className="placements-selectbar-inner">
      <div className="placements-selection">
        <span className="placements-selection-count"><b>В кампании {items.length}</b><small>{totals.priced.length ? `${totals.priced.length} с ценой` : 'цены ещё не записаны'}</small></span>
        <span className={`placements-budget${overBudget ? ' is-over' : ''}`}>
          <b>{totals.sum ? rubles(totals.sum) : '0 ₽'}</b>
          <small>{budget ? `из ${rubles(budget)}` : 'без бюджета'}</small>
          {budget ? <span className="placements-budget-track"><i style={{ width: `${budgetPct}%` }} /></span> : null}
        </span>
        <span className="placements-metric"><small>Просмотры</small><b>{totals.views ? `~${number(totals.views)}` : '—'}</b></span>
        <span className="placements-metric"><small>CPM</small><b>{totals.cpm ? rubles(totals.cpm) : '—'}</b></span>
      </div>
      <div className="placements-selection-actions">
        <button type="button" className="placements-primary" onClick={onOpenCampaign}><Star size={15} aria-hidden="true" />Открыть кампанию</button>
      </div>
      </div>
    </div>}
  </section>;
}
