import { ChevronDown, MapPin, Megaphone, Search, Sparkles, Star, Users, Wallet, X } from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from '../api/client';
import type { PlacementChannel, PlacementCity, PlacementRow, PlacementSearchResult, PlacementUsage, SavedGroup, ShortlistItem, ShortlistStatus, VkGroup, VkListResponse } from '../api/types';
import { PlacementCampaign } from '../components/PlacementCampaign';
import { PlacementDrawer } from '../components/PlacementDrawer';
import { PlacementResults } from '../components/PlacementResults';
import { rubles } from '../utils/placements';
import { trackPlacementEvent } from '../utils/visit';

type Tab = 'search' | 'shortlist';
type City = { id: string; title: string };

const CHANNEL_STORAGE = 'socstat.placements.channel';
const BUDGET_PREFIX = 'socstat.placements.budget.';
const NO_CHANNEL: PlacementChannel = { id: 'none', name: 'По описанию задачи', photo: null, members: 0, views: null };
const examples = ['Шиномонтаж в Уфе, клиенты — автомобилисты', 'Группа про Nintendo Switch', 'Онлайн-школа английского для взрослых'];
const loadingSteps: Array<{ after: number; text: string }> = [
  { after: 0, text: 'AI разбирает задачу и аудиторию канала' },
  { after: 4, text: 'Ищем сообщества во ВКонтакте по подсказкам AI' },
  { after: 25, text: 'AI отбирает подходящие площадки' },
  { after: 32, text: 'AI читает посты и оценивает площадки' },
  { after: 75, text: 'Почти готово' }
];

const readStorage = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeStorage = (key: string, value: string | null) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* private mode */ } };
const errorText = (error: unknown) => error instanceof ApiError ? error.message : 'Не получилось. Повторите позже.';

export function PlacementsPage({ groups }: { groups: SavedGroup[] }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = searchParams.get('tab') === 'shortlist' ? 'shortlist' : 'search';
  const requestedBrief = searchParams.get('brief') ?? '';
  const requestedCityId = searchParams.get('cityId') ?? '';
  const requestedCity = searchParams.get('city') ?? '';
  const requestedGroupId = searchParams.get('groupId') ?? '';
  const requestedGroup = searchParams.get('group') ?? '';

  const [channelId, setChannelId] = useState(() => searchParams.get('channel') || searchParams.get('groupId') || readStorage(CHANNEL_STORAGE) || 'none');
  const [channelMenu, setChannelMenu] = useState(false);
  const channelRef = useRef<HTMLDivElement>(null);

  const [brief, setBrief] = useState(requestedBrief);
  const [city, setCity] = useState<City | null>(requestedCityId ? { id: requestedCityId, title: requestedCity } : null);
  const [cityQuery, setCityQuery] = useState(requestedCity);
  const [suggestions, setSuggestions] = useState<PlacementCity[]>([]);
  const suggestTimer = useRef<number>();
  const briefInput = useRef<HTMLTextAreaElement>(null);

  const [result, setResult] = useState<PlacementSearchResult | null>(null);
  const [usage, setUsage] = useState<PlacementUsage | null>(null);
  const [isLoading, setIsLoading] = useState(() => Boolean(requestedBrief || requestedGroupId));
  const [isEditing, setIsEditing] = useState(() => !requestedBrief && !requestedGroupId);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('');
  const [limitReached, setLimitReached] = useState(false);

  const [adminGroups, setAdminGroups] = useState<VkGroup[] | null>(null);
  const [shortlist, setShortlist] = useState<ShortlistItem[]>([]);
  const [shortlistLoading, setShortlistLoading] = useState(true);
  const [budget, setBudget] = useState<number | null>(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [drawerId, setDrawerId] = useState<number | null>(null);

  const channelQuery = `channelId=${encodeURIComponent(channelId)}`;
  const channelIdValue = channelId === 'none' ? null : channelId;

  useEffect(() => {
    apiGet<PlacementUsage>('/api/placements/usage').then(setUsage).catch(() => undefined);
    apiGet<VkListResponse<VkGroup>>('/api/vk/groups/subscriptions')
      .then((data) => setAdminGroups(data.items.filter((group) => Boolean(group.is_admin))))
      .catch(() => setAdminGroups([]));
  }, []);

  // Кампания и бюджет у каждого канала свои: переключение канала перечитывает подборку.
  useEffect(() => {
    let active = true;
    setShortlistLoading(true);
    setShortlist([]);
    apiGet<ShortlistItem[]>(`/api/placements/shortlist?${channelQuery}`)
      .then((items) => { if (active) setShortlist(items); })
      .catch(() => { if (active) setShortlist([]); })
      .finally(() => { if (active) setShortlistLoading(false); });
    return () => { active = false; };
  }, [channelQuery]);

  useEffect(() => {
    const raw = readStorage(`${BUDGET_PREFIX}${channelId}`);
    const value = raw ? Number(raw) : null;
    setBudget(Number.isFinite(value) && value! > 0 ? value : null);
  }, [channelId]);
  useEffect(() => { if (isEditing) setBudgetInput(budget ? String(budget) : ''); }, [isEditing, budget, channelId]);

  const saveBudget = (value: number | null) => {
    setBudget(value);
    writeStorage(`${BUDGET_PREFIX}${channelId}`, value ? String(value) : null);
  };

  // URL — источник правды: ссылка и кнопки «назад/вперёд» открывают тот же подбор и ту же кампанию.
  useEffect(() => {
    setBrief(requestedBrief);
    setCityQuery(requestedCity);
    setCity(requestedCityId ? { id: requestedCityId, title: requestedCity } : null);
  }, [requestedBrief, requestedCity, requestedCityId]);
  useEffect(() => {
    const fromUrl = searchParams.get('channel') || searchParams.get('groupId');
    if (fromUrl && fromUrl !== channelId) setChannelId(fromUrl);
  }, [searchParams, channelId]);

  useEffect(() => {
    if (!requestedBrief && !requestedGroupId) return;
    let active = true;
    setIsLoading(true);
    setElapsed(0);
    setMessage('');
    setLimitReached(false);
    setDrawerId(null);
    const startedAt = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    const params = new URLSearchParams({ brief: requestedBrief, ...(requestedCityId ? { cityId: requestedCityId } : {}), ...(requestedGroupId ? { groupId: requestedGroupId } : {}) });
    apiGet<PlacementSearchResult>(`/api/placements/search?${params}`)
      .then((data) => { if (active) { setResult(data); setUsage(data.usage); setIsEditing(false); } })
      .catch((error) => {
        if (!active) return;
        setResult(null);
        setLimitReached(error instanceof ApiError && error.status === 429);
        setMessage(errorText(error));
      })
      .finally(() => { if (active) setIsLoading(false); window.clearInterval(timer); });
    return () => { active = false; window.clearInterval(timer); };
  }, [requestedBrief, requestedCityId, requestedGroupId]);

  useEffect(() => {
    if (!channelMenu) return;
    const onClick = (event: MouseEvent) => {
      if (channelRef.current && !channelRef.current.contains(event.target as Node)) setChannelMenu(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [channelMenu]);

  const channels = useMemo(() => {
    const map = new Map<string, PlacementChannel>();
    for (const group of adminGroups ?? []) {
      if (!group.is_admin) continue;
      map.set(String(group.id), { id: String(group.id), name: group.name, photo: group.photo_100 ?? group.photo_50 ?? null, members: group.members_count ?? 0, views: null });
    }
    for (const group of groups) {
      if (group.platform !== 'vk') continue;
      const id = group.vkGroupId || group.externalId;
      if (!/^\d+$/.test(id) || map.has(id)) continue;
      map.set(id, { id, name: group.name, photo: group.photo ?? null, members: group.membersCount ?? group.followersCount ?? 0, views: null });
    }
    return [...map.values()];
  }, [adminGroups, groups]);

  const channel = useMemo<PlacementChannel>(() => {
    const own = result?.ownGroup && String(result.ownGroup.id) === channelId ? result.ownGroup : null;
    const found = channels.find((item) => item.id === channelId);
    if (found) return { ...found, members: found.members || own?.members || 0, views: own?.views ?? null };
    if (channelId === 'none') return NO_CHANNEL;
    return {
      id: channelId,
      name: requestedGroup || `Канал ${channelId}`,
      photo: null,
      members: own?.members ?? 0,
      views: own?.views ?? null
    };
  }, [channels, channelId, result, requestedGroup]);

  const changeTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams);
    if (next === 'shortlist') params.set('tab', 'shortlist'); else params.delete('tab');
    setSearchParams(params, { replace: true });
    setDrawerId(null);
  };

  const changeChannel = (id: string) => {
    setChannelId(id);
    setChannelMenu(false);
    setDrawerId(null);
    writeStorage(CHANNEL_STORAGE, id === 'none' ? null : id);
    const params = new URLSearchParams(searchParams);
    // Пишем channel всегда, даже none: иначе эффект ниже снова возьмёт groupId поиска.
    params.set('channel', id);
    setSearchParams(params, { replace: true });
  };

  const changeCity = (value: string) => {
    setCityQuery(value);
    setCity(null);
    window.clearTimeout(suggestTimer.current);
    if (value.trim().length < 2) { setSuggestions([]); return; }
    suggestTimer.current = window.setTimeout(() => {
      apiGet<PlacementCity[]>(`/api/placements/cities?${new URLSearchParams({ q: value.trim() })}`).then(setSuggestions).catch(() => setSuggestions([]));
    }, 300);
  };
  const chooseCity = (item: PlacementCity) => {
    setCity({ id: String(item.id), title: item.title });
    setCityQuery(item.title);
    setSuggestions([]);
  };

  const startEdit = () => {
    setIsEditing(true);
    setBudgetInput(budget ? String(budget) : '');
    window.requestAnimationFrame(() => briefInput.current?.focus());
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = brief.trim();
    if (channelId === 'none' && value.length < 3) { setMessage('Опишите, что рекламируете, или выберите канал.'); return; }
    if (cityQuery.trim() && !city) { setMessage('Выберите город из подсказок или очистите поле.'); return; }
    const parsed = Number(budgetInput.replace(/\s/g, '').replace(',', '.'));
    if (budgetInput.trim() && (!Number.isFinite(parsed) || parsed <= 0)) { setMessage('Бюджет — положительное число или пустое поле.'); return; }
    saveBudget(budgetInput.trim() ? Math.round(parsed) : null);
    setMessage('');
    // Ссылка на группу в описании важнее выбранного канала: подбор пойдёт по ней.
    const hasGroupLink = /vk\.(com|ru)\//i.test(value) || /\b(?:club|public)\d+/i.test(value);
    const params = new URLSearchParams({
      brief: value,
      ...(city ? { cityId: city.id, city: city.title } : {}),
      ...(channelId !== 'none' && !hasGroupLink ? { groupId: channelId, group: channel.name } : {}),
      channel: channelId
    });
    setSearchParams(params);
  };

  const closeCity = () => { setCity(null); setCityQuery(''); setSuggestions([]); };

  const snapshot = (row: PlacementRow) => ({
    channelId: channelIdValue,
    groupId: row.id,
    name: row.name,
    url: row.url,
    photo: row.photo,
    members: row.members,
    views: row.views,
    viewsToSubscribers: row.viewsToSubscribers,
    viewsLower: row.viewsLower,
    viewsUpper: row.viewsUpper,
    viewsEarly: row.viewsEarly,
    sellsAds: row.sellsAds,
    contacts: row.contacts,
    task: result?.brief || channel.name,
    reason: row.reason,
    advertisers: row.advertisers,
    priceHint: row.priceHint,
    promoPosts: row.promoPosts,
    adsPerWeek: row.adsPerWeek,
    complete: row.complete,
    samples: row.samples
  });

  const toggleShortlist = async (row: PlacementRow) => {
    const existing = shortlist.find((item) => item.groupId === row.id);
    try {
      if (existing) {
        await apiDelete<unknown>(`/api/placements/shortlist/${row.id}?${channelQuery}`);
        setShortlist((items) => items.filter((item) => item.groupId !== row.id));
        if (drawerId === row.id) setDrawerId(null);
      } else {
        const item = await apiPost<ShortlistItem>('/api/placements/shortlist', snapshot(row));
        setShortlist((items) => [item, ...items.filter((existingItem) => existingItem.groupId !== item.groupId)]);
      }
    } catch (error) { setMessage(errorText(error)); }
  };

  const savePrice = async (row: PlacementRow | null, price: number | null) => {
    let item = row ? shortlist.find((existing) => existing.groupId === row.id) ?? null : null;
    if (!item && !row) return;
    try {
      if (!item && row) {
        // Пустое поле у площадки вне кампании ничего не добавляет: цену записывают только числом.
        if (price === null) return;
        item = await apiPost<ShortlistItem>('/api/placements/shortlist', snapshot(row));
        setShortlist((items) => [item!, ...items.filter((existing) => existing.groupId !== item!.groupId)]);
      }
      if (!item) return;
      const hadPrice = item.price;
      const updated = await apiPatch<ShortlistItem>(`/api/placements/shortlist/${item.groupId}?${channelQuery}`, { price });
      setShortlist((items) => items.map((existing) => existing.groupId === updated.groupId ? updated : existing));
      if (hadPrice === null && price !== null) trackPlacementEvent('placement_price', 'entered');
    } catch (error) { setMessage(errorText(error)); }
  };

  const updateItem = (updated: ShortlistItem) => setShortlist((items) => items.map((item) => item.groupId === updated.groupId ? updated : item));

  const updateStatus = async (item: ShortlistItem, status: ShortlistStatus) => {
    try { updateItem(await apiPatch<ShortlistItem>(`/api/placements/shortlist/${item.groupId}?${channelQuery}`, { status })); }
    catch (error) { setMessage(errorText(error)); }
  };
  const updateNote = async (item: ShortlistItem, note: string) => {
    try { updateItem(await apiPatch<ShortlistItem>(`/api/placements/shortlist/${item.groupId}?${channelQuery}`, { note })); }
    catch (error) { setMessage(errorText(error)); }
  };
  const updatePublishedAt = async (item: ShortlistItem, date: string) => {
    if (!date) return;
    try { updateItem(await apiPatch<ShortlistItem>(`/api/placements/shortlist/${item.groupId}?${channelQuery}`, { publishedAt: date })); }
    catch (error) { setMessage(errorText(error)); }
  };
  const repeatItem = async (item: ShortlistItem) => {
    try {
      updateItem(await apiPatch<ShortlistItem>(`/api/placements/shortlist/${item.groupId}?${channelQuery}`, { status: 'new' }));
      setMessage('Площадка снова в «Новых» — прошлые цифры сохранены в карточке.');
    } catch (error) { setMessage(errorText(error)); }
  };
  const removeItem = async (item: ShortlistItem) => {
    try {
      await apiDelete<unknown>(`/api/placements/shortlist/${item.groupId}?${channelQuery}`);
      setShortlist((items) => items.filter((existing) => existing.groupId !== item.groupId));
      if (drawerId === item.groupId) setDrawerId(null);
    } catch (error) { setMessage(errorText(error)); }
  };

  const drawerItem = drawerId === null ? null : shortlist.find((item) => item.groupId === drawerId) ?? null;
  const drawerRow = drawerId === null ? null : result?.rows.find((row) => row.id === drawerId && !row.locked) as PlacementRow | undefined ?? null;
  const step = [...loadingSteps].reverse().find((item) => elapsed >= item.after)!;
  const taskTitle = requestedBrief || (requestedGroupId ? channel.name : 'Опишите продукт');

  return <section className="page-grid analytics-page placements-page">
    <div className="placements-context">
      <div className="placements-channel-wrap" ref={channelRef}>
        <span className="placements-eyebrow">{channelId === 'none' ? 'Рекламируем' : 'Рекламируем канал'}</span>
        <button type="button" className="placements-channel" onClick={() => setChannelMenu(!channelMenu)} aria-haspopup="true" aria-expanded={channelMenu} title="Площадки сравниваем с размером этого канала">
          {channel.photo ? <img src={channel.photo} alt="" /> : <span className="placements-channel-icon"><Megaphone size={18} aria-hidden="true" /></span>}
          <span className="placements-channel-copy">
            <b>{channel.name}</b>
            <small>{channel.members ? `${new Intl.NumberFormat('ru-RU').format(channel.members)} подписчиков` : 'без привязки к каналу'}{channel.views ? ` · ~${new Intl.NumberFormat('ru-RU').format(channel.views)} просмотров` : ''}</small>
          </span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {channelMenu && <div className="placements-channel-menu" role="menu">
          <div className="placements-channel-menu-head">Мои каналы</div>
          {channels.map((item) => <button key={item.id} type="button" role="menuitemradio" aria-checked={item.id === channelId} onClick={() => changeChannel(item.id)}>
            {item.photo ? <img src={item.photo} alt="" /> : <span className="placements-channel-icon"><Users size={14} aria-hidden="true" /></span>}
            <span><b>{item.name}</b><small>{item.members ? `${new Intl.NumberFormat('ru-RU').format(item.members)} подписчиков` : 'канал'}</small></span>
          </button>)}
          <button type="button" role="menuitemradio" aria-checked={channelId === 'none'} onClick={() => changeChannel('none')}>
            <span className="placements-channel-icon"><Search size={14} aria-hidden="true" /></span>
            <span><b>По описанию задачи</b><small>без привязки к каналу</small></span>
          </button>
          <div className="placements-channel-menu-note">У каждого канала своя кампания, цены и результат. Подключить канал можно в аналитике.</div>
        </div>}
      </div>

      <nav className="placements-tabs" aria-label="Площадки для рекламы">
        <button type="button" className={tab === 'search' ? 'is-active' : ''} aria-current={tab === 'search' ? 'page' : undefined} onClick={() => changeTab('search')}><Search size={15} aria-hidden="true" />Подбор</button>
        <button type="button" className={tab === 'shortlist' ? 'is-active' : ''} aria-current={tab === 'shortlist' ? 'page' : undefined} onClick={() => changeTab('shortlist')}><Star size={15} aria-hidden="true" />Кампания <span>{shortlist.length}</span></button>
      </nav>
    </div>

    {message && <div className="placements-notice" role="alert">{message}
      {limitReached && usage && !usage.paid && <> <Link to="/payment" onClick={() => trackPlacementEvent('placement_paywall_click', 'limit')}>Посмотреть тарифы</Link></>}
    </div>}

    {tab === 'search' && <>
      {!result && !isLoading && <header className="placements-intro">
        <h2>Что рекламируем и кому?</h2>
        <p>{channelId === 'none' ? 'Опишите продукт и клиентов — найдём сообщества ВКонтакте для размещения рекламы.' : `Опишите продукт и пожелания. Аудиторию и размер возьмём из канала «${channel.name}».`}</p>
      </header>}

      {!isLoading && (isEditing || !result) && <div className="placements-form-card">
        {result && <div className="placements-form-head"><b>Изменить запрос</b><button type="button" className="placements-secondary" onClick={() => setIsEditing(false)}>Свернуть</button></div>}
        <form className="placements-form" onSubmit={submit}>
          <div className="placements-form-main">
            <label htmlFor="placement-brief">Что рекламируем и кому</label>
            <textarea id="placement-brief" ref={briefInput} value={brief} onChange={(event) => setBrief(event.target.value)} maxLength={300} rows={4}
              placeholder={channelId === 'none' ? 'Например: шиномонтаж в Уфе, клиенты — автомобилисты. Или вставьте ссылку на группу ВК.' : 'Пожелания к подбору. Можно оставить пустым — AI прочитает канал.'} />
            <div className="placements-examples"><span>Например:</span>{examples.map((item) => <button key={item} type="button" onClick={() => { setBrief(item); briefInput.current?.focus(); }}>{item}</button>)}</div>
          </div>
          <div className="placements-form-side">
            <label htmlFor="placement-city">Город</label>
            <div className="placements-city">
              <input id="placement-city" value={cityQuery} onChange={(event) => changeCity(event.target.value)} placeholder="Вся Россия" autoComplete="off"
                role="combobox" aria-expanded={suggestions.length > 0} aria-controls="placement-city-list" aria-autocomplete="list" />
              {cityQuery && <button type="button" onClick={closeCity} aria-label="Очистить город"><X size={13} /></button>}
              {suggestions.length > 0 && <ul className="placements-suggestions" id="placement-city-list" role="listbox">
                {suggestions.map((item) => <li key={item.id} role="option" aria-selected={city?.id === String(item.id)}>
                  <button type="button" onClick={() => chooseCity(item)}><b>{item.title}</b>{(item.area || item.region) && <small>{[item.area, item.region].filter(Boolean).join(', ')}</small>}</button>
                </li>)}
              </ul>}
            </div>
            <p>Для местного бизнеса. Если пусто, город определим по описанию.</p>
            <label htmlFor="placement-budget">Бюджет, ₽</label>
            <input id="placement-budget" className="placements-budget-field" value={budgetInput} inputMode="numeric" placeholder="Например, 30 000"
              onChange={(event) => setBudgetInput(event.target.value)} />
            <p className="placements-budget-hint">Необязательно. Покажем, сколько площадок в него укладывается.</p>
            <button className="placements-primary placements-submit" disabled={isLoading} type="submit"><Search size={17} aria-hidden="true" />Найти площадки</button>
            <span className="placements-time">AI подбирает около минуты</span>
          </div>
        </form>
        {usage && <p className="placements-usage">Использовано сегодня: {Math.min(usage.used, usage.limit)} из {usage.limit}. Повтор того же запроса не тратит подбор.{!usage.paid && ` Без тарифа открыты подробности первых ${usage.freeRows} площадок.`}</p>}
      </div>}

      {result && !isEditing && <div className="placements-taskbar">
        <span className="placements-task-icon"><Megaphone size={18} aria-hidden="true" /></span>
        <div className="placements-task-copy"><small>Задача подбора</small><b>{taskTitle}</b></div>
        <div className="placements-task-meta">
          <span className="placements-pill"><MapPin size={12} aria-hidden="true" />{result.city?.title || 'Вся Россия'}</span>
          {budget ? <span className="placements-pill"><Wallet size={12} aria-hidden="true" />{rubles(budget)}</span> : null}
        </div>
        <button type="button" className="placements-secondary" onClick={startEdit}>Изменить</button>
      </div>}

      {isLoading && <div className="placements-loading" aria-live="polite" role="status">
        <div><strong><Sparkles size={16} aria-hidden="true" /> {step.text}</strong><span>Обычно подбор занимает около минуты · {elapsed} сек.</span></div>
        <div className="placements-loading-progress" role="progressbar" aria-label="Загрузка"><span /></div>
      </div>}

      {result?.cityMissing && <div className="placements-notice">Для местного бизнеса нужен город. Сейчас показаны площадки по всей России. <button type="button" className="placements-link" onClick={startEdit}>Указать город</button></div>}
      {result && !result.aiUsed && <div className="placements-notice">AI недоступен. Площадки отобраны по простым правилам, объяснения могут отсутствовать.</div>}

      {!isLoading && result && <PlacementResults result={result} channel={channel} items={shortlist} budget={budget}
        onToggle={toggleShortlist} onPrice={savePrice} onOpen={(row) => setDrawerId(row.id)} onEdit={startEdit} onOpenCampaign={() => changeTab('shortlist')} />}
    </>}

    {tab === 'shortlist' && (shortlistLoading
      ? <p className="placements-muted">Загружаем кампанию канала…</p>
      : <PlacementCampaign items={shortlist} channel={channel} budget={budget} onBudget={saveBudget}
        onStatus={updateStatus} onRemove={removeItem} onOpen={(item) => setDrawerId(item.groupId)} onRepeat={repeatItem}
        onSearch={() => { changeTab('search'); startEdit(); }} />)}

    {drawerId !== null && (drawerRow || drawerItem) && <PlacementDrawer
      row={drawerRow} item={drawerItem} channel={channel}
      onClose={() => setDrawerId(null)} onToggle={toggleShortlist}
      onPrice={savePrice} onStatus={updateStatus} onNote={updateNote} onPublishedAt={updatePublishedAt}
      onRemove={removeItem} onRepeat={repeatItem} />}
  </section>;
}
