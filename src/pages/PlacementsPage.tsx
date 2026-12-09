import { Check, ExternalLink, Lock, Megaphone, MessageCircle, MapPin, Search, Sparkles, Star, Users, X } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, apiDelete, apiGet, apiPost } from '../api/client';
import type { PlacementCity, PlacementKind, PlacementLockedRow, PlacementRow, PlacementSearchResult, PlacementUsage, SavedGroup, ShortlistItem, VkGroup, VkListResponse } from '../api/types';
import { PlacementShortlist } from '../components/PlacementShortlist';
import { trackPlacementEvent } from '../utils/visit';

type Tab = 'search' | 'shortlist';
type SortKey = 'fit' | 'members' | 'views' | 'ratio';
type SizeKey = 'all' | 'match' | 'small' | 'medium' | 'large';
type OwnChoice = { id: string; name: string; photo?: string; members?: number | null; managed?: boolean };

const sizes: Array<{ key: Exclude<SizeKey, 'all'>; label: string; test: (members: number) => boolean }> = [
  { key: 'small', label: 'до 50 тыс.', test: (members) => members < 50_000 },
  { key: 'medium', label: '50–500 тыс.', test: (members) => members >= 50_000 && members < 500_000 },
  { key: 'large', label: 'больше 500 тыс.', test: (members) => members >= 500_000 }
];
// The search takes about a minute; the steps follow its usual timing, the server does not report progress.
const loadingSteps: Array<{ after: number; text: string }> = [
  { after: 0, text: 'AI разбирает задачу и вашу аудиторию' },
  { after: 4, text: 'Ищем сообщества во ВКонтакте по подсказкам AI' },
  { after: 25, text: 'AI отбирает подходящие площадки' },
  { after: 32, text: 'AI читает посты и оценивает площадки' },
  { after: 75, text: 'Почти готово' }
];
const examples = ['Шиномонтаж в Уфе, клиенты — автомобилисты', 'Группа про Nintendo Switch', 'Онлайн-школа английского для взрослых'];
const OWN_CHIPS_SHOWN = 6;

const number = (value: number | null, digits = 0) => value === null ? '—' : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value);
// 7 761 → «7,8 тыс.», 1 250 000 → «1,3 млн»: for ranges and chips, where exact numbers only get in the way.
const compact = (value: number) => value >= 1_000_000 ? `${number(value / 1_000_000, 1)} млн` : value >= 1_000 ? `${number(value / 1_000, value < 10_000 ? 1 : 0)} тыс.` : number(value);

function plural(value: number, one: string, few: string, many: string) {
  const mod10 = value % 10;
  const mod100 = value % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const isOpen = (row: PlacementRow | PlacementLockedRow): row is PlacementRow => !row.locked;

export function PlacementsPage({ groups }: { groups: SavedGroup[] }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = searchParams.get('tab') === 'shortlist' ? 'shortlist' : 'search';
  // Primitive values: switching the tab changes the URL but must not start the search again.
  const requestedBrief = searchParams.get('brief') ?? '';
  const requestedCityId = searchParams.get('cityId') ?? '';
  const requestedCity = searchParams.get('city') ?? '';
  const requestedGroupId = searchParams.get('groupId') ?? '';
  const requestedGroup = searchParams.get('group') ?? '';
  const [isEditing, setIsEditing] = useState(false);
  const [brief, setBrief] = useState(requestedBrief);
  const [own, setOwn] = useState<OwnChoice | null>(requestedGroupId ? { id: requestedGroupId, name: requestedGroup || `club${requestedGroupId}` } : null);
  const [adminGroups, setAdminGroups] = useState<VkGroup[] | null>(null);
  const [showAllOwn, setShowAllOwn] = useState(false);
  const [cityQuery, setCityQuery] = useState(requestedCity);
  const [city, setCity] = useState<{ id: string; title: string } | null>(requestedCityId ? { id: requestedCityId, title: requestedCity } : null);
  const [suggestions, setSuggestions] = useState<PlacementCity[]>([]);
  const [result, setResult] = useState<PlacementSearchResult | null>(null);
  const [usage, setUsage] = useState<PlacementUsage | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('');
  const [limitReached, setLimitReached] = useState(false);
  const suggestTimer = useRef<number>();
  const briefInput = useRef<HTMLTextAreaElement>(null);
  const [shortlist, setShortlist] = useState<ShortlistItem[]>([]);

  useEffect(() => {
    apiGet<PlacementUsage>('/api/placements/usage').then(setUsage).catch(() => undefined);
    apiGet<ShortlistItem[]>('/api/placements/shortlist').then(setShortlist).catch(() => undefined);
    // Communities the user administers: the first candidates for «advertise my group».
    apiGet<VkListResponse<VkGroup>>('/api/vk/groups/subscriptions')
      .then((data) => setAdminGroups(data.items.filter((group) => Boolean(group.is_admin))))
      .catch(() => setAdminGroups([]));
  }, []);

  const shortlisted = useMemo(() => new Set(shortlist.map((item) => item.groupId)), [shortlist]);
  const toggleShortlist = (row: PlacementRow) => {
    if (shortlisted.has(row.id)) {
      setShortlist((items) => items.filter((item) => item.groupId !== row.id));
      apiDelete(`/api/placements/shortlist/${row.id}`).catch(() => setMessage('Не удалось убрать площадку из подборки. Обновите страницу.'));
      return;
    }
    const task = result?.ownGroup ? result.ownGroup.name : result?.brief ?? '';
    apiPost<ShortlistItem>('/api/placements/shortlist', { groupId: row.id, name: row.name, url: row.url, photo: row.photo, members: row.members, views: row.views, viewsToSubscribers: row.viewsToSubscribers, sellsAds: row.sellsAds, contacts: row.contacts, task })
      .then((item) => setShortlist((items) => [item, ...items.filter((existing) => existing.groupId !== item.groupId)]))
      .catch((error) => setMessage(error instanceof ApiError ? error.message : 'Не удалось добавить площадку в подборку.'));
  };

  // The search is driven by the URL, so a reload or a shared link opens the same selection.
  useEffect(() => {
    if (!requestedBrief && !requestedGroupId) return;
    let active = true;
    setIsLoading(true);
    setElapsed(0);
    setMessage('');
    setLimitReached(false);
    const startedAt = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    const params = new URLSearchParams({ brief: requestedBrief, ...(requestedCityId ? { cityId: requestedCityId } : {}), ...(requestedGroupId ? { groupId: requestedGroupId } : {}) });
    apiGet<PlacementSearchResult>(`/api/placements/search?${params}`)
      .then((data) => { if (active) { setResult(data); setUsage(data.usage); setIsEditing(false); } })
      .catch((error) => {
        if (!active) return;
        setResult(null);
        setLimitReached(error instanceof ApiError && error.status === 429);
        setMessage(error instanceof ApiError ? error.message : 'Не удалось подобрать площадки. Повторите позже.');
      })
      .finally(() => { if (active) setIsLoading(false); window.clearInterval(timer); });
    return () => { active = false; window.clearInterval(timer); };
  }, [requestedBrief, requestedCityId, requestedGroupId]);

  const changeTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'shortlist') params.set('tab', 'shortlist');
    else params.delete('tab');
    setSearchParams(params, { replace: true });
  };

  const changeCity = (value: string) => {
    setCityQuery(value);
    setCity(null);
    window.clearTimeout(suggestTimer.current);
    if (value.trim().length < 2) return setSuggestions([]);
    suggestTimer.current = window.setTimeout(() => {
      apiGet<PlacementCity[]>(`/api/placements/cities?${new URLSearchParams({ q: value.trim() })}`).then(setSuggestions).catch(() => setSuggestions([]));
    }, 300);
  };

  const chooseCity = (item: PlacementCity) => {
    setCity({ id: String(item.id), title: item.title });
    setCityQuery(item.title);
    setSuggestions([]);
  };

  const clearCity = () => {
    setCity(null);
    setCityQuery('');
    setSuggestions([]);
  };

  const chooseOwn = (choice: OwnChoice) => {
    setOwn(choice);
    setBrief('');
    briefInput.current?.focus();
  };

  // The same community can be both administered and tracked: one chip per id, administered first.
  const ownOptions: OwnChoice[] = [...new Map<string, OwnChoice>([
    ...groups
      .filter((group) => group.platform === 'vk' && /^\d+$/.test(group.vkGroupId || group.externalId))
      .map((group): OwnChoice => ({ id: group.vkGroupId || group.externalId, name: group.name, photo: group.photo, members: group.membersCount ?? group.followersCount ?? null })),
    ...(adminGroups ?? []).map((group): OwnChoice => ({ id: String(group.id), name: group.name, photo: group.photo_100 ?? group.photo_50, members: group.members_count ?? null, managed: true }))
  ].map((item) => [item.id, item] as const)).values()].sort((left, right) => Number(Boolean(right.managed)) - Number(Boolean(left.managed)));
  const shownOwn = showAllOwn ? ownOptions : ownOptions.slice(0, OWN_CHIPS_SHOWN);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = brief.trim();
    if (!own && value.length < 3) return setMessage('Опишите, что рекламируете, или выберите свою группу.');
    if (cityQuery.trim() && !city) return setMessage('Выберите город из подсказок или очистите поле.');
    setSearchParams({ brief: value, ...(city ? { cityId: city.id, city: city.title } : {}), ...(own ? { groupId: own.id, group: own.name } : {}) });
  };

  const step = [...loadingSteps].reverse().find((item) => elapsed >= item.after)!;

  return <section className="page-grid analytics-page placements-page">
    <nav className="span-2 placements-tabs" aria-label="Площадки для рекламы">
      <button type="button" className={tab === 'search' ? 'is-active' : ''} aria-current={tab === 'search' ? 'page' : undefined} onClick={() => changeTab('search')}><Search size={16} aria-hidden="true" />Поиск площадок</button>
      <button type="button" className={tab === 'shortlist' ? 'is-active' : ''} aria-current={tab === 'shortlist' ? 'page' : undefined} onClick={() => changeTab('shortlist')}><Star size={16} aria-hidden="true" />Моя подборка <span>{shortlist.length}</span></button>
    </nav>

    {tab === 'shortlist' && (shortlist.length
      ? <PlacementShortlist items={shortlist} onChange={setShortlist} />
      : <section className="panel span-2 placements-empty">
        <Star size={22} aria-hidden="true" />
        <div>
          <strong>Подборка пока пустая</strong>
          <span>Сохраняйте подходящие площадки в подборе — здесь можно будет вести переговоры, записывать цены и считать бюджет.</span>
        </div>
        <button type="button" className="analytics-landing-access-button" onClick={() => changeTab('search')}>Перейти к подбору</button>
      </section>)}

    {tab === 'search' && <>
      <section className="span-2 placements-workspace" hidden={Boolean(result && !isEditing && !isLoading)}>
        <header className="placements-intro">
          <div>
            <h2>{result ? 'Изменить запрос' : 'Что будем рекламировать?'}</h2>
            <p>{result ? 'Обновите описание, группу или город.' : 'Выберите свою группу или опишите продукт. Найдём сообщества ВКонтакте для размещения рекламы.'}</p>
          </div>
          {result && !isLoading && <button className="placements-secondary" type="button" onClick={() => setIsEditing(!isEditing)} aria-expanded={isEditing} aria-controls="placements-brief-form">Отмена</button>}
        </header>
        <div id="placements-brief-form" hidden={Boolean(result && !isEditing && !isLoading)}>
          <form className="placements-brief-form" onSubmit={submit}>
            <div className="placements-brief-main">
              <label htmlFor="placement-brief">{own ? 'Пожелания к подбору' : 'Что вы рекламируете?'}</label>
              {own && <span className="placements-own-tag">
                {own.photo ? <img src={own.photo} alt="" /> : <Users size={16} aria-hidden="true" />}
                <b>{own.name}</b>
                <button type="button" onClick={() => setOwn(null)} aria-label="Убрать свою группу"><X size={14} /></button>
              </span>}
              <textarea id="placement-brief" ref={briefInput} value={brief} onChange={(event) => setBrief(event.target.value)} maxLength={300} rows={3}
                placeholder={own ? 'Например: небольшие сообщества, аудитория старше 25 лет. Можно оставить пустым.' : 'Расскажите о продукте и клиентах или вставьте ссылку на свою группу ВК'} />
              {!own && <div className="placements-examples"><span>Например:</span>{examples.map((item) => <button key={item} type="button" onClick={() => { setBrief(item); briefInput.current?.focus(); }}>{item}</button>)}</div>}
            </div>
            <div className="placements-brief-side">
              <label htmlFor="placement-city"><MapPin size={16} aria-hidden="true" /> Город</label>
              <div className="placements-city-input">
                <input id="placement-city" value={cityQuery} onChange={(event) => changeCity(event.target.value)} placeholder="Вся Россия" autoComplete="off" role="combobox" aria-expanded={suggestions.length > 0} aria-controls="placement-city-list" aria-autocomplete="list" />
                {cityQuery && <button type="button" onClick={clearCity} aria-label="Очистить город"><X size={14} /></button>}
                {suggestions.length > 0 && <ul className="placements-suggestions" id="placement-city-list" role="listbox">
                  {suggestions.map((item) => <li key={item.id} role="option" aria-selected={city?.id === String(item.id)}>
                    <button type="button" onClick={() => chooseCity(item)}><b>{item.title}</b>{(item.area || item.region) && <small>{[item.area, item.region].filter(Boolean).join(', ')}</small>}</button>
                  </li>)}
                </ul>}
              </div>
              <p>Укажите для местного бизнеса. Если оставить пустым, попробуем определить по описанию.</p>
              <button className="placements-primary" disabled={isLoading} type="submit"><Search size={18} aria-hidden="true" />{isLoading ? 'Подбираем площадки…' : 'Найти площадки'}</button>
              <span className="placements-time">Подбор с AI занимает около минуты</span>
            </div>
          </form>
          <div className="placements-own-list">
            <span className="placements-own-label"><Users size={16} aria-hidden="true" /> Или выберите свою группу</span>
            {ownOptions.length > 0 ? <div className="placements-own-options">
              {shownOwn.map((item) => <button className={`placements-own-choice${own?.id === item.id ? ' is-selected' : ''}`} key={item.id} type="button" onClick={() => chooseOwn(item)} aria-pressed={own?.id === item.id}>
                {item.photo ? <img alt="" src={item.photo} /> : <Users size={18} aria-hidden="true" />}
                <span>{item.name}{item.members ? <small>{compact(item.members)} подписчиков</small> : null}</span>
              </button>)}
              {ownOptions.length > OWN_CHIPS_SHOWN && <button className="placements-secondary" type="button" onClick={() => setShowAllOwn(!showAllOwn)}>{showAllOwn ? 'Свернуть список' : `Ещё ${ownOptions.length - OWN_CHIPS_SHOWN}`}</button>}
            </div> : <p>{adminGroups === null ? 'Загружаем ваши сообщества…' : 'Нет группы в списке? Вставьте ссылку на неё в описание выше.'}</p>}
          </div>
          {usage && <p className="placements-usage">Использовано сегодня: {Math.min(usage.used, usage.limit)} из {usage.limit}. Повтор того же запроса не тратит подбор.{!usage.paid && ` Без тарифа открыты подробности первых ${usage.freeRows} площадок.`}</p>}
        </div>

      </section>

        {message && <div className="span-2 placements-notice" role="alert">{message}
          {limitReached && usage && !usage.paid && <> <Link to="/account" onClick={() => trackPlacementEvent('placement_paywall_click', 'limit')}>Посмотреть тарифы</Link></>}
        </div>}

      {isLoading && <div className="panel span-2 analytics-loading" aria-live="polite" role="status"><div><strong><Sparkles size={16} aria-hidden="true" /> {step.text}</strong><span>Обычно подбор занимает около минуты · {elapsed} сек.</span></div><div className="analytics-loading-progress" role="progressbar" aria-label="Загрузка"><span /></div></div>}

      {!isLoading && result && <PlacementsReport result={result} shortlisted={shortlisted} onToggle={toggleShortlist} shortlistCount={shortlist.length} onOpenShortlist={() => changeTab('shortlist')} onEditRequest={() => { setIsEditing(true); window.requestAnimationFrame(() => briefInput.current?.focus()); }} />}
    </>}
  </section>;
}

function PlacementsReport({ result, shortlisted, onToggle, shortlistCount, onOpenShortlist, onEditRequest }: {
  result: PlacementSearchResult;
  shortlisted: Set<number>;
  onToggle: (row: PlacementRow) => void;
  shortlistCount: number;
  onOpenShortlist: () => void;
  onEditRequest: () => void;
}) {
  // Не включаем автоматически фильтр, который скроет всю найденную выдачу.
  const matchCount = result.sizeRange ? result.rows.filter((row) => row.members >= result.sizeRange!.min && row.members <= result.sizeRange!.max).length : 0;
  const [size, setSize] = useState<SizeKey>(matchCount ? 'match' : 'all');
  const [sort, setSort] = useState<SortKey>('fit');
  const [sellsOnly, setSellsOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(() => window.matchMedia('(min-width: 1101px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1101px)');
    const update = () => setFiltersOpen(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    setSize(matchCount ? 'match' : 'all');
    setSort('fit');
    setSellsOnly(false);
  }, [result, matchCount]);

  const matchesSize = (row: PlacementRow | PlacementLockedRow, key: SizeKey) => key === 'all' || (key === 'match'
    ? Boolean(result.sizeRange && row.members >= result.sizeRange.min && row.members <= result.sizeRange.max)
    : Boolean(sizes.find((item) => item.key === key)?.test(row.members)));
  const rowsOf = (kind: PlacementKind) => {
    const filtered = result.rows.filter((row) => row.kind === kind && matchesSize(row, size) && (!sellsOnly || (isOpen(row) && row.sellsAds !== 'unknown')));
    if (sort === 'fit') return filtered;
    const value = (row: PlacementRow | PlacementLockedRow) => !isOpen(row) ? -Infinity
      : sort === 'members' ? row.members : sort === 'views' ? row.views ?? -1 : row.viewsToSubscribers ?? -1;
    return [...filtered].sort((left, right) => sort === 'members' ? right.members - left.members : value(right) - value(left));
  };
  const topicRows = rowsOf('topic');
  const cityRows = rowsOf('city');
  const visibleCount = topicRows.length + cityRows.length;
  const lockedCount = result.rows.filter((row) => row.locked).length;
  const resetFilters = () => { setSize('all'); setSellsOnly(false); };
  const ownMembers = result.ownGroup?.members ?? 0;
  const times = (members: number) => {
    if (!ownMembers) return null;
    const ratio = members / ownMembers;
    return ratio >= 1.5 ? `в ${number(ratio, ratio < 10 ? 1 : 0)} раза больше вашей` : ratio <= 0.67 ? `в ${number(1 / ratio, 1)} раза меньше вашей` : 'как ваша';
  };
  const sizeOptions: Array<{ key: SizeKey; label: string }> = [
    { key: 'all', label: 'Любой размер' },
    ...(result.sizeRange ? [{ key: 'match' as const, label: `${compact(result.sizeRange.min)}–${compact(result.sizeRange.max)}, рядом с вашей` }] : []),
    ...sizes
  ];
  const renderPlacements = (rows: Array<PlacementRow | PlacementLockedRow>) => <div className="placements-results">
    <div className="placements-results-columns" aria-hidden="true"><span>Сообщество</span><span>Просмотры поста</span><span>Подписчики</span><span>Реклама / нед.</span><span>Действия</span></div>
    {rows.map((row) => <article key={row.id} className={`placements-result${shortlisted.has(row.id) ? ' is-saved' : ''}`}>
      <PlacementName row={row} />
      {isOpen(row) ? <>
        <dl className="placements-metric placements-metric-main"><dt>Просмотры поста</dt><dd>{number(row.views)}
          <small>{row.viewsEarly ? 'по постам старше суток' : row.viewsLower !== null ? `${number(row.viewsLower)}–${number(row.viewsUpper)} обычно` : 'типичный пост'}</small>
          {row.dead && <span className="placements-low">{row.silent ? 'Нет постов за 30 дней' : 'Мало просмотров'}</span>}
        </dd></dl>
        <dl className="placements-metric"><dt>Подписчики</dt><dd title={times(row.members) ?? undefined}>{number(row.members)}<small>{row.viewsToSubscribers === null ? '' : `${number(row.viewsToSubscribers, 1)}% просмотров от подписчиков`}</small></dd></dl>
        <dl className="placements-metric placements-ad-metric"><dt>Реклама / нед.</dt><dd title={!row.complete ? 'По последним 100 постам, они покрывают меньше месяца' : 'Маркированная реклама'}>{number(row.adsPerWeek, 1)}<small>{row.complete ? 'с маркировкой' : 'по 100 постам'}</small></dd></dl>
        <div className="placements-result-action">
          <a className="placements-message" href={row.messageUrl} target="_blank" rel="noreferrer" title="Написать администратору во ВКонтакте" aria-label={`Написать администратору: ${row.name}`} onClick={() => trackPlacementEvent('placement_open', `message${row.sizeMatch ? '_match' : ''}`)}><MessageCircle size={15} aria-hidden="true" />Написать</a>
          {shortlisted.has(row.id)
            ? <div className="placements-saved-choice"><span><Check size={15} aria-hidden="true" />В подборке</span><button type="button" className="placements-unsave" onClick={() => onToggle(row)} title="Убрать из подборки" aria-label={`Убрать из подборки: ${row.name}`}><X size={14} aria-hidden="true" /></button></div>
            : <button type="button" className="placements-save" onClick={() => onToggle(row)} title="Добавить площадку в подборку" aria-label={`Добавить в подборку: ${row.name}`}><Star size={15} aria-hidden="true" />В подборку</button>}
        </div>
      </> : <div className="placements-locked-message"><Lock size={15} aria-hidden="true" /><span>{number(row.members)} подписчиков. Подробности с тарифом.</span></div>}
    </article>)}
  </div>;

  return <section className="span-2 placements-report">
    <header className="placements-task">
      {result.ownGroup?.photo ? <img src={result.ownGroup.photo} alt="" /> : <Megaphone size={24} aria-hidden="true" />}
      <div><span>Реклама для</span><h2>{result.ownGroup?.name || result.brief}</h2></div>
      <span className="placements-geography"><MapPin size={14} aria-hidden="true" />{result.city?.title || 'Вся Россия'}</span>
      <button className="placements-secondary" type="button" onClick={onEditRequest}>Изменить запрос</button>
    </header>
    {result.cityMissing && <div className="placements-notice">Для местного бизнеса нужен город. Сейчас показаны площадки по всей России. <button className="placements-link" type="button" onClick={onEditRequest}>Указать город</button></div>}
    {!result.aiUsed && <div className="placements-notice">AI недоступен. Площадки отобраны по простым правилам, объяснения могут отсутствовать.</div>}
    <div className="placements-directory">
      <aside className="placements-filters" aria-label="Фильтры площадок">
        <details className="placements-filter-disclosure" open={filtersOpen} onToggle={(event) => setFiltersOpen(event.currentTarget.open)}>
          <summary>Фильтры{size !== 'all' || sellsOnly ? ' применены' : ''}</summary>
          <div>
            <fieldset><legend>Подписчики</legend>
              {sizeOptions.map((option) => {
                const count = result.rows.filter((row) => matchesSize(row, option.key) && (!sellsOnly || (isOpen(row) && row.sellsAds !== 'unknown'))).length;
                return <label className="placements-size-option" key={option.key}>
                  <input type="radio" name="placement-size" value={option.key} checked={size === option.key} disabled={option.key === 'match' && matchCount === 0} onChange={() => { setSize(option.key); if (option.key !== 'all' && option.key !== 'match') trackPlacementEvent('placement_filter', option.key); }} />
                  <span>{option.label}</span><small>{count}</small>
                </label>;
              })}
            </fieldset>
            <label className="placements-checkbox"><input type="checkbox" checked={sellsOnly} onChange={(event) => { setSellsOnly(event.target.checked); if (event.target.checked) trackPlacementEvent('placement_filter', 'sells'); }} /><span>Только продающие рекламу</span></label>
            {(size !== 'all' || sellsOnly) && <button className="placements-reset" type="button" onClick={resetFilters}>Сбросить фильтры</button>}
          </div>
        </details>
        {shortlistCount > 0 && <button className="placements-shortlist-shortcut" type="button" onClick={onOpenShortlist}><Star size={16} aria-hidden="true" /><span>Моя подборка <b>{shortlistCount}</b></span></button>}
      </aside>
      <div className="placements-directory-main">
        <div className="placements-list-heading">
          <h2>{visibleCount} {plural(visibleCount, 'площадка', 'площадки', 'площадок')}{visibleCount !== result.rows.length && <small> из {result.rows.length}</small>}</h2>
          <label className="placements-sort"><span className="placements-sr-only">Сортировка</span><select value={sort} onChange={(event) => setSort(event.target.value as SortKey)}>
            <option value="fit">По соответствию</option><option value="views">По просмотрам</option><option value="members">По подписчикам</option><option value="ratio">По доле просмотров</option>
          </select></label>
        </div>
        {result.sizeRange && matchCount === 0 && result.rows.length > 0 && size === 'all' && <p className="placements-match-note">Площадок на {compact(result.sizeRange.min)}–{compact(result.sizeRange.max)} подписчиков не нашлось. Показываем сообщества других размеров.</p>}
        {topicRows.length > 0 && <section className="placements-block" aria-label="Тематические сообщества">
          {cityRows.length > 0 && <h3>Тематические сообщества <span>{topicRows.length}</span></h3>}
          {renderPlacements(topicRows)}
        </section>}
        {cityRows.length > 0 && <section className="placements-block" aria-label="Городские сообщества">
          <h3>Городские сообщества <span>{cityRows.length}</span></h3>
          {renderPlacements(cityRows)}
        </section>}
        {visibleCount === 0 && <div className="placements-no-results">
          <h3>{result.rows.length ? 'Нет площадок с такими условиями' : 'Подходящих площадок не нашлось'}</h3>
          <p>{result.rows.length ? `В подборе ${result.rows.length} ${plural(result.rows.length, 'площадка', 'площадки', 'площадок')}. Попробуйте другой размер или уберите ограничение по продаже рекламы.` : 'Уточните описание продукта и аудитории или измените город.'}</p>
          <button type="button" className="placements-secondary" onClick={result.rows.length ? resetFilters : onEditRequest}>{result.rows.length ? `Показать все ${result.rows.length}` : 'Изменить запрос'}</button>
        </div>}
        {lockedCount > 0 && <div className="placements-paywall">
          <Lock size={16} aria-hidden="true" />
          <span>Просмотры и подробности ещё {lockedCount} {plural(lockedCount, 'площадки', 'площадок', 'площадок')} доступны с тарифом.</span>
          <Link className="placements-secondary" to="/account" onClick={() => trackPlacementEvent('placement_paywall_click', 'rows')}>Посмотреть тарифы</Link>
        </div>}
        <p className="placements-data-date">Обновлено {new Date(result.loadedAt).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}. Отобрано из {result.candidates} сообществ.</p>
    <details className="placements-method">
      <summary>О подборе и данных</summary>
      {result.audience && <p><b>Аудитория:</b> {result.audience}</p>}
      {result.ownGroup && <p>В вашей группе {number(result.ownGroup.members)} подписчиков{result.ownGroup.views !== null ? `, типичный пост набирает ${number(result.ownGroup.views)} просмотров` : ''}.{result.ownGroup.closed ? ' Группа закрытая: подбор по названию и описанию.' : ''}</p>}
      <p>AI читает описание или вашу группу: бизнес это или сообщество, нужен ли город, кто аудитория и какие сообщества искать. Ищем поиском VK, AI отсеивает страницы компаний и конкурентов, затем читает последние посты лучших сообществ и объясняет, подходит ли площадка и кто там рекламируется.</p>
      <p>«Продаёт рекламу» — за месяц были маркированные рекламные посты или хотя бы два поста с продвижением других сообществ (репост из сообщества или ссылка на него с призывом подписаться). «Похоже, продаёт» — рекламы не видно, но о ней говорят контакты или описание. Прайс берём из описания и закреплённого поста, если он там есть.</p>
      <p>Просмотры поста — медиана текущих просмотров последних постов старше 3 дней, разброс в подсказке — от 25-го до 75-го процентиля. «Мало просмотров» — меньше 100 или меньше 0,3% подписчиков. Рекламу видим только маркированную. AI может ошибаться в оценке — сверяйтесь с постами. Сообщества из подборки Socstat начинает отслеживать каждую ночь.</p>
      {result.queries.length > 0 && <p>Запросы AI: {result.queries.join(', ')}.</p>}
    </details>
      </div>
    </div>
  </section>;
}

function PlacementName({ row }: { row: PlacementRow | PlacementLockedRow }) {
  const suffix = row.sizeMatch ? '_match' as const : '' as const;
  return <div className="placements-name">
    {row.photo ? <img src={row.photo} alt="" width={30} height={30} loading="lazy" /> : <span className="placements-avatar">VK</span>}
    <span>
      <a href={row.url} target="_blank" rel="noreferrer" onClick={() => trackPlacementEvent('placement_open', `vk${suffix}`)}>{row.name}<ExternalLink size={12} aria-hidden="true" /></a>
      {isOpen(row) && row.sellsAds !== 'unknown' && <small className={`placements-sells ${row.sellsAds}`} title={row.sellsAdsNote}>{row.sellsAds === 'yes' ? 'Продаёт рекламу' : 'Похоже, продаёт рекламу'}</small>}
      {isOpen(row) && row.reason && <small className="placements-reason" title="Вывод AI по постам сообщества">{row.reason}</small>}
      {isOpen(row) && <details className="placements-evidence">
        <summary>Подробнее и контакты</summary>
        <div>
          <span className="placements-meta">Маркированная реклама: {number(row.adsPerWeek, 1)} в неделю{!row.complete ? ' (по последним 100 постам)' : ''}.</span>
          {row.priceHint && <span className="placements-price-hint">Прайс: «{row.priceHint}»</span>}
          {row.advertisers && <span className="placements-meta"><Megaphone size={12} aria-hidden="true" /> Рекламируются: {row.advertisers}</span>}
          {row.promoPosts > 0 && <span className="placements-meta">Продвижение других пабликов: {row.promoPosts} {plural(row.promoPosts, 'пост', 'поста', 'постов')} за месяц</span>}
          <span className="placements-contacts">{row.contacts.length ? row.contacts.map((contact) => <a key={contact.url} href={contact.url} target="_blank" rel="noreferrer" onClick={() => trackPlacementEvent('placement_open', `contact${suffix}`)}>{contact.label}</a>) : 'Контакты не указаны. Напишите сообществу, чтобы уточнить цену.'}</span>
        </div>
      </details>}
    </span>
  </div>;
}
