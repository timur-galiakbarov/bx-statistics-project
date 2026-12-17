import { ContentPlanCabinetSwitcher } from '../components/ContentPlanCabinetSwitcher';
import { ContentPlanInviteDialog } from '../components/ContentPlanInviteDialog';
import { ContentPlanOwnerContext, useContentPlanApi } from '../api/contentPlanScope';
import type { ContentPlanAccess } from '../components/ContentPlanSharing';
import { trackContentPlanEvent } from '../utils/visit';
import { PostPhotoOrder } from '../components/contentPlan/PostPhotoOrder';
import { uploadPostMedia } from '../utils/uploadPostMedia';
import { publishingProgressView, type PublishingProgressResult } from '../utils/contentPlanProgress';
import { PostUploadProgress } from '../components/contentPlan/PostUploadProgress';
import { PostPhotoCarousel } from '../components/contentPlan/PostPhotoCarousel';
import { postDisplayPhotos, postPhotos, withPostPhotos } from '../utils/contentPlanPhotos';
import { TelegramPostEditor } from '../components/TelegramPostEditor';
import { normalizeTelegramRichText } from '../../api/src/services/telegramRichText';
import {
  AlertCircle,
  Bot,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  ExternalLink,
  List,
  ImagePlus,
  ImageOff,
  Plus,
  Pencil,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { ApiError, apiGet } from '../api/client';
import { renderContentPlanMarkdown } from '../utils/contentPlanMarkdown';
import { GenerationRules, type RuleScope, type SaveRules } from '../components/contentPlan/GenerationRules';
import { PostImageGenerator } from '../components/contentPlan/PostImageGenerator';
import './content.css';
import './content-plan.css';

function PlatformIcon({ platform, decorative = false }: { platform: 'vk' | 'telegram'; decorative?: boolean }) {
  const label = platform === 'vk' ? 'ВКонтакте' : 'Telegram';
  return <img className="cp-platform-icon" src={platform === 'vk' ? '/vk-network-logo.png' : '/telegram-logo.svg'} alt={decorative ? '' : label} title={decorative ? undefined : label} width={18} height={18} />;
}

function PlatformName({ platform }: { platform: 'vk' | 'telegram' }) {
  return <span className="cp-platform-name">
    <PlatformIcon platform={platform} decorative />
    {platform === 'vk' ? 'ВКонтакте' : 'Telegram'}
  </span>;
}

function PostThumbnail({ post }: { post: PlanPost }) {
  const url = postDisplayPhotos(post)[0]?.url;
  const [failedUrl, setFailedUrl] = useState<string>();
  if (!url || url === failedUrl) {
    return (
      <span className="cp-post-thumbnail cp-post-thumbnail-placeholder" role="img" aria-label="Нет изображения">
        <ImageOff aria-hidden="true" />
      </span>
    );
  }
  return <img className="cp-post-thumbnail" src={url} alt="Превью изображения поста" loading="lazy" onError={() => setFailedUrl(url)} />;
}

type TextQuota = { remaining: number | null; period: 'day' | 'month' | 'unlimited' };

function PostTextGenerator({ platform, caption, disabled, text, channel, commonRules, tools, onInsert, onSaveRules }: {
  platform: 'vk' | 'telegram';
  caption: boolean;
  disabled: boolean;
  text: string;
  channel?: PlanChannel;
  commonRules: string;
  tools: HTMLDivElement | null;
  onInsert: (text: string) => void;
  onSaveRules: SaveRules;
}) {
  const { apiGet, apiPost } = useContentPlanApi();
  const id = useId();
  const [open, setOpen] = useState(false);
  const active = useRef(false);
  const limitTracked = useRef(false);
  const [tone, setTone] = useState('Тепло');
  const [excluded, setExcluded] = useState<Record<RuleScope, string[]>>({ common: [], channel: [] });
  const [topic, setTopic] = useState('');
  const [postNote, setPostNote] = useState('');
  const [proposal, setProposal] = useState<{ text: string; caption: boolean; style: string[] }>();
  const [appliedStyle, setAppliedStyle] = useState<string[]>([]);
  const [quota, setQuota] = useState<TextQuota>();
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [inserted, setInserted] = useState('');
  const [learning, setLearning] = useState(false);
  const [rule, setRule] = useState('');
  const [scope, setScope] = useState(channel?.id ?? '');
  const [ruleBusy, setRuleBusy] = useState(false);
  const [ruleError, setRuleError] = useState('');
  const result = proposal?.caption === caption ? proposal.text : '';
  const canLearn = inserted.trim() && text.trim() && inserted.trim() !== text.trim();
  const endpoint = '/api/content-plan/ai/text';
  const canGenerate = quota && (quota.remaining === null || quota.remaining > 0);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (open) { limitTracked.current = false; void refreshQuota(); }
  }, [open]);

  async function refreshQuota() {
    setChecking(true);
    try {
      const result = await apiGet<TextQuota>(endpoint);
      setQuota(result);
      if (result.remaining === 0 && !limitTracked.current) {
        limitTracked.current = true;
        trackContentPlanEvent('content_plan_ai_text', 'blocked');
      }
    } catch (reason) {
      setQuota(undefined);
      setError(reason instanceof ApiError ? reason.message : 'Не удалось проверить лимит.');
    } finally {
      setChecking(false);
    }
  }

  async function generate() {
    if (busy || disabled || checking || ruleBusy || !topic.trim() || !canGenerate) return;
    setBusy(true);
    setError('');
    setConfirmReplace(false);
    try {
      const response = await apiPost<TextQuota & { text: string }>(endpoint, {
        topic, platform, caption, channelId: channel?.id, postNote,
        tone, excludeCommonRules: excluded.common, excludeChannelRules: excluded.channel
      });
      if (!active.current) return;
      const style = [tone];
      if (text.trim()) setProposal({ text: response.text, caption, style });
      else applyProposal(response.text, style);
      setQuota(response);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Не удалось сгенерировать текст. Попробуйте снова.');
      await refreshQuota();
    } finally {
      setBusy(false);
    }
  }

  function applyProposal(value: string, style: string[]) {
    setAppliedStyle(style);
    setInserted(value);
    setLearning(false);
    setRule('');
    setProposal(undefined);
    setConfirmReplace(false);
    onInsert(value);
    trackContentPlanEvent('content_plan_ai_insert', 'text');
    setOpen(false);
  }

  function insert() {
    if (!result) return;
    if (text.trim() && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    applyProposal(result, proposal?.style ?? []);
  }

  async function suggestRule() {
    if (ruleBusy || disabled) return;
    setLearning(true);
    setRuleBusy(true);
    setRule('');
    setRuleError('');
    try {
      const response = await apiPost<TextQuota & { rule: string }>('/api/content-plan/ai/writing-rule', { original: inserted, edited: text });
      setQuota(response);
      setRule(response.rule);
      if (!response.rule) setRuleError('Подходящего правила не нашлось. Сформулируйте его своими словами.');
    } catch (reason) {
      setRuleError(reason instanceof ApiError ? reason.message : 'Не удалось предложить правило.');
      void refreshQuota();
    } finally {
      setRuleBusy(false);
    }
  }

  async function rememberRule() {
    const previousRules = scope ? channel?.writingRules ?? '' : commonRules;
    setRuleBusy(true);
    setRuleError('');
    try {
      await onSaveRules(scope, [previousRules, rule.trim()].filter(Boolean).join('\n'), previousRules);
      setInserted(text);
      setLearning(false);
    } catch (reason) {
      setRuleError(reason instanceof ApiError ? reason.message : 'Не удалось сохранить правило.');
    } finally {
      setRuleBusy(false);
    }
  }

  const trigger = <button className="secondary-button" type="button" aria-expanded={open} aria-controls={id}
    disabled={disabled || busy || ruleBusy} onClick={() => setOpen(current => !current)}>
    <Sparkles size={16} aria-hidden="true" /> Помощь ИИ
  </button>;

  return <div className="cp-ai cp-compact-text-generator"
    hidden={Boolean(tools) && !open && appliedStyle.length === 0 && !canLearn && !learning}>
    {tools ? createPortal(trigger, tools) : trigger}
    <div className="cp-wizard-idea cp-compact-ai-panel" id={id} hidden={!open}>
      <label htmlFor={id + '-topic'}>О чём пост?</label>
      <textarea id={id + '-topic'} rows={3} maxLength={1000} value={topic}
        disabled={disabled || busy} placeholder="Например, анонс мастер-класса по керамике. Укажи, что можно прийти без опыта."
        onChange={(event) => setTopic(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void generate();
          }
        }} />
      <details className="cp-writing-preview">
        <summary>Как написать этот пост · {tone.toLowerCase()}</summary>
        <fieldset className="cp-tone-options">
          <legend>Тон</legend>
          {['Тепло', 'Нейтрально', 'Бодро'].map(value => <button key={value} type="button"
            className="secondary-button" aria-pressed={tone === value} disabled={busy || disabled}
            onClick={() => setTone(value)}>{value}</button>)}
        </fieldset>
        <GenerationRules common={commonRules} channel={channel?.writingRules ?? ''} channelId={channel?.id}
          excluded={excluded} disabled={busy || disabled} onSave={onSaveRules}
          onToggle={(scope, value) => setExcluded(current => ({
            ...current, [scope]: current[scope].includes(value) ? current[scope].filter(item => item !== value) : [...current[scope], value]
          }))}
          onAddLocal={value => {
            const next = [postNote.trim(), value].filter(Boolean).join('\n');
            if (next.length > 1000) return false;
            setPostNote(next);
            return true;
          }} />
        <label className="cp-field"><span>Пожелание к этому посту</span>
          <textarea rows={2} maxLength={1000} value={postNote} disabled={disabled || busy}
            placeholder="Например, без восклицательных знаков" onChange={event => setPostNote(event.target.value)} />
        </label>
      </details>
      {error && <p className="cp-ai-error" role="alert">{error}</p>}
      {!quota && error && <button className="secondary-button" type="button" disabled={busy || checking}
        onClick={() => { setError(''); void refreshQuota(); }}>Проверить доступ</button>}
      <div className="cp-ai-actions">
        <small className="cp-wizard-quota" role="status">{busy ? 'Генерируем текст…' : checking ? 'Проверяем лимит…' : quota
          ? quota.remaining === null ? 'Без лимита' : 'Осталось ' + quota.remaining + (quota.period === 'day' ? ' сегодня' : ' из 30 за последние 30 дней') : ''}</small>
        <button className="primary-button" type="button"
          disabled={disabled || busy || checking || ruleBusy || !topic.trim() || !canGenerate}
          onClick={() => void generate()}><Sparkles size={16} aria-hidden="true" /> {result ? 'Другой вариант' : 'Создать текст с ИИ'}</button>
      </div>
      {result && <div className="cp-ai-result">
        <strong>Предложенный текст</strong>
        <p>{result}</p>
        {confirmReplace && <small role="status">Текущий текст поста будет заменён.</small>}
        <div className="cp-ai-actions">
          <button className="primary-button" type="button" disabled={disabled || busy || ruleBusy} onClick={insert}>
            {confirmReplace ? 'Заменить текст' : 'Вставить текст'}
          </button>
          {confirmReplace && <button className="secondary-button" type="button"
            onClick={() => setConfirmReplace(false)}>Отмена</button>}
        </div>
      </div>}
    </div>
    {appliedStyle.length > 0 && <small className="cp-applied-style">Стиль текста: {appliedStyle.join(' · ')}</small>}
    {canLearn && !learning && <button className="secondary-button cp-remember-rule" type="button"
      title="Подбор правила расходует одну попытку генерации текста"
      disabled={disabled || busy} onClick={() => void suggestRule()}>Запомнить на будущее</button>}
    {learning && <div className="cp-ai-panel">
      <label htmlFor={id + '-rule'}>Правило для будущих постов</label>
      <textarea id={id + '-rule'} rows={2} maxLength={300} value={rule} disabled={ruleBusy}
        onChange={(event) => setRule(event.target.value)} />
      <label htmlFor={id + '-scope'}>Где применять</label>
      <select id={id + '-scope'} value={scope} disabled={ruleBusy} onChange={(event) => setScope(event.target.value)}>
        {channel && <option value={channel.id}>{channel.title}</option>}
        <option value="">Все каналы</option>
      </select>
      {ruleBusy && <small role="status">Подождите…</small>}
      {ruleError && <p className="cp-ai-error" role="alert">{ruleError}</p>}
      <div className="cp-ai-actions">
        <button className="primary-button" type="button" disabled={disabled || ruleBusy || !rule.trim()}
          onClick={() => void rememberRule()}>Сохранить правило</button>
        <button className="secondary-button" type="button" disabled={ruleBusy} onClick={() => setLearning(false)}>Отмена</button>
      </div>
    </div>}
  </div>;
}

type PlanChannel = {
  id: string;
  platform: 'vk' | 'telegram';
  title: string;
  handle: string;
  avatar: string;
  status: 'connected' | 'needs_reauth' | 'error';
  canPost: boolean;
  error: string;
  writingRules: string;
  imageRules?: string;
};

function ChannelAvatar({ channel, badge = false }: {
  channel: Pick<PlanChannel, 'platform' | 'avatar'>;
  badge?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  if (channel.avatar && failed !== channel.avatar) {
    return <span className="cp-channel-avatar cp-channel-avatar-photo">
      <img className="cp-channel-avatar-image" src={channel.avatar} alt="" loading="lazy"
        onError={() => setFailed(channel.avatar)} />
      {badge && <span className={`cp-channel-badge cp-channel-badge-${channel.platform}`}>
        <PlatformIcon platform={channel.platform} />
      </span>}
    </span>;
  }
  return <span className="cp-channel-avatar cp-channel-avatar-fallback">
    <PlatformIcon platform={channel.platform} />
  </span>;
}


function PostChannelPicker({ channels, selectedId, disabled, onSelect, onConnect }: {
  channels: PlanChannel[];
  selectedId: string;
  disabled: boolean;
  onSelect: (channel: PlanChannel) => boolean;
  onConnect?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const selected = channels.find(channel => channel.id === selectedId);
  const filtered = channels.filter(channel => `${channel.title} ${channel.handle}`.toLocaleLowerCase()
    .includes(search.trim().toLocaleLowerCase()));
  const close = () => { dialog.current?.close(); trigger.current?.focus(); };
  return <>
    <div className="cp-destination">
      <div className="cp-destination-copy">
        {selected && <ChannelAvatar channel={selected} />}
        <div><small>Площадка</small><strong>{selected?.title || 'Выберите группу или канал'}</strong>
          {selected && <PlatformName platform={selected.platform} />}</div>
      </div>
      <button ref={trigger} type="button" className="secondary-button" disabled={disabled}
        aria-haspopup="dialog" onClick={() => { setSearch(''); setError(''); dialog.current?.showModal(); searchField.current?.focus(); }}>
        {selected ? 'Изменить' : 'Выбрать'}
      </button>
    </div>
    <dialog ref={dialog} className="cp-channel-dialog" aria-label="Выбрать площадку"
      onClose={() => trigger.current?.focus()} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <header><div><h3>Куда публикуем</h3><p>Выберите одну группу или канал</p></div>
        <button type="button" className="cp-icon-button" aria-label="Закрыть выбор площадки" onClick={close}><X size={18} /></button>
      </header>
      <label className="cp-field"><span>Поиск площадки</span><input ref={searchField} type="search" value={search}
        placeholder="Название или адрес" onChange={event => setSearch(event.target.value)} /></label>
      <div className="cp-channel-dialog-list">
        {filtered.map(channel => <button key={channel.id} type="button" className="cp-channel-choice"
          aria-pressed={selectedId === channel.id} disabled={disabled} onClick={() => {
            if (onSelect(channel)) close();
            else setError('Для Telegram оставьте одно фото или выберите канал ВК.');
          }}>
          <ChannelAvatar channel={channel} />
          <span><strong>{channel.title}</strong><small><PlatformName platform={channel.platform} />
            {channel.status !== 'connected' || !channel.canPost ? ' · Нет доступа к публикации' : ''}</small></span>
          {selectedId === channel.id && <Check size={18} aria-hidden="true" />}
        </button>)}
        {!filtered.length && <p className="cp-muted">{channels.length ? 'Ничего не найдено' : 'Пока нет подключённых площадок'}</p>}
      </div>
      {error && <p className="cp-error" role="alert">{error}</p>}
      {onConnect && <footer><button type="button" className="secondary-button" disabled={disabled} onClick={() => { close(); onConnect(); }}>
        <Plus size={16} aria-hidden="true" /> Подключить канал или группу
      </button></footer>}
    </dialog>
  </>;
}

type PlanPost = {
  revision: number;
  thumbnailPreviewUrl?: string;
  id: string;
  channelId: string;
  platform: 'vk' | 'telegram';
  title: string;
  text: string;
  telegramHtml?: string;
  mediaId?: string;
  mediaPreviewUrl?: string;
  mediaIds?: string[];
  mediaPreviewUrls?: string[];
  status: 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed';
  scheduledAt: string | null;
  timeZone: string;
  autoPublish: boolean;
  externalUrl: string;
  error: string;
};

type TelegramBot = {
  configured: boolean;
  username: string;
  url: string;
  name: string;
  status: 'connected' | 'needs_reauth' | 'error' | null;
  error: string;
};
type VkGroup = {
  id: number;
  name: string;
  screenName: string;
  membersCount: number;
  photo: string;
};
type VkGroupsData = { items: VkGroup[] };
type Meta = {
  canPublish: boolean;
  canManageChannels: boolean;
  channels: PlanChannel[];
  posts: PlanPost[];
  telegramBot: TelegramBot;
  writingRules: string;
  imageRules?: string;
  imageGenerationEnabled?: boolean;
  mediaEnabled?: boolean;
  vkPhotoEnabled?: boolean;
};
type EditorState = {
  revision?: number;
  postId: string | null;
  channelId: string;
  date: string;
  time: string;
  text: string;
  failure: string;
  telegramHtml?: string;
  mediaId?: string;
  mediaPreviewUrl?: string;
  mediaIds?: string[];
  mediaPreviewUrls?: string[];
};

const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];
const DOW = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const WEEKDAYS = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

function pad(value: number) {
  return value < 10 ? '0' + value : String(value);
}

function startOfMonth(value: Date) {
  return new Date(value.getFullYear(), value.getMonth(), 1);
}

function isoLocal(value: Date) {
  return value.getFullYear() + '-' + pad(value.getMonth() + 1) + '-' + pad(value.getDate());
}

function localDate(iso: string | null) {
  return iso ? isoLocal(new Date(iso)) : '';
}

function localTime(iso: string | null) {
  if (!iso) return '10:00';
  const date = new Date(iso);
  return pad(date.getHours()) + ':' + pad(date.getMinutes());
}

function formatDayKey(key: string) {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return `${date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${WEEKDAYS[(date.getDay() + 6) % 7]}`;
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateTime(iso: string) {
  return (
    new Date(iso).toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'short',
    }) +
    ', ' +
    formatTime(iso)
  );
}

function titleFrom(text: string) {
  const first =
    String(text || '')
      .split('\n')
      .find((line) => line.trim()) || 'Без названия';
  return first
    .replace(/[*_`#>\[\]]/g, '')
    .replace(/\|/g, ' ')
    .trim()
    .slice(0, 80);
}

function nextSlot() {
  const date = new Date(Date.now() + 3_600_000);
  date.setMinutes(0, 0, 0);
  return { date: isoLocal(date), time: pad(date.getHours()) + ':00' };
}

function calendarCells(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const rows = Math.max(5, Math.ceil((offset + days) / 7));
  return Array.from({ length: rows * 7 }, (_, index) => {
    const day = index - offset + 1;
    const date = new Date(month.getFullYear(), month.getMonth(), day);
    return { date, key: isoLocal(date), inMonth: day >= 1 && day <= days };
  });
}

function postsOnDay(posts: PlanPost[], key: string, filter: string) {
  return posts
    .filter((post) => post.scheduledAt && (filter === 'all' || post.channelId === filter))
    .filter((post) => isoLocal(new Date(post.scheduledAt as string)) === key)
    .sort((a, b) => (a.scheduledAt || '').localeCompare(b.scheduledAt || ''));
}

const STATUS_LABELS: Record<PlanPost['status'], string> = {
  draft: 'Черновик',
  scheduled: 'Запланирован',
  publishing: 'Публикуется',
  published: 'Опубликован',
  failed: 'Ошибка публикации',
};

export function ContentPlanPage({ adminOnly = false, userId, isAdmin = false, headerSlot }: {
  adminOnly?: boolean; userId: string; isAdmin?: boolean; headerSlot: HTMLElement | null;
}) {
  const [access, setAccess] = useState<ContentPlanAccess>();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedCabinet = searchParams.get('cabinet');
  const preferenceKey = 'socstat:content-plan:cabinet:' + userId;
  const [ownerId, setOwnerId] = useState(() => {
    try { return localStorage.getItem(preferenceKey) ?? ''; } catch { return ''; }
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let request = 0;
    const load = async () => {
      const current = ++request;
      setLoading(true);
      try {
        const data = await apiGet<ContentPlanAccess>('/api/account/content-plan-access');
        if (!active || current !== request) return;
        setAccess(data); setError('');
        setOwnerId(previous => {
          if (requestedCabinet && data.cabinets.some(cabinet => cabinet.id === requestedCabinet)) return requestedCabinet;
          return data.cabinets.some(cabinet => cabinet.id === previous) ? previous : data.cabinets[0]?.id ?? '';
        });
        if (requestedCabinet) {
          const next = new URLSearchParams(searchParams);
          next.delete('cabinet');
          setSearchParams(next, { replace: true });
        }
      } catch (reason) {
        if (active && current === request) setError(reason instanceof Error ? reason.message : 'Не удалось загрузить кабинеты.');
      } finally {
        if (active && current === request) setLoading(false);
      }
    };
    void load();
    window.addEventListener('focus', load);
    return () => { active = false; window.removeEventListener('focus', load); };
  }, [userId, retry]);
  // Сохранённое предпочтение не даёт прав: сначала проверяем свежий список кабинетов.
  const selected = access?.cabinets.find(cabinet => cabinet.id === ownerId);
  useEffect(() => {
    if (!selected) return;
    try { localStorage.setItem(preferenceKey, selected.id); } catch { /* Выбор работает и без хранилища браузера. */ }
  }, [selected?.id, preferenceKey]);

  return <>
    {headerSlot && createPortal(<ContentPlanCabinetSwitcher cabinets={access?.cabinets ?? []} ownerId={selected?.id ?? ''}
      isAdmin={isAdmin} loading={loading} error={error} onSelect={setOwnerId} onRetry={() => setRetry(current => current + 1)}
      onInvite={() => setInviteOpen(true)} />, headerSlot)}
    {!selected && <div className="content-page cp-page"><div className="content-message" role={error ? 'alert' : 'status'}>
      {error || (loading ? 'Загружаем контент-план…' : 'Доступных кабинетов нет.')}
    </div></div>}
    {selected && <ContentPlanOwnerContext.Provider value={selected.id}>
      <ContentPlanWorkspace key={userId + ':' + selected.id} userId={selected.id === userId ? userId : userId + ':' + selected.id} adminOnly={adminOnly} />
    </ContentPlanOwnerContext.Provider>}
    {inviteOpen && <ContentPlanInviteDialog onClose={() => setInviteOpen(false)} />}
  </>;
}

function ContentPlanWorkspace({ adminOnly, userId }: { adminOnly: boolean; userId: string }) {
  const { apiGet, apiPost, apiPatch, apiDelete } = useContentPlanApi();
  const viewTracked = useRef(false);
  const [meta, setMeta] = useState<Meta | null>(null);
  const canPublish = Boolean(meta?.canPublish);
  const canManageChannels = Boolean(meta?.canManageChannels);
  const [error, setError] = useState('');
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [filter, setFilter] = useState('all');
  const [view, setView] = useState<'calendar' | 'list' | 'drafts'>(() =>
    window.matchMedia('(max-width: 760px)').matches ? 'list' : 'calendar',
  );
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [channelsOpen, setChannelsOpen] = useState(false);
  const [vkSearch, setVkSearch] = useState('');
  const [botReturnToChannel, setBotReturnToChannel] = useState(false);
  const vkRequest = useRef(0);
  const [viewedPostId, setViewedPostId] = useState<string | null>(null);
  const [viewedPostError, setViewedPostError] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteScope, setDeleteScope] = useState<'local' | 'all' | null>(null);
  useEffect(() => {
    setDeleteConfirm(false);
    setDeleteScope(null);
  }, [viewedPostId]);
  const viewedPost = meta?.posts.find((post) => post.id === viewedPostId);
  const viewedPhotos = postDisplayPhotos(viewedPost);
  const [publishConfirm, setPublishConfirm] = useState(false);
  const draftKey = 'socstat:content-plan:editor:' + userId;
  const [localDraft, setLocalDraft] = useState<EditorState | null>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(draftKey) || 'null');
      return value &&
        typeof value.text === 'string' &&
        typeof value.channelId === 'string' &&
        typeof value.date === 'string' &&
        typeof value.time === 'string' &&
        (value.postId === null || typeof value.postId === 'string')
        ? { ...value, failure: '' }
        : null;
    } catch {
      return null;
    }
  });
  const [storageError, setStorageError] = useState(false);
  const editorBaseline = useRef('');
  const liveEditor = useRef<EditorState | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [botOpen, setBotOpen] = useState(false);
  const [botToken, setBotToken] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [botError, setBotError] = useState('');
  const [botSaving, setBotSaving] = useState(false);
  const [vkOpen, setVkOpen] = useState(false);
  const [vkLoading, setVkLoading] = useState(false);
  const [vkGroups, setVkGroups] = useState<VkGroup[]>([]);
  const [vkSelectedGroup, setVkSelectedGroup] = useState<VkGroup | null>(null);
  const [vkToken, setVkToken] = useState('');
  const [showVkToken, setShowVkToken] = useState(false);
  const [vkError, setVkError] = useState('');
  const [vkConnecting, setVkConnecting] = useState(false);
  const [channelRef, setChannelRef] = useState('');
  const [connectError, setConnectError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [composerTools, setComposerTools] = useState<HTMLDivElement | null>(null);
  const editorContent = useRef<HTMLDivElement>(null);
  const [editorError, setEditorError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ label: string; percent?: number; failed?: boolean } | null>(null);
  const [activePublishPostId, setActivePublishPostId] = useState<string | null>(null);
  const [publishProgress, setPublishProgress] = useState<PublishingProgressResult | null>(null);
  const [progressUnavailable, setProgressUnavailable] = useState(false);
  const trackedPostId = activePublishPostId ?? (viewedPost?.status === 'publishing' ? viewedPost.id : null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | undefined>(undefined);

  const filteredVkGroups = vkGroups.filter(group =>
    `${group.name} ${group.screenName} ${group.id}`.toLocaleLowerCase().includes(vkSearch.trim().toLocaleLowerCase()),
  );

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const todayKey = isoLocal(new Date());
  const timeZoneLabel =
    timeZone.replace(/_/g, ' ') +
    ' · UTC' +
    (() => {
      const offset = -new Date().getTimezoneOffset();
      return (
        (offset >= 0 ? '+' : '−') +
        Math.floor(Math.abs(offset) / 60) +
        (offset % 60 ? ':' + pad(Math.abs(offset) % 60) : '')
      );
    })();

  const persistDraft = (value: EditorState | null) => {
    try {
      if (!userId) throw new Error('Account identity unavailable');
      if (value) localStorage.setItem(draftKey, JSON.stringify({ ...value, mediaPreviewUrl: undefined, mediaPreviewUrls: undefined }));
      else localStorage.removeItem(draftKey);
      setStorageError(false);
    } catch {
      setStorageError(true);
      return false;
    }
    setLocalDraft(value);
    return true;
  };

  useEffect(() => {
    if (!editor) return;
    if (JSON.stringify(editor) !== editorBaseline.current) persistDraft(editor.text.trim() ? editor : null);
    else if (localDraft && JSON.stringify(localDraft) !== JSON.stringify(editor)) persistDraft(null);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (JSON.stringify(editor) !== editorBaseline.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [editor]);

  liveEditor.current = editor;

  const closeEditor = () => {
    const editor = liveEditor.current;
    if (saving) return;
    if (
      editor &&
      JSON.stringify(editor) !== editorBaseline.current &&
      !window.confirm(
        'Закрыть редактор? Несохранённый текст останется на этом устройстве, если доступно локальное хранилище.',
      )
    )
      return;
    setPublishConfirm(false);
    setEditor(null);
  };

  const startEditor = (value: EditorState) => {
    let backup = localDraft;
    const saved = meta?.posts.find((post) => post.id === value.postId);
    if (saved && (saved.status === 'published' || saved.status === 'publishing')) {
      value = {
        ...value,
        mediaId: undefined,
        mediaPreviewUrl: undefined,
        mediaIds: undefined,
        mediaPreviewUrls: undefined,
        postId: null,
        ...nextSlot(),
        failure: 'Исходный пост уже отправлен или отправляется. Несохранённый текст восстановлен как новый черновик.',
      };
      persistDraft(value);
      backup = value;
    }
    if (
      backup &&
      backup.postId !== value.postId &&
      !window.confirm('Открыть другой пост? Незавершённый текст на этом устройстве будет удалён.')
    )
      return;
    if (backup && backup.postId !== value.postId) persistDraft(null);
    if (backup && backup.postId === value.postId) value = backup;
    setConflict(false);
    const openingPostId = value.postId;
    const openingChannelId = value.channelId;
    for (const photo of postPhotos(value).filter((photo) => !photo.url)) {
      void apiPost<{ previewUrl: string }>('/api/content-plan/media/confirm', { id: photo.id }).then(({ previewUrl }) => {
        setEditor((current) => current && current.postId === openingPostId && current.channelId === openingChannelId
          ? withPostPhotos(current, postPhotos(current).map((item) => item.id === photo.id ? { ...item, url: previewUrl } : item)) : current);
      }).catch(() => setEditorError('Не удалось открыть фото. Попробуйте загрузить его заново.'));
    }
    trackContentPlanEvent('content_plan_editor', backup && backup.postId === value.postId ? 'resume' : value.postId ? 'edit' : 'new');
    editorBaseline.current = JSON.stringify(value);
    setEditor(value);
    setPreviewOpen(false);
    setUploadProgress(null);
    setPublishProgress(null);
    setProgressUnavailable(false);
    setEditorError('');
    setSelectedDay(null);
    setViewedPostId(null);
    setPublishConfirm(false);
  };

  useEffect(() => {
    let current = true;
    apiGet<Meta>('/api/content-plan')
      .then((data) => {
        if (!current) return;
        setMeta(data);
        if (!viewTracked.current) {
          viewTracked.current = true;
          trackContentPlanEvent('content_plan_view', 'open');
        }
      })
      .catch((reason) => {
        if (!current) return;
        setError(
          reason instanceof ApiError && reason.status === 403
            ? reason.message
            : reason instanceof Error
              ? reason.message
              : 'Не удалось загрузить контент-план.',
        );
      });
    return () => { current = false; };
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const refreshMeta = () => {
    apiGet<Meta>('/api/content-plan')
      .then(setMeta)
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!trackedPostId) return;
    let stopped = false;
    let timer: number | undefined;
    const poll = async () => {
      let terminal = false;
      try {
        const result = await apiGet<PublishingProgressResult>(`/api/content-plan/posts/${trackedPostId}/progress`);
        if (stopped) return;
        setPublishProgress(current => current && ['failed', 'published'].includes(current.status) && result.status === 'publishing' ? current : result);
        setProgressUnavailable(false);
        terminal = result.status === 'published' || result.status === 'failed';
        if (terminal) refreshMeta();
      } catch {
        if (!stopped) setProgressUnavailable(true);
      }
      if (!stopped && !terminal) timer = window.setTimeout(() => void poll(), 1_000);
    };
    timer = window.setTimeout(() => void poll(), 300);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [trackedPostId]);

  useEffect(() => {
    const timer = window.setInterval(refreshMeta, 30_000);
    window.addEventListener('focus', refreshMeta);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshMeta);
    };
  }, []);

  useEffect(() => {
    if (
      !editor &&
      !selectedDay &&
      !channelsOpen &&
      !connectOpen &&
      !botOpen &&
      !vkOpen &&
      !publishConfirm &&
      !viewedPostId
    )
      return;
    const previous = document.activeElement as HTMLElement | null;
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('.cp-page [role="dialog"]'));
    const dialog = dialogs
      .sort(
        (a, b) =>
          Number(getComputedStyle(a.closest('.cp-modal-overlay, .cp-editor-overlay') || a).zIndex) -
          Number(getComputedStyle(b.closest('.cp-modal-overlay, .cp-editor-overlay') || b).zIndex),
      )
      .pop();
    if (!dialog) return;
    const focusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]',
        ),
      ).filter((element) => element.getClientRects().length);
    dialog.tabIndex = -1;
    (focusable()[0] || dialog).focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const keydown = (event: KeyboardEvent) => {
      if (document.querySelector('.cp-image-studio[open], .cp-channel-dialog[open], .cp-photo-viewer[open]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (saving || connecting || botSaving || vkConnecting) return;
        if (botOpen) closeBot();
        else if (vkOpen) closeVk();
        else if (connectOpen) setConnectOpen(false);
        else if (publishConfirm) setPublishConfirm(false);
        else if (channelsOpen) setChannelsOpen(false);
        else if (editor) closeEditor();
        else if (deleteConfirm) setDeleteConfirm(false);
        else if (viewedPostId) setViewedPostId(null);
        else setSelectedDay(null);
      }
      if (event.key === 'Tab') {
        const elements = focusable();
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (!first) {
          event.preventDefault();
          dialog.focus();
        } else if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      document.body.style.overflow = previousOverflow;
      previous?.focus();
    };
  }, [
    Boolean(editor),
    selectedDay,
    channelsOpen,
    connectOpen,
    botOpen,
    vkOpen,
    publishConfirm,
    viewedPostId,
    deleteConfirm,
    saving,
    connecting,
    botSaving,
    vkConnecting,
  ]);

  const showToast = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2800);
  };

  const editorChannel = meta && editor ? meta.channels.find((channel) => channel.id === editor.channelId) : undefined;
  const limit = editorChannel?.platform === 'vk' ? 16000 : editor?.mediaId ? 1024 : 4096;
  const canAttachPhoto = editorChannel?.status === 'connected' && editorChannel.canPost && (editorChannel.platform === 'vk' ? meta?.vkPhotoEnabled : meta?.mediaEnabled);
  const isVkEditor = editorChannel?.platform === 'vk';
  const editorPhotos = postPhotos(editor);
  const saveRules: SaveRules = async (channelId, rules, previousRules) => {
    const saved = await apiPatch<{ rules: string }>('/api/content-plan/writing-rules', { channelId: channelId || null, rules, previousRules });
    setMeta((current) => {
      if (!current) return current;
      if (!channelId) return { ...current, writingRules: saved.rules };
      return { ...current, channels: current.channels.map((channel) => channel.id === channelId
        ? { ...channel, writingRules: saved.rules }
        : channel) };
    });
    showToast('Правила сохранены');
  };
  const saveImageRules: SaveRules = async (channelId, rules, previousRules) => {
    const saved = await apiPatch<{ rules: string }>('/api/content-plan/image-rules', { channelId: channelId || null, rules, previousRules });
    setMeta(current => current && (channelId
      ? { ...current, channels: current.channels.map(channel => channel.id === channelId ? { ...channel, imageRules: saved.rules } : channel) }
      : { ...current, imageRules: saved.rules }));
    showToast('Правила изображения сохранены');
  };

  function focusPostText() {
    requestAnimationFrame(() => {
      editorContent.current?.querySelector<HTMLElement>('.cp-md-textarea, [contenteditable="true"]')?.focus();
    });
  }

  const platformLabel = isVkEditor ? 'ВКонтакте' : 'Telegram';
  const textLength = editor?.text.length ?? 0;

  async function stagePhoto(file: File, report?: (fraction: number | null, confirming: boolean) => void) {
    if (!['image/jpeg', 'image/png'].includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
      throw new Error('Выберите JPEG или PNG размером до 5 МБ.');
    }
    const upload = await apiPost<{ id: string; url: string; fields: Record<string, string> }>(
      '/api/content-plan/media/upload', { type: file.type }
    );
    const form = new FormData();
    for (const [name, value] of Object.entries(upload.fields)) form.append(name, value);
    form.append('file', file);
    await uploadPostMedia(upload.url, form, (fraction) => report?.(fraction, false));
    report?.(1, true);
    return apiPost<{ id: string; previewUrl: string }>('/api/content-plan/media/confirm', { id: upload.id });
  }

  function attachPhoto(photo: { id: string; previewUrl: string }) {
    setEditorError('');
    setEditor(current => {
      if (!current) return current;
      const vk = meta?.channels.find((channel) => channel.id === current.channelId)?.platform === 'vk';
      const previous = postPhotos(current);
      if (vk && previous.length >= 10) return current;
      return withPostPhotos(current, [...(vk ? previous : []), { id: photo.id, url: photo.previewUrl }]);
    });
  }

  const uploadPhotos = async (files: File[]) => {
    if (!editor || !canAttachPhoto || saving || !files.length) return;
    if (files.length + (isVkEditor ? editorPhotos.length : 0) > (isVkEditor ? 10 : 1)) {
      setEditorError(isVkEditor ? 'В карусели может быть не больше 10 фото.' : 'Выберите одно фото для Telegram.');
      return;
    }
    if (files.some((file) => !['image/jpeg', 'image/png'].includes(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024)) {
      setEditorError('Каждое фото должно быть JPEG или PNG размером до 5 МБ.');
      return;
    }
    setSaving(true);
    setEditorError('');
    let completed = 0;
    let completedBytes = 0;
    const totalBytes = files.reduce((total, file) => total + file.size, 0);
    setUploadProgress({ label: `Подготавливаем фото 1 из ${files.length}…`, percent: 0 });
    try {
      for (const file of files) {
        setUploadProgress({ label: `Загружаем фото ${completed + 1} из ${files.length}`, percent: Math.floor(completedBytes / totalBytes * 100) });
        attachPhoto(await stagePhoto(file, (fraction, confirming) => {
          setUploadProgress({
            label: `${confirming ? 'Проверяем' : 'Загружаем'} фото ${completed + 1} из ${files.length}`,
            percent: fraction === null ? undefined : Math.min(99, Math.floor((completedBytes + file.size * fraction) / totalBytes * 100))
          });
        }));
        completed++;
        completedBytes += file.size;
      }
      setUploadProgress({ label: `Загружено фото: ${completed} из ${files.length}`, percent: 100 });
    } catch (error) {
      setUploadProgress(current => current ? { ...current, label: `Не удалось загрузить фото ${completed + 1} из ${files.length}`, failed: true } : null);
      setEditorError(`Не удалось загрузить фото ${completed + 1} из ${files.length}. ` +
        (error instanceof Error ? error.message : 'Повторите загрузку.') + (completed ? ' Уже загруженные фото сохранены в редакторе.' : ''));
    } finally {
      setSaving(false);
    }
  };

  const openNew = (dateKey?: string) => {
    if (!meta) return;
    if (localDraft?.text.trim()) {
      startEditor(localDraft);
      showToast('Восстановлен незавершённый пост. Сохраните его или удалите, чтобы начать новый.');
      return;
    }
    const channelId =
      filter !== 'all' && meta.channels.some((channel) => channel.id === filter)
        ? filter
        : meta.channels.find((channel) => channel.status === 'connected' && channel.canPost)?.id || '';
    const slot = dateKey && dateKey !== todayKey ? { date: dateKey, time: '10:00' } : nextSlot();
    if (dateKey && dateKey !== todayKey) setMonth(startOfMonth(new Date(dateKey + 'T00:00:00')));
    startEditor({
      postId: null,
      channelId,
      date: slot.date,
      time: slot.time,
      text: '',
      failure: '',
    });
    setEditorError('');
  };

  const openEdit = (post: PlanPost) => {
    if (!meta) return;
    if (post.status === 'published' || post.status === 'publishing') {
      setSelectedDay(null);
      setViewedPostError('');
      setPublishProgress(null);
      setProgressUnavailable(false);
      trackContentPlanEvent('content_plan_editor', 'published');
      setViewedPostId(post.id);
      return;
    }
    const channel = meta.channels.find((item) => item.id === post.channelId);
    startEditor({
      postId: post.id,
      revision: post.revision,
      channelId: channel?.id || '',
      date: localDate(post.scheduledAt),
      time: localTime(post.scheduledAt),
      text: post.text,
      telegramHtml: post.telegramHtml,
      mediaId: post.mediaId,
      mediaPreviewUrl: post.mediaPreviewUrl,
      mediaIds: post.mediaIds,
      mediaPreviewUrls: post.mediaPreviewUrls,
      failure: post.error ? 'Прошлая публикация не удалась: ' + post.error : '',
    });
    setEditorError('');
  };

  const save = async (status: 'draft' | 'scheduled') => {
    if (status === 'scheduled' && !canPublish) {
      trackContentPlanEvent('content_plan_save_blocked', 'no_access');
      setEditorError(canManageChannels ? 'Для автопостинга нужен действующий тариф. Продлите доступ в разделе оплаты.' : 'Для автопостинга нужен действующий тариф владельца. Попросите его продлить доступ.');
      return;
    }
    if (!editor || !meta || saving) return;
    const channel = meta.channels.find((item) => item.id === editor.channelId);
    const text = editor.text.trim();
    if (!channel || channel.status !== 'connected' || !channel.canPost) {
      if (status === 'draft' && editor.text.trim() && !editor.postId) {
        if (!persistDraft(editor)) {
          trackContentPlanEvent('content_plan_save_blocked', 'local_storage');
          setEditorError('Не удалось сохранить текст на устройстве. Подключите канал и сохраните черновик на сервере.');
          return;
        }
        trackContentPlanEvent('content_plan_post_save', 'local_draft');
        setEditor(null);
        showToast('Черновик сохранён на этом устройстве. Подключите канал для публикации.');
      } else {
        trackContentPlanEvent('content_plan_save_blocked', 'no_channel');
        setEditorError('Выберите канал с доступом к публикации. Подключения доступны в разделе «Каналы».');
      }
      return;
    }
    if (!text) {
      trackContentPlanEvent('content_plan_save_blocked', 'no_text');
      setEditorError('Добавьте текст поста.');
      return;
    }
    if (text.length > limit) {
      trackContentPlanEvent('content_plan_save_blocked', 'too_long');
      setEditorError(`Текст длиннее лимита ${limit.toLocaleString('ru-RU')} символов.`);
      return;
    }
    let scheduledAt: string | null = null;
    if (editor.date && editor.time) {
      const local = new Date(`${editor.date}T${editor.time}:00`);
      if (Number.isNaN(local.getTime())) {
        trackContentPlanEvent('content_plan_save_blocked', 'date_invalid');
        setEditorError('Дата или время указаны неверно.');
        return;
      }
      scheduledAt = local.toISOString();
      if (status === 'scheduled' && local.getTime() < Date.now() - 60_000) {
        trackContentPlanEvent('content_plan_save_blocked', 'date_past');
        setEditorError('Дата публикации уже прошла.');
        return;
      }
    }
    if (status === 'scheduled' && !scheduledAt) {
      trackContentPlanEvent('content_plan_save_blocked', 'date_required');
      setEditorError('Выберите дату и время публикации.');
      return;
    }

    setSaving(true);
    setEditorError('');
    setEditor((current) => (current ? { ...current, failure: '' } : current));
    try {
      const payload = {
        expectedRevision: editor.revision,
        channelId: editor.channelId,
        text: editor.text,
        telegramHtml: editor.telegramHtml,
        mediaId: editor.mediaId ?? null,
        mediaIds: editorPhotos.map((photo) => photo.id),
        status,
        scheduledAt,
        timeZone,
      };
      const post = editor.postId
        ? await apiPatch<PlanPost>(`/api/content-plan/posts/${editor.postId}`, payload)
        : await apiPost<PlanPost>('/api/content-plan/posts', payload);
      setMeta((current) => {
        if (!current) return current;
        const exists = current.posts.some((item) => item.id === post.id);
        return {
          ...current,
          posts: exists ? current.posts.map((item) => (item.id === post.id ? post : item)) : [...current.posts, post],
        };
      });
      if (post.scheduledAt) setMonth(startOfMonth(new Date(post.scheduledAt)));
      persistDraft(null);
      setEditor(null);
      showToast(status === 'draft' ? 'Черновик сохранён' : 'Пост запланирован');
    } catch (reason) {
      setConflict(reason instanceof ApiError && reason.status === 409);
      setEditorError(reason instanceof Error ? reason.message : 'Не удалось сохранить пост.');
    } finally {
      setSaving(false);
    }
  };

  const publishNowAction = async () => {
    if (!canPublish) {
      setEditorError(canManageChannels ? 'Для публикации нужен действующий тариф. Продлите доступ в разделе оплаты.' : 'Для публикации нужен действующий тариф владельца. Попросите его продлить доступ.');
      return;
    }
    if (!editor || !meta || saving) return;
    const channel = meta.channels.find((item) => item.id === editor.channelId);
    const text = editor.text.trim();
    if (!channel || channel.status !== 'connected' || !channel.canPost) {
      setEditorError('Выберите канал с доступом к публикации.');
      return;
    }
    if (!text) {
      setEditorError('Добавьте текст поста.');
      return;
    }
    if (text.length > limit) {
      setEditorError(`Текст длиннее лимита ${limit.toLocaleString('ru-RU')} символов.`);
      return;
    }

    setSaving(true);
    setEditorError('');
    setEditor((current) => (current ? { ...current, failure: '' } : current));
    let postId = editor.postId;
    let revision = editor.revision;
    try {
      if (!postId) {
        const created = await apiPost<PlanPost>('/api/content-plan/posts', {
          channelId: editor.channelId,
          text: editor.text,
          telegramHtml: editor.telegramHtml,
          mediaId: editor.mediaId ?? null,
          mediaIds: editorPhotos.map((photo) => photo.id),
          status: 'draft',
          scheduledAt: new Date().toISOString(),
          timeZone,
        });
        postId = created.id;
        revision = created.revision;
        setMeta((current) => (current ? { ...current, posts: [...current.posts, created] } : current));
        setEditor((current) => (current ? { ...current, postId: created.id, revision: created.revision } : current));
      }
      // Сначала сохраняем текущую версию: публикация принимает только id поста.
      else {
        const updated = await apiPatch<PlanPost>(`/api/content-plan/posts/${postId}`, {
          expectedRevision: editor.revision,
          channelId: editor.channelId,
          text: editor.text,
          telegramHtml: editor.telegramHtml,
          mediaId: editor.mediaId ?? null,
          mediaIds: editorPhotos.map((photo) => photo.id),
          status: 'draft',
          scheduledAt: new Date().toISOString(),
          timeZone,
        });
        revision = updated.revision;
        setEditor(current => current ? { ...current, revision: updated.revision } : current);
        setMeta((current) =>
          current
            ? {
                ...current,
                posts: current.posts.map((item) => (item.id === updated.id ? updated : item)),
              }
            : current,
        );
      }
      setPublishProgress({ status: 'publishing', error: '', progress: { phase: 'preparing', total: editorPhotos.length,
        completed: 0, current: 0, attempt: 0, maxAttempts: channel.platform === 'vk' ? 3 : 1 } });
      setProgressUnavailable(false);
      setActivePublishPostId(postId);
      const post = await apiPost<PlanPost>(`/api/content-plan/posts/${postId}/publish`, { expectedRevision: revision });
      setMeta((current) =>
        current
          ? {
              ...current,
              posts: current.posts.map((item) => (item.id === post.id ? post : item)),
            }
          : current,
      );
      setEditor(null);
      persistDraft(null);
      setPublishConfirm(false);
      showToast('Опубликовано в ' + (channel.platform === 'vk' ? 'ВКонтакте' : 'Telegram'));
    } catch (reason) {
      setPublishProgress(current => current?.progress ? { ...current, status: 'failed', progress: { ...current.progress, phase: 'failed' } } : current);
      setConflict(reason instanceof ApiError && reason.status === 409);
      setEditorError(reason instanceof Error ? reason.message : 'Не удалось опубликовать пост.');
    } finally {
      setActivePublishPostId(null);
      setSaving(false);
    }
  };

  const removePublishedPost = async (scope: 'all' | 'local') => {
    if (!viewedPost || viewedPost.status !== 'published' || saving || !deleteConfirm || scope !== deleteScope) return;
    const platform = viewedPost.platform === 'vk' ? 'ВКонтакте' : 'Telegram';
    const postId = viewedPost.id;
    setSaving(true);
    setViewedPostError('');
    try {
      await apiDelete('/api/content-plan/posts/' + postId + '?scope=' + scope);
      setMeta((current) => current ? { ...current, posts: current.posts.filter((post) => post.id !== postId) } : current);
      setViewedPostId(null);
      showToast(scope === 'local' ? 'Пост удалён только из Соцстата' : 'Публикация удалена из ' + platform + ' и Соцстата');
    } catch (reason) {
      setViewedPostError(reason instanceof Error ? reason.message : 'Не удалось удалить публикацию. Запись сохранена в контент-плане.');
    } finally {
      setSaving(false);
    }
  };

  const removePost = async () => {
    if (!editor || saving) return;
    if (!editor.postId) {
      if (!window.confirm('Удалить незавершённый пост с этого устройства?')) return;
      if (persistDraft(null)) trackContentPlanEvent('content_plan_post_delete', 'local_draft');
      setEditor(null);
      return;
    }
    if (!window.confirm('Удалить этот пост?')) return;
    setSaving(true);
    setEditorError('');
    try {
      await apiDelete('/api/content-plan/posts/' + editor.postId);
      setMeta((current) =>
        current
          ? {
              ...current,
              posts: current.posts.filter((post) => post.id !== editor.postId),
            }
          : current,
      );
      setEditor(null);
      persistDraft(null);
      showToast('Пост удалён');
    } catch (reason) {
      setEditorError(reason instanceof Error ? reason.message : 'Не удалось удалить пост.');
    } finally {
      setSaving(false);
    }
  };

  const backToConnections = () => {
    if (connecting || botSaving || vkConnecting) return;
    setChannelsOpen(true);
    setConnectOpen(false);
    setBotOpen(false);
    setVkOpen(false);
    vkRequest.current += 1;
    setBotToken('');
    setVkToken('');
    setShowBotToken(false);
    setShowVkToken(false);
    setBotError('');
    setConnectError('');
    setVkError('');
  };

  const closeConnections = () => {
    if (connecting || botSaving || vkConnecting) return;
    backToConnections();
    setChannelsOpen(false);
  };

  const closeBot = () => {
    if (botSaving) return;
    setBotOpen(false);
    setBotToken('');
    setShowBotToken(false);
    setBotError('');
  };

  const saveBot = async () => {
    if (!botToken.trim() || botSaving) return;
    trackContentPlanEvent('content_plan_connection_step', 'bot_submit');
    const firstBot = !meta?.telegramBot.configured;
    setBotSaving(true);
    setBotError('');
    try {
      const bot = await apiPost<TelegramBot>('/api/content-plan/bot/telegram', {
        token: botToken,
      });
      setMeta((current) => (current ? { ...current, telegramBot: bot } : current));
      setBotOpen(false);
      setBotToken('');
      setShowBotToken(false);
      showToast(firstBot ? 'Бот подключён. Теперь добавьте канал.' : 'Бот обновлён: @' + bot.username);
      if (firstBot || botReturnToChannel) {
        setConnectError('');
        setConnectOpen(true);
      }
      refreshMeta();
    } catch (reason) {
      setBotError(reason instanceof Error ? reason.message : 'Не удалось подключить бота.');
    } finally {
      setBotSaving(false);
    }
  };

  const disconnectBot = async () => {
    if (!meta?.telegramBot.configured || botSaving) return;
    if (!window.confirm('Отключить бота? Каналы нужно будет проверить заново.')) return;
    setBotSaving(true);
    setBotError('');
    try {
      await apiDelete('/api/content-plan/bot/telegram');
      setMeta((current) =>
        current
          ? {
              ...current,
              telegramBot: {
                configured: false,
                username: '',
                url: '',
                name: '',
                status: null,
                error: '',
              },
            }
          : current,
      );
      setBotOpen(false);
      setBotToken('');
      setShowBotToken(false);
      showToast('Бот отключён');
      refreshMeta();
    } catch (reason) {
      setBotError(reason instanceof Error ? reason.message : 'Не удалось отключить бота.');
    } finally {
      setBotSaving(false);
    }
  };

  const openTelegramChannel = () => {
    if (!meta) return;
    trackContentPlanEvent('content_plan_connection_step', 'telegram_channel');
    setChannelsOpen(true);
    setBotReturnToChannel(true);
    setChannelRef('');
    if (!meta.telegramBot.configured || meta.telegramBot.status !== 'connected') {
      trackContentPlanEvent('content_plan_connection_step', 'telegram_bot');
      setBotError('');
      setBotOpen(true);
      return;
    }
    setConnectError('');
    setConnectOpen(true);
  };

  const openVk = async () => {
    trackContentPlanEvent('content_plan_connection_step', 'vk_group');
    setChannelsOpen(true);
    setVkSearch('');
    setVkOpen(true);
    const request = ++vkRequest.current;
    setVkLoading(true);
    setVkError('');
    setVkGroups([]);
    setVkSelectedGroup(null);
    setVkToken('');
    setShowVkToken(false);
    try {
      const data = await apiGet<VkGroupsData>('/api/content-plan/vk/groups');
      if (request === vkRequest.current) setVkGroups(data.items);
    } catch (reason) {
      if (request === vkRequest.current) setVkError(reason instanceof Error ? reason.message : 'Не удалось загрузить группы ВК.');
    } finally {
      if (request === vkRequest.current) setVkLoading(false);
    }
  };

  const closeVk = () => {
    if (vkConnecting) return;
    vkRequest.current += 1;
    setVkOpen(false);
    setVkSelectedGroup(null);
    setVkToken('');
    setShowVkToken(false);
    setVkError('');
  };

  const connectVk = async () => {
    if (!vkSelectedGroup || !vkToken.trim() || vkConnecting) return;
    trackContentPlanEvent('content_plan_connection_step', 'vk_submit');
    setVkConnecting(true);
    setVkError('');
    try {
      const channel = await apiPost<PlanChannel>('/api/content-plan/channels/vk', {
        groupId: vkSelectedGroup.id,
        token: vkToken,
      });
      setMeta((current) =>
        current
          ? {
              ...current,
              channels: [...current.channels.filter((item) => item.id !== channel.id), channel],
            }
          : current,
      );
      setVkOpen(false);
      setVkSelectedGroup(null);
      setVkToken('');
      setShowVkToken(false);
      showToast('Группа подключена: ' + channel.title);
    } catch (reason) {
      setVkError(reason instanceof Error ? reason.message : 'Не удалось подключить группу.');
    } finally {
      setVkConnecting(false);
    }
  };

  const connectChannel = async () => {
    if (!channelRef.trim() || connecting) return;
    trackContentPlanEvent('content_plan_connection_step', 'telegram_submit');
    setConnecting(true);
    setConnectError('');
    try {
      const channel = await apiPost<PlanChannel>('/api/content-plan/channels/telegram', { ref: channelRef });
      setMeta((current) =>
        current
          ? {
              ...current,
              channels: [...current.channels.filter((item) => item.id !== channel.id), channel],
            }
          : current,
      );
      setConnectOpen(false);
      setChannelRef('');
      showToast('Канал подключён: ' + channel.title);
    } catch (reason) {
      setConnectError(reason instanceof Error ? reason.message : 'Не удалось подключить канал.');
    } finally {
      setConnecting(false);
    }
  };

  const disconnectChannel = async (channel: PlanChannel) => {
    if (!window.confirm(`Отключить «${channel.title}» от публикации?`)) return;
    try {
      await apiDelete('/api/content-plan/channels/' + channel.id);
      setMeta((current) =>
        current
          ? {
              ...current,
              channels: current.channels.filter((item) => item.id !== channel.id),
            }
          : current,
      );
      if (filter === channel.id) setFilter('all');
      if (editor?.channelId === channel.id) setEditor((current) => (current ? { ...current, channelId: '' } : current));
      showToast('Канал отключён');
    } catch (reason) {
      showToast(reason instanceof Error ? reason.message : 'Не удалось отключить канал.');
    }
  };

  if (error) {
    return (
      <div className="content-page cp-page">
        <div className="content-message content-error">{error}</div>
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="content-page cp-page">
        <div className="content-message">Загружаем контент-план…</div>
      </div>
    );
  }

  const channelPosts = meta.posts.filter((post) => filter === 'all' || post.channelId === filter);
  const monthPosts = channelPosts.filter(
    (post) =>
      post.scheduledAt &&
      new Date(post.scheduledAt).getFullYear() === month.getFullYear() &&
      new Date(post.scheduledAt).getMonth() === month.getMonth(),
  );
  const drafts = channelPosts.filter((post) => post.status === 'draft');
  const failed = channelPosts.filter((post) => post.status === 'failed');
  const brokenChannels = meta.channels.filter((channel) => channel.status !== 'connected' || !channel.canPost);
  const matches = (post: PlanPost) =>
    (view === 'drafts' || statusFilter === 'all' || post.status === statusFilter) &&
    (!search.trim() ||
      (post.text + ' ' + (meta.channels.find((channel) => channel.id === post.channelId)?.title || ''))
        .toLowerCase()
        .includes(search.trim().toLowerCase()));
  const visiblePosts = (view === 'drafts' ? drafts : statusFilter === 'failed' ? failed : monthPosts)
    .filter(matches)
    .sort((a, b) => (a.scheduledAt || '9999').localeCompare(b.scheduledAt || '9999'));
  const cells = calendarCells(month);
  const previewHtml = editor
    ? !isVkEditor && editor.telegramHtml !== undefined
      ? normalizeTelegramRichText(editor.telegramHtml).html.replace(/\n/g, '<br>')
      : renderContentPlanMarkdown(editor.text, editorChannel?.platform || 'telegram')
    : '';
  const currentPost = meta.posts.find((post) => post.id === editor?.postId);
  const dayPosts = selectedDay ? postsOnDay(channelPosts.filter(matches), selectedDay, 'all') : [];
  const renderPostRow = (post: PlanPost) => {
    const channel = meta.channels.find((item) => item.id === post.channelId);
    return (
      <button className="cp-list-post" type="button" key={post.id} onClick={() => openEdit(post)}>
        <span className="cp-list-date">{post.scheduledAt ? formatDateTime(post.scheduledAt) : 'Без даты'}</span>
        <span className="cp-list-content cp-list-main">
          <span className="cp-list-summary">
            <PostThumbnail post={post} />
            <span className="cp-list-copy">
              <strong>{titleFrom(post.text)}</strong>
              <small className="cp-platform-line"><PlatformIcon platform={post.platform} />{channel?.title || 'Канал отключён'}</small>
            </span>
          </span>
          {post.error && <small className="cp-channel-error">{post.error}</small>}
        </span>
        <span className={'cp-post-status cp-status-label ' + post.status}>{STATUS_LABELS[post.status]}</span>
        <ChevronRight size={16} />
      </button>
    );
  };

  return (
    <div className="content-page cp-page">
      <div className="cp-head">
        <div>
          <div className="cp-eyebrow">
            <CalendarClock size={14} /> Публикации
          </div>
          <h2>Контент-план <span className="beta-badge">Beta</span></h2>
        </div>
        <div className="cp-actions">
          {adminOnly && canManageChannels && (
            <span className="content-tag">
              <ShieldCheck size={13} /> Только для админов
            </span>
          )}
          {canManageChannels && <button className="secondary-button" type="button" onClick={() => { trackContentPlanEvent('content_plan_channels', 'open'); setChannelsOpen(true); }}>
            <Settings2 size={16} /> Каналы <span className="cp-count">{meta.channels.length}</span>
          </button>}
          <button className="primary-button" type="button" onClick={() => openNew(todayKey)}>
            <Plus size={16} /> Новый пост
          </button>
        </div>
      </div>

      {!canPublish && (
        <div className="cp-recovery" role="status">
          <div><strong>Автопостинг доступен с действующим тарифом</strong><p>Черновики можно сохранять. Для публикации сейчас или по расписанию {canManageChannels ? 'продлите доступ.' : 'владельцу нужно продлить доступ.'}</p></div>
          {canManageChannels ? <Link className="secondary-button" to="/payment">Выбрать тариф</Link> : <span>Попросите владельца продлить доступ.</span>}
        </div>
      )}

      {localDraft && !editor && (
        <div className="cp-recovery">
          <div>
            <strong>Незавершённый пост на этом устройстве</strong>
            <p>{titleFrom(localDraft.text)}</p>
          </div>
          <button className="secondary-button" type="button" onClick={() => startEditor(localDraft)}>
            Продолжить
          </button>
          <button
            className="cp-icon-button"
            type="button"
            aria-label="Удалить незавершённый пост"
            onClick={() => {
              if (window.confirm('Удалить незавершённый пост с этого устройства?') && persistDraft(null)) {
                trackContentPlanEvent('content_plan_post_delete', 'local_draft');
              }
            }}
          >
            <Trash2 size={16} />
          </button>
        </div>
      )}
      {storageError && (
        <div className="cp-error" role="alert">
          Браузер не разрешил сохранить текст на устройстве. Не закрывайте страницу до сохранения в канал.
        </div>
      )}
      {(failed.length > 0 || brokenChannels.length > 0) && (
        <div className="cp-attention">
          <AlertCircle size={20} />
          <div>
            <strong>Требуется внимание</strong>
            <p>
              {failed.length > 0 ? `Ошибок публикации: ${failed.length}. ` : ''}
              {brokenChannels.length > 0 ? `Проверьте доступ к каналам: ${brokenChannels.length}.` : ''}
            </p>
          </div>
          {failed.length > 0 && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                if (view !== 'list') trackContentPlanEvent('content_plan_view_mode', 'list');
                setView('list');
                setStatusFilter('failed');
                setSearch('');
              }}
            >
              Показать ошибки
            </button>
          )}
          {brokenChannels.length > 0 && canManageChannels && (
            <button className="secondary-button" type="button" onClick={() => { trackContentPlanEvent('content_plan_channels', 'open'); setChannelsOpen(true); }}>
              Проверить каналы
            </button>
          )}
        </div>
      )}

      <div className="cp-workspace-bar">
        <div className="cp-view-tabs" role="group" aria-label="Вид плана">
          <button
            type="button"
            aria-pressed={view === 'calendar'}
            className={view === 'calendar' ? 'active' : ''}
            onClick={() => {
              if (view !== 'calendar') trackContentPlanEvent('content_plan_view_mode', 'calendar');
              setView('calendar');
              setStatusFilter('all');
              setSearch('');
            }}
          >
            <CalendarClock size={16} /> Календарь
          </button>
          <button
            type="button"
            aria-pressed={view === 'list'}
            className={view === 'list' ? 'active' : ''}
            onClick={() => {
              if (view !== 'list') trackContentPlanEvent('content_plan_view_mode', 'list');
              setView('list');
              setStatusFilter('all');
            }}
          >
            <List size={16} /> Список
          </button>
          <button
            type="button"
            aria-pressed={view === 'drafts'}
            className={view === 'drafts' ? 'active' : ''}
            onClick={() => {
              if (view !== 'drafts') trackContentPlanEvent('content_plan_view_mode', 'drafts');
              setView('drafts');
              setStatusFilter('all');
            }}
          >
            Черновики <span className="cp-count">{drafts.length}</span>
          </button>
        </div>
        <span className="cp-timezone">Время: {timeZoneLabel}</span>
      </div>
      <div className="cp-toolbar">
        <div className="cp-filter-fields">
          <div className="cp-filter-row" role="group" aria-label="Канал">
            <span className="cp-filter-caption" aria-hidden="true">Канал</span>
            <div className="cp-filters">
              <button type="button" className="cp-filter" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                {filter === 'all' && <Check size={16} aria-hidden="true" />}
                Все каналы
              </button>
              {meta.channels.map((channel) => (
                <button key={channel.id} type="button" className="cp-filter" aria-pressed={filter === channel.id} onClick={() => setFilter(channel.id)}>
                  <ChannelAvatar badge channel={channel} />
                  <span>{channel.title}</span>
                  {filter === channel.id && <Check size={16} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </div>
          {view !== 'calendar' && (
            <input
              type="search"
              aria-label="Поиск постов"
              placeholder="Найти пост…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          )}
        </div>
        {view !== 'drafts' && !(view === 'list' && statusFilter === 'failed') && (
          <div className="cp-month">
            <button
              className="cp-icon-button"
              type="button"
              aria-label="Предыдущий месяц"
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
            >
              <ChevronLeft size={18} />
            </button>
            <strong>
              {MONTHS[month.getMonth()]} {month.getFullYear()}
            </strong>
            <button
              className="cp-icon-button"
              type="button"
              aria-label="Следующий месяц"
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
            >
              <ChevronRight size={18} />
            </button>
            <button
              className="secondary-button cp-today"
              type="button"
              onClick={() => setMonth(startOfMonth(new Date()))}
            >
              Сегодня
            </button>
          </div>
        )}
      </div>
      {view === 'list' && statusFilter === 'failed' && (
        <p className="cp-muted">Ошибки публикации за всё время · с учётом выбранного канала</p>
      )}
      {view !== 'drafts' && statusFilter !== 'failed' && (
        <div className="cp-stats">
          <span>За {MONTHS[month.getMonth()].toLowerCase()}:</span>
          <span>
            <b>{monthPosts.filter((post) => post.status === 'scheduled').length}</b> запланировано
          </span>
          <span>
            <b>{monthPosts.filter((post) => post.status === 'published').length}</b> опубликовано
          </span>
        </div>
      )}
      {!meta.channels.length && canManageChannels && (
        <div className="cp-onboarding">
          <div>
            <strong>Подключите канал для первой публикации</strong>
            <p>Выберите Telegram или ВКонтакте. Написать черновик можно уже сейчас.</p>
          </div>
          <button className="secondary-button" type="button" onClick={() => { trackContentPlanEvent('content_plan_channels', 'open'); setChannelsOpen(true); }}>
            Выбрать площадку
          </button>
        </div>
      )}
      {view === 'calendar' ? (
        <section className="cp-calendar" aria-label="Календарь публикаций">
          <div className="cp-dow-row">
            {DOW.map((day) => (
              <div className="cp-dow" key={day}>
                {day}
              </div>
            ))}
          </div>
          <div className="cp-cells">
            {cells.map((cell) => {
              const posts = postsOnDay(channelPosts.filter(matches), cell.key, 'all');
              return (
                <div
                  key={cell.key}
                  className={'cp-day' + (cell.inMonth ? '' : ' other') + (cell.key === todayKey ? ' today' : '')}
                >
                  <div className="cp-day-top">
                    <button
                      className="cp-day-select"
                      type="button"
                      aria-label={`Публикации: ${formatDayKey(cell.key)}, ${posts.length}`}
                      onClick={() => setSelectedDay(cell.key)}
                    >
                      <span className="cp-day-num">{cell.date.getDate()}</span>
                    </button>
                    <button
                      className="cp-add-day"
                      type="button"
                      aria-label={`Добавить пост: ${formatDayKey(cell.key)}`}
                      onClick={() => openNew(cell.key)}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  {posts.slice(0, 2).map((post) => {
                    const channel = meta.channels.find((item) => item.id === post.channelId);
                    return (
                      <button
                        key={post.id}
                        className={'cp-post ' + post.status}
                        type="button"
                        onClick={() => openEdit(post)}
                        title={STATUS_LABELS[post.status] + ' · ' + (channel?.title || 'Канал отключён')}
                      >
                        <span className="cp-post-content">
                          <PostThumbnail post={post} />
                          <span className="cp-post-channel-row">
                            <ChannelAvatar badge channel={{ platform: post.platform, avatar: channel?.avatar ?? '' }} />
                            <span className="cp-post-channel-name">{channel?.title || 'Канал отключён'}</span>
                          </span>
                          <span className="cp-post-title">{titleFrom(post.text)}</span>
                          <span className="cp-post-footer">
                            <span className={'cp-post-status cp-status-label ' + post.status}>
                              {STATUS_LABELS[post.status]}
                            </span>
                            <span className="cp-post-time">{post.scheduledAt ? formatTime(post.scheduledAt) : ''}</span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                  {posts.length > 2 && (
                    <button type="button" className="cp-more" onClick={() => setSelectedDay(cell.key)}>
                      Ещё {posts.length - 2}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <section
          className="cp-post-list cp-list"
          aria-label={view === 'drafts' ? 'Все черновики' : 'Публикации списком'}
        >
          {visiblePosts.length ? (
            visiblePosts.map(renderPostRow)
          ) : (
            <div className="cp-list-empty cp-empty-state">
              <CalendarClock size={32} />
              <h3>{view === 'drafts' ? 'Черновиков пока нет' : 'Постов не найдено'}</h3>
              <p>
                {search || statusFilter !== 'all'
                  ? 'Измените поиск или фильтры.'
                  : 'Добавьте пост или выберите другой канал.'}
              </p>
              <button className="secondary-button" type="button" onClick={() => openNew(todayKey)}>
                <Plus size={16} /> Написать пост
              </button>
            </div>
          )}
        </section>
      )}

      {selectedDay && (
        <div className="cp-modal-overlay" onClick={() => setSelectedDay(null)}>
          <section
            className="cp-modal cp-day-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Публикации дня"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="cp-modal-head">
              <div>
                <h3>{formatDayKey(selectedDay)}</h3>
                <p className="cp-modal-subtitle">Публикаций: {dayPosts.length} · с учётом фильтров</p>
              </div>
              <button
                className="cp-icon-button"
                type="button"
                aria-label="Закрыть"
                onClick={() => setSelectedDay(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="cp-day-posts cp-day-list">
              {dayPosts.length ? (
                dayPosts.map(renderPostRow)
              ) : (
                <p className="cp-muted">На этот день пока ничего не запланировано.</p>
              )}
            </div>
            <div className="cp-modal-actions">
              <button className="primary-button" type="button" onClick={() => openNew(selectedDay)}>
                <Plus size={16} /> Добавить пост
              </button>
            </div>
          </section>
        </div>
      )}
      {canManageChannels && (channelsOpen || connectOpen || botOpen || vkOpen) && (
        <div className="cp-modal-overlay cp-connection-overlay" onClick={closeConnections}>
          <section className={'cp-modal cp-connections-modal cp-channels-modal' + (connectOpen || botOpen || vkOpen ? ' cp-connection-form-modal' : '')} role="dialog" aria-modal="true"
            aria-label="Каналы и доступ" onClick={event => event.stopPropagation()}>
            <div className="cp-connections-heading">
              <div>
                <h3>{vkOpen ? 'Подключить группу ВК' : botOpen ? (meta.telegramBot.configured ? 'Настроить Telegram-бота' : 'Подключить Telegram-бота') : connectOpen ? 'Подключить канал Telegram' : 'Каналы и доступ'}</h3>
                {!connectOpen && !botOpen && !vkOpen && <p>Подключайте площадки и управляйте публикацией.</p>}
                {vkOpen && !vkSelectedGroup && <p>Выберите сообщество, в котором вы администратор.</p>}
              </div>
              <button className="cp-icon-button" type="button" aria-label="Закрыть" disabled={connecting || botSaving || vkConnecting} onClick={closeConnections}><X size={20} /></button>
            </div>
            <div className="cp-connections-body">
            {connectOpen || botOpen || vkOpen ? <>
              {connectOpen && <div className="cp-connection-flow">
                {meta.telegramBot.configured ? (
                  <>
                    <div className="cp-current-bot">
                      <i className="cp-dot telegram" />
                      <span>
                        Публикует{' '}
                        <a href={meta.telegramBot.url} target="_blank" rel="noreferrer">
                          @{meta.telegramBot.username}
                        </a>
                      </span>
                      <button
                        type="button"
                        disabled={connecting}
                        onClick={() => {
                          setConnectOpen(false);
                          setBotReturnToChannel(true);
                          setBotError('');
                          setBotOpen(true);
                        }}
                      >
                        Заменить
                      </button>
                    </div>
                    <p className="cp-connection-hint">Добавьте бота в администраторы канала с правом «Публиковать сообщения», затем вставьте ссылку на канал.</p>
                    {meta.telegramBot.error && <div className="cp-error">{meta.telegramBot.error}</div>}
                    <label className="cp-field">
                      <span>Канал</span>
                      <input
                        autoFocus
                        disabled={connecting}
                        value={channelRef}
                        onChange={(event) => setChannelRef(event.target.value)}
                        placeholder="@channel или https://t.me/channel"
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void connectChannel();
                        }}
                      />
                    </label>
                    {connectError && <div className="cp-error" role="alert">{connectError}</div>}
                    <div className="cp-modal-actions">
                      <button className="secondary-button" type="button" disabled={connecting} onClick={() => setConnectOpen(false)}>
                        Назад
                      </button>
                      <button
                        className="primary-button"
                        type="button"
                        disabled={connecting || !channelRef.trim()}
                        onClick={() => void connectChannel()}
                      >
                        <Send size={15} /> {connecting ? 'Проверяем…' : 'Подключить'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="cp-modal-empty">
                      <span className="cp-modal-icon">
                        <Bot size={22} />
                      </span>
                      <h4>Сначала подключите бота</h4>
                      <p>Он будет публиковать посты в канал. Создать бота можно за минуту в BotFather.</p>
                    </div>
                    <div className="cp-modal-actions">
                      <button className="secondary-button" type="button" disabled={connecting} onClick={() => setConnectOpen(false)}>
                        Назад
                      </button>
                      <button
                        className="primary-button"
                        type="button"
                        onClick={() => {
                          setConnectOpen(false);
                          setBotReturnToChannel(true);
                          setBotError('');
                          setBotOpen(true);
                        }}
                      >
                        Подключить бота
                      </button>
                    </div>
                  </>
                )}
              </div>}
              {vkOpen && <div className="cp-connection-flow">
                {vkLoading ? (
                  <p className="cp-muted">Загружаем группы…</p>
                ) : vkSelectedGroup ? (
                  <>
                    <div className="cp-vk-selected">
                      <span className="cp-vk-ava"><PlatformIcon platform="vk" /></span>
                      <div className="cp-vk-main">
                        <strong>{vkSelectedGroup.name}</strong>
                        <small>
                          vk.com/{vkSelectedGroup.screenName || vkSelectedGroup.id} ·{' '}
                          {vkSelectedGroup.membersCount.toLocaleString('ru-RU')} участников
                        </small>
                      </div>
                    </div>
                    <label className="cp-field">
                      <span>Ключ доступа сообщества</span>
                      <div className="cp-token-wrap">
                        <input
                          type="text"
                          name="vk-community-key"
                          className={!showVkToken && vkToken ? 'cp-secret-masked' : undefined}
                          autoCapitalize="none"
                          autoCorrect="off"
                          disabled={vkConnecting}
                          value={vkToken}
                          onChange={(event) => setVkToken(event.target.value)}
                          placeholder="vk1.a…"
                          autoComplete="off"
                          spellCheck={false}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') void connectVk();
                          }}
                        />
                        <button
                          className="cp-token-toggle"
                          type="button"
                          aria-label={showVkToken ? 'Скрыть ключ' : 'Показать ключ'}
                          aria-pressed={showVkToken}
                          title={showVkToken ? 'Скрыть ключ' : 'Показать ключ'}
                          onClick={() => setShowVkToken((value) => !value)}
                        >
                          {showVkToken ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </label>
                    <a className="secondary-button cp-key-source" href={`https://vk.com/club${vkSelectedGroup.id}?act=tokens`} target="_blank" rel="noopener noreferrer">
                      Получить ключ в ВК <ExternalLink size={14} aria-hidden="true" />
                    </a>
                    <details className="cp-connection-help">
                      <summary>Какие права нужны</summary>
                      <ol>
                        <li>Нажмите «Получить ключ в ВК». В открывшемся разделе нажмите «Создать ключ».</li>
                        <li>Создайте ключ с правом «Управление сообществом» и «Стена», если оно доступно.</li>
                        <li>Скопируйте ключ и вставьте в поле выше.</li>
                      </ol>
                      <p>Ключ сохраняется в зашифрованном виде. Его можно отозвать в настройках сообщества. Через него доступна публикация текста. Для фото нужен доступ профиля ВК.</p>
                    </details>
                    {vkError && <div className="cp-error" role="alert">{vkError}</div>}
                    <div className="cp-modal-actions">
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={vkConnecting}
                        onClick={() => {
                          setVkSelectedGroup(null);
                          setVkToken('');
                          setShowVkToken(false);
                          setVkError('');
                        }}
                      >
                        Назад
                      </button>
                      <button
                        className="primary-button"
                        type="button"
                        disabled={vkConnecting || !vkToken.trim()}
                        onClick={() => void connectVk()}
                      >
                        {vkConnecting ? 'Подключаем…' : 'Подключить'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {vkError && <div className="cp-error" role="alert">{vkError}</div>}
                    {vkGroups.length > 0 && <label className="cp-field cp-group-search">
                      <span>Найти сообщество</span>
                      <input type="search" value={vkSearch} onChange={event => setVkSearch(event.target.value)} placeholder="Название или адрес группы" />
                    </label>}
                    {vkError && <div className="cp-vk-recovery"><button className="secondary-button" type="button" onClick={() => void openVk()}>Повторить загрузку</button><a href="/app/account">Подключить ВК в профиле</a></div>}
                    {vkGroups.length ? (
                      <div className="cp-vk-list">
                        {filteredVkGroups.map((group) => (
                          <div className="cp-vk-group" key={group.id}>
                            <span className="cp-vk-ava"><PlatformIcon platform="vk" /></span>
                            <div className="cp-vk-main">
                              <strong>{group.name}</strong>
                              <small>
                                vk.com/{group.screenName || group.id} · {group.membersCount.toLocaleString('ru-RU')}{' '}
                                участников
                              </small>
                            </div>
                            <button
                              className="secondary-button cp-vk-connect"
                              type="button"
                              onClick={() => {
                                setVkSelectedGroup(group);
                                setVkToken('');
                                setShowVkToken(false);
                                setVkError('');
                              }}
                            >
                              Подключить
                            </button>
                          </div>
                        ))}
                        {filteredVkGroups.length === 0 && <p className="cp-muted">Ничего не найдено. Попробуйте другое название или адрес.</p>}
                      </div>
                    ) : (
                      !vkError && <p className="cp-muted">Вы не администратор ни одной группы ВК.</p>
                    )}
                    <div className="cp-modal-actions">
                      <button className="secondary-button" type="button" onClick={closeVk}>
                        Назад
                      </button>
                    </div>
                  </>
                )}
              </div>}
              {botOpen && <div className="cp-connection-flow">
                {meta.telegramBot.configured && (
                  <div className="cp-current-bot">
                    <i className="cp-dot telegram" />
                    <span>
                      Сейчас подключён{' '}
                      <a href={meta.telegramBot.url} target="_blank" rel="noreferrer">
                        @{meta.telegramBot.username}
                      </a>
                    </span>
                    <a href={meta.telegramBot.url} target="_blank" rel="noreferrer">
                      Открыть
                    </a>
                  </div>
                )}
                {meta.telegramBot.configured && (
                  <p className="cp-bot-note">Новый токен заменит текущего бота; каналы нужно будет проверить.</p>
                )}
                <label className="cp-field">
                  <span>Токен бота</span>
                  <div className="cp-token-wrap">
                    <input
                      type="text"
                      name="telegram-bot-token"
                      className={!showBotToken && botToken ? 'cp-secret-masked' : undefined}
                      autoCapitalize="none"
                      autoCorrect="off"
                      autoFocus
                      disabled={botSaving}
                      value={botToken}
                      onChange={(event) => setBotToken(event.target.value)}
                      placeholder="123456:ABC…"
                      autoComplete="off"
                      spellCheck={false}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void saveBot();
                      }}
                    />
                    <button
                      className="cp-token-toggle"
                      type="button"
                      aria-label={showBotToken ? 'Скрыть токен' : 'Показать токен'}
                      aria-pressed={showBotToken}
                      title={showBotToken ? 'Скрыть токен' : 'Показать токен'}
                      onClick={() => setShowBotToken((value) => !value)}
                    >
                      {showBotToken ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </label>
                <p className="cp-bot-note">Токен сохраняется в зашифрованном виде.</p>
                <details className="cp-connection-help">
                  <summary>Как создать бота и получить токен</summary>
                  <ol>
                    <li>Откройте <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> и отправьте <code>/newbot</code>.</li>
                    <li>Задайте имя и адрес бота. Скопируйте полученный токен в поле выше.</li>
                  </ol>
                  <p>После подключения добавьте бота в администраторы канала с правом «Публиковать сообщения». Отозвать токен можно в BotFather.</p>
                </details>
                {botError && <div className="cp-error" role="alert">{botError}</div>}
                <div className="cp-modal-actions">
                  {meta.telegramBot.configured && (
                    <button className="cp-danger" type="button" disabled={botSaving} onClick={() => void disconnectBot()}>
                      Отключить бота
                    </button>
                  )}
                  <button className="secondary-button" type="button" disabled={botSaving} onClick={closeBot}>
                    Назад
                  </button>
                  <button
                    className="primary-button"
                    type="button"
                    disabled={botSaving || !botToken.trim()}
                    onClick={() => void saveBot()}
                  >
                    {botSaving ? 'Проверяем…' : meta.telegramBot.configured ? 'Сохранить' : 'Подключить'}
                  </button>
                </div>
              </div>}
            </> : <>
                <div className="cp-add-platforms">
                  <button type="button" onClick={openTelegramChannel}>
                    <span className="cp-platform-tile"><PlatformIcon platform="telegram" /></span>
                    <span><strong>Добавить канал Telegram</strong><small>Публикация через вашего бота</small></span><Plus size={20} />
                  </button>
                  <button type="button" onClick={() => void openVk()}>
                    <span className="cp-platform-tile"><PlatformIcon platform="vk" /></span>
                    <span><strong>Добавить группу ВК</strong><small>Выберите ваше сообщество</small></span><Plus size={20} />
                  </button>
                </div>
                <section className="cp-connected-section">
                  <div className="cp-section-heading"><h4>Подключённые площадки</h4><span>{meta.channels.length}</span></div>
                  {meta.channels.length ? <ul className="cp-connected-list">
                    {meta.channels.map(channel => {
                      const ready = channel.status === 'connected' && channel.canPost;
                      return <li key={channel.id}>
                        <span className="cp-platform-tile"><PlatformIcon platform={channel.platform} /></span>
                        <div className="cp-connected-identity"><strong>{channel.title}</strong><small>{channel.handle || (channel.platform === 'vk' ? 'ВКонтакте' : 'Telegram')}</small>
                          <span className={'cp-access-state' + (ready ? '' : ' warning')}>{ready ? <Check size={13} /> : <AlertCircle size={13} />}{ready ? 'Готов к публикации' : 'Нет доступа к публикации'}</span>
                          {channel.error && <p className="cp-channel-error">{channel.error}</p>}
                        </div>
                        <div className="cp-connected-actions">
                          {!ready && <button className="secondary-button" type="button" onClick={() => {
                            if (channel.platform === 'vk') void openVk();
                            else { openTelegramChannel(); setChannelRef(channel.handle || ''); }
                          }}>Исправить доступ</button>}
                          <button className="cp-disconnect-button" type="button" aria-label={'Отключить ' + channel.title} onClick={() => void disconnectChannel(channel)}>Отключить</button>
                        </div>
                      </li>;
                    })}
                  </ul> : <div className="cp-connections-empty"><Send size={25} /><strong>Добавьте первую площадку</strong><p>Выберите Telegram или ВКонтакте выше, чтобы начать планировать публикации.</p></div>}
                </section>
                <section className="cp-connected-bot">
                  <span className="cp-platform-tile"><Bot size={22} /></span>
                  <div className="cp-connected-identity"><strong>Telegram-бот{meta.telegramBot.configured ? ' · @' + meta.telegramBot.username : ''}</strong>
                    <small>{!meta.telegramBot.configured ? 'Нужен для публикации в каналы Telegram' : meta.telegramBot.status === 'connected' ? 'Подключён · публикует в ваши каналы' : meta.telegramBot.error || 'Нужно восстановить доступ'}</small>
                  </div>
                  <button className="secondary-button" type="button" onClick={() => { setBotReturnToChannel(false); setBotError(''); setBotOpen(true); }}>
                    {meta.telegramBot.configured ? 'Настроить' : 'Подключить бота'}
                  </button>
                </section>
            </>}
            </div>
          </section>
        </div>
      )}
      {viewedPost && (
        <div className="cp-modal-overlay" onClick={() => {
          if (!saving) {
            if (deleteConfirm) setDeleteConfirm(false);
            else setViewedPostId(null);
          }
        }}>
          <section
            className="cp-modal cp-view-post"
            role="dialog"
            aria-modal="true"
            aria-label={deleteConfirm ? 'Удаление публикации' : 'Просмотр публикации'}
            aria-busy={saving}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="cp-modal-head cp-view-head">
              <div className="cp-modal-heading">
                <span className="cp-view-platform" aria-hidden="true">
                  <PlatformIcon platform={viewedPost.platform} />
                </span>
                <div>
                  <h3>{deleteConfirm ? 'Удалить публикацию?' : STATUS_LABELS[viewedPost.status]}</h3>
                  <p className="cp-modal-subtitle">
                    {meta.channels.find((channel) => channel.id === viewedPost.channelId)?.title || 'Канал отключён'} ·{' '}
                    {viewedPost.scheduledAt ? formatDateTime(viewedPost.scheduledAt) : 'Без даты'}
                  </p>
                </div>
              </div>
              <button
                className="cp-icon-button"
                type="button"
                aria-label="Закрыть"
                disabled={saving}
                onClick={() => {
                  if (deleteConfirm) setDeleteConfirm(false);
                  else setViewedPostId(null);
                }}
              >
                <X size={18} />
              </button>
            </div>
            <div className="cp-view-body">
              {deleteConfirm ? (
                <fieldset className="cp-delete-options" disabled={saving}>
                  <legend>Выберите, откуда удалить пост</legend>
                  <label className="cp-delete-option">
                    <input type="radio" name="published-delete-scope" value="local"
                      checked={deleteScope === 'local'} onChange={() => setDeleteScope('local')} />
                    <span><strong>Только из контент-плана</strong>
                      <small>Пост останется в {viewedPost.platform === 'vk' ? 'ВКонтакте' : 'Telegram'}. Восстановить запись в контент-плане нельзя.</small></span>
                  </label>
                  <label className="cp-delete-option">
                    <input type="radio" name="published-delete-scope" value="all"
                      checked={deleteScope === 'all'} onChange={() => setDeleteScope('all')} />
                    <span><strong>Из контент-плана и {viewedPost.platform === 'vk' ? 'ВКонтакте' : 'Telegram'}</strong>
                      <small>Пост будет удалён и из {viewedPost.platform === 'vk' ? 'сообщества' : 'канала'}. Отменить удаление нельзя.</small></span>
                  </label>
                </fieldset>
              ) : (
                <article className="cp-view-card">
                  <PostPhotoCarousel photos={viewedPhotos} />
                  <div
                    className="cp-preview-text"
                    dangerouslySetInnerHTML={{
                      __html: viewedPost.telegramHtml !== undefined && viewedPost.platform === 'telegram'
                        ? normalizeTelegramRichText(viewedPost.telegramHtml).html.replace(/\n/g, '<br>')
                        : renderContentPlanMarkdown(viewedPost.text, viewedPost.platform),
                    }}
                  />
                </article>
              )}
              {!deleteConfirm && viewedPost.status === 'publishing' && publishProgress?.progress && <PostUploadProgress
                {...publishingProgressView(publishProgress.progress, viewedPost.platform === 'vk' ? 'ВКонтакте' : 'Telegram')}
                note={progressUnavailable ? 'Не удалось обновить прогресс. Ожидаем результат публикации.' : undefined} />}
              {(viewedPostError || viewedPost.error) && (
                <div className="cp-error" role="alert">
                  {viewedPostError || viewedPost.error}
                  {viewedPost.platform === 'vk' && !saving && (
                    <p><a href={`${import.meta.env.VITE_API_BASE ?? ''}/api/auth/vk/publishing-start`}>Обновить доступ профиля ВК</a></p>
                  )}
                </div>
              )}
            </div>
            {viewedPost.status === 'published' && (
              deleteConfirm ? <div className="cp-view-foot cp-delete-actions">
                <button className="secondary-button" type="button" disabled={saving}
                  onClick={() => setDeleteConfirm(false)}>Отмена</button>
                <button className="cp-delete-submit" type="button" disabled={saving || !deleteScope}
                  onClick={() => { if (deleteScope) void removePublishedPost(deleteScope); }}>
                  {saving ? 'Удаляем…' : 'Удалить'}
                </button>
              </div> : <div className="cp-view-foot">
                {viewedPost.externalUrl && /^https?:\/\//.test(viewedPost.externalUrl) && (
                  <a className={'cp-view-open ' + viewedPost.platform} href={viewedPost.externalUrl} target="_blank" rel="noreferrer">
                    <span className="cp-view-open-mark" aria-hidden="true">
                      <PlatformIcon platform={viewedPost.platform} />
                    </span>
                    <span className="cp-view-open-label">
                      Открыть в {viewedPost.platform === 'vk' ? 'ВКонтакте' : 'Telegram'}
                    </span>
                    <ExternalLink size={16} aria-hidden="true" />
                  </a>
                )}
                <button className="cp-delete-trigger" type="button" disabled={saving}
                  onClick={() => { setDeleteScope(null); setDeleteConfirm(true); }}>
                  <Trash2 size={16} aria-hidden="true" /> Удалить…
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {editor && (
        <div className="cp-editor-overlay cp-wizard-overlay" onClick={closeEditor}>
          <aside className="cp-editor cp-editor-wide cp-post-editor cp-post-wizard cp-compact-composer" data-preview={previewOpen} role="dialog"
            aria-modal="true" aria-label="Редактор поста" onClick={event => event.stopPropagation()}>
            <div className="cp-editor-head">
              <div>
                <h3>{editor.postId ? 'Редактировать пост' : 'Новый пост'}</h3>
                {currentPost && <span className="cp-muted">{STATUS_LABELS[currentPost.status]}</span>}
              </div>
              <button className="cp-icon-button" type="button" aria-label="Закрыть" onClick={closeEditor}>
                <X size={16} />
              </button>
            </div>
            <div className="cp-editor-body" ref={editorContent}>
              {editor.failure && <div className="cp-error">{editor.failure}</div>}
              <div className="cp-compact-layout">
              <div className="cp-compact-main">
              <section className="cp-compact-channel" aria-label="Канал публикации">
                <PostChannelPicker channels={meta.channels} selectedId={editor.channelId} disabled={saving}
                  onConnect={canManageChannels ? () => setChannelsOpen(true) : undefined} onSelect={channel => {
                    if (channel.platform === 'telegram' && editorPhotos.length > 1) return false;
                    setEditorError('');
                    setEditor(current => current ? { ...current, channelId: channel.id } : current);
                    return true;
                  }} />
                {canManageChannels && editorChannel && (editorChannel.status !== 'connected' || !editorChannel.canPost) && (
                  <div className="cp-editor-note">
                    <AlertCircle size={16} aria-hidden="true" />
                    <span>У выбранной площадки нет доступа к публикации.</span>
                    <button type="button" className="cp-bot-action" disabled={saving} onClick={() => { trackContentPlanEvent('content_plan_channels', 'open'); setChannelsOpen(true); }}>
                      Исправить доступ
                    </button>
                  </div>
                )}
              </section>
              <section className="cp-compact-compose" aria-label="Текст и фото">
                <div className="cp-compact-heading">
                  <h3>Текст поста</h3>
                  <div className="cp-composer-tools"><div ref={setComposerTools} />
                  <button type="button" className="secondary-button cp-compact-preview-toggle"
                    aria-expanded={previewOpen} aria-controls="cp-composer-preview"
                    onClick={() => setPreviewOpen(current => !current)}>
                    {previewOpen ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                    {previewOpen ? 'Скрыть' : 'Предпросмотр'}
                  </button>
                  </div>
                </div>
                  <PostTextGenerator tools={composerTools} key={`${editor.postId || 'new'}:${editor.channelId}`}
                    platform={isVkEditor ? 'vk' : 'telegram'} caption={Boolean(editor.mediaId)}
                    disabled={saving} text={editor.text} channel={editorChannel} commonRules={meta.writingRules}
                    onSaveRules={saveRules}
                    onInsert={(text) => { setEditor((current) => current ? {
                      ...current,
                      text,
                      telegramHtml: isVkEditor ? undefined : text.replace(/&/g, '&amp;')
                        .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')
                    } : current); focusPostText(); }}
                  />
                  <div className="cp-wizard-copy">
                  <div className="cp-compose-label">
                    <span className={textLength > limit ? 'over' : ''}>{textLength.toLocaleString('ru-RU')} / {limit.toLocaleString('ru-RU')}</span>
                  </div>
                  {!isVkEditor ? <TelegramPostEditor key={editor.postId || 'new'}
                    text={editor.text} html={editor.telegramHtml} disabled={saving}
                    onChange={(text, telegramHtml) => setEditor((current) => current ? { ...current, text, telegramHtml } : current)} /> : (
                    <textarea
                      disabled={saving}
                      aria-label="Текст поста"
                      className="cp-md-textarea"
                      value={editor.text}
                      onChange={(event) => setEditor({ ...editor, text: event.target.value, telegramHtml: undefined })}
                      placeholder="Напишите пост…"
                    />
                  )}
                  </div>
                  <section className="cp-wizard-photo" aria-label="Фото к посту">
                    {editorPhotos.length > 0 && <h4>Вложения <small>{isVkEditor ? `${editorPhotos.length} / 10` : '1 фото'}</small></h4>}
                    {editorPhotos.length ? <>
                      {isVkEditor ? <PostPhotoOrder photos={editorPhotos} disabled={saving}
                        onChange={photos => setEditor(current => current ? withPostPhotos(current, photos) : current)} />
                        : <PostPhotoCarousel photos={editorPhotos} />}
                    </> : null}
                    {uploadProgress && <PostUploadProgress {...uploadProgress} />}
                    <div className="cp-wizard-photo-actions">
                    {canAttachPhoto && (
                      <label className="secondary-button cp-photo-picker">
                        <input type="file" aria-label={isVkEditor ? 'Добавить фото в карусель' : editor.mediaId ? 'Заменить фото' : 'Добавить фото'} accept="image/jpeg,image/png"
                          multiple={isVkEditor} disabled={saving || Boolean(isVkEditor && editorPhotos.length >= 10)} onChange={(event) => {
                          const files = Array.from(event.currentTarget.files ?? []);
                          event.currentTarget.value = '';
                          void uploadPhotos(files);
                        }} />
                        <ImagePlus size={16} aria-hidden="true" /> {isVkEditor ? 'Добавить фото' : editor.mediaId ? 'Заменить' : 'Загрузить'}
                      </label>
                    )}
                    {editor.mediaId && !isVkEditor && (
                      <button className="cp-icon-button" aria-label="Удалить фото" type="button" disabled={saving}
                        onClick={() => setEditor(withPostPhotos(editor, []))}><Trash2 size={16} /></button>
                    )}
                      {canAttachPhoto && meta.imageGenerationEnabled && <PostImageGenerator key={editor.channelId} channelId={editor.channelId}
                        disabled={saving || Boolean(isVkEditor && editorPhotos.length >= 10)} hasPhoto={!isVkEditor && Boolean(editor.mediaId)} commonRules={meta.imageRules ?? ''}
                        channelRules={editorChannel?.imageRules ?? ''} onSaveRules={saveImageRules} onStage={stagePhoto} onAttach={attachPhoto} />}
                    </div>
                    <p className="cp-photo-hint">{canAttachPhoto
                      ? (isVkEditor ? 'До 10 фото · JPEG или PNG · до 5 МБ каждое' : 'Одно фото · JPEG или PNG · до 5 МБ')
                      : 'Фото доступно для подключённого канала с загрузкой изображений.'}</p>
                  </section>
              </section>

              <section className="cp-compact-schedule" aria-label="Время публикации">
                <div className="cp-wizard-publish-settings">
                  <h3>Время публикации</h3>
              <div className="cp-editor-row">
                <label className="cp-field">
                  <span>Дата</span>
                  <input
                    disabled={saving}
                    type="date"
                    value={editor.date}
                    onChange={(event) => setEditor({ ...editor, date: event.target.value })}
                  />
                </label>
                <label className="cp-field">
                  <span>Время</span>
                  <input
                    disabled={saving}
                    type="time"
                    value={editor.time}
                    onChange={(event) => setEditor({ ...editor, time: event.target.value })}
                  />
                </label>
              </div>
                  <p>{timeZoneLabel}</p>
                </div>
              </section>
              </div>
              <section id="cp-composer-preview" className="cp-compact-preview" aria-label="Предпросмотр поста" hidden={!previewOpen}>
                  <h3>Предпросмотр</h3>
                  <div className="cp-preview">

                    <div className="cp-preview-head">
                      <span className={'cp-preview-ava' + (isVkEditor ? ' vk' : '')}>{isVkEditor ? 'VK' : 'TG'}</span>
                      <div>
                        <strong>{editorChannel?.title || 'Канал'}</strong>
                        <small>{platformLabel} · предпросмотр</small>
                      </div>
                    </div>
                    <PostPhotoCarousel photos={editorPhotos} />
                    <div
                      className="cp-preview-text"
                      dangerouslySetInnerHTML={{
                        __html: previewHtml || '<span class="cp-muted">Текст поста появится здесь.</span>',
                      }}
                    />

                  </div>
              </section>
              </div>
              {!canPublish && <p className="cp-muted">Публикация сейчас и по расписанию доступна с действующим тарифом. {canManageChannels ? <Link to="/payment">Выбрать тариф</Link> : <span>Попросите владельца продлить доступ.</span>}</p>}
              {storageError && <p className="cp-error" role="alert">Текст не сохранился на этом устройстве. Сохраните черновик.</p>}
              {editorError && <div className="cp-error" role="alert">{editorError}</div>}
              {conflict && <button className="secondary-button" type="button" disabled={saving} onClick={async () => {
                try {
                  await navigator.clipboard.writeText(editor.text);
                  const data = await apiGet<Meta>('/api/content-plan');
                  setMeta(data); persistDraft(null); setEditor(null); setConflict(false);
                  showToast('Ваш текст скопирован. Откройте актуальный пост из плана.');
                } catch { setEditorError('Не удалось скопировать текст или обновить план. Скопируйте текст вручную и обновите страницу.'); }
              }}>Скопировать мой текст и обновить план</button>}
            </div>
            <div className="cp-editor-foot cp-composer-footer">
              <div className="cp-draft-actions">
                {(editor.postId || editor.text.trim() || editor.mediaId) && (
                  <button className="cp-editor-delete" type="button" onClick={() => void removePost()}
                    aria-label={editor.postId ? 'Удалить пост' : 'Удалить черновик'} disabled={saving}><Trash2 size={16} /></button>
                )}
                <button className="secondary-button" type="button" disabled={saving || !editor.text.trim()}
                  onClick={() => void save('draft')}>Сохранить черновик</button>
              </div>
              <div className="cp-editor-actions">
                <button className="secondary-button" type="button"
                  disabled={!canPublish || saving || !editor.text.trim() || textLength > limit || !editorChannel ||
                    editorChannel.status !== 'connected' || !editorChannel.canPost ||
                    Boolean(editor.mediaId && isVkEditor && !meta.vkPhotoEnabled)}
                  onClick={() => setPublishConfirm(true)}>Опубликовать сейчас</button>
                <button className="primary-button" type="button"
                  disabled={!canPublish || saving || !editor.text.trim() || textLength > limit || !editorChannel ||
                    editorChannel.status !== 'connected' || !editorChannel.canPost || !editor.date || !editor.time ||
                    Boolean(editor.mediaId && isVkEditor && !meta.vkPhotoEnabled)}
                  onClick={() => void save('scheduled')}>
                  {saving ? 'Подождите…' : currentPost?.status === 'scheduled' ? 'Сохранить изменения' : 'Запланировать'}
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {publishConfirm && editor && (
        <div
          className="cp-modal-overlay cp-confirm-overlay"
          onClick={() => {
            if (!saving) setPublishConfirm(false);
          }}
        >
          <section
            className="cp-modal cp-publish-confirm"
            role="dialog"
            aria-modal="true"
            aria-label="Подтверждение публикации"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="cp-modal-head">
              <h3>Опубликовать сейчас?</h3>
            </div>
            <div className="cp-publish-destination">
              <span className={'cp-preview-ava' + (isVkEditor ? ' vk' : '')} aria-hidden="true">{isVkEditor ? 'VK' : 'TG'}</span>
              <div><small>Канал публикации</small><strong>{editorChannel?.title}</strong></div>
              <span>{platformLabel}</span>
            </div>
            <div className="cp-publish-scroll">
              <article className="cp-publish-card">
                <PostPhotoCarousel photos={editorPhotos} />
                <div className="cp-preview-text" dangerouslySetInnerHTML={{ __html: previewHtml }} />
              </article>
            </div>
            {publishProgress?.progress && <PostUploadProgress {...publishingProgressView(publishProgress.progress, platformLabel)}
              note={progressUnavailable ? 'Не удалось обновить прогресс. Ожидаем результат публикации.' : undefined} />}
            {editorError && (
              <div className="cp-error" role="alert">
                {editorError}
              </div>
            )}
            <div className="cp-modal-actions">
              <button
                className="secondary-button"
                type="button"
                disabled={saving}
                onClick={() => setPublishConfirm(false)}
              >
                Вернуться
              </button>
              <button
                className="primary-button"
                type="button"
                disabled={!canPublish || saving}
                onClick={() => void publishNowAction()}
              >
                <Send size={16} aria-hidden="true" /> {saving ? 'Публикуем…' : 'Опубликовать сейчас'}
              </button>
            </div>
          </section>
        </div>
      )}

      {toast && (
        <div className="cp-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
