import { VkStatsNotice } from '../components/VkStatsNotice';
import { SurveyCard } from '../components/SurveyCard';
import { CompetitorsPanel } from '../components/CompetitorsPanel';
import {
  ArrowDownUp,
  ArrowLeftRight,
  BarChart3,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  ExternalLink,
  FileDown,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Users,
  CircleHelp,
  LockKeyhole
} from 'lucide-react';
import { Button } from '@alfalab/core-components-button';
import { CalendarInput } from '@alfalab/core-components-calendar-input';
import { Select } from '@alfalab/core-components-select';
import { Segment, SegmentedControl } from '@alfalab/core-components-segmented-control';
import { lazy, FormEvent, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, apiGet, apiPost } from '../api/client';
import type { AnalyticsPeriod, CommunityAnalytics, ReportPassState, SavedGroup, TelegramAnalytics, VkGroup, VkListResponse, YoutubeChannel } from '../api/types';
import { PlatformAccessLock } from '../components/AccessLock';
import { AnalyticsPreviewView } from '../components/AnalyticsPreview';
import { highlightReportPassOffer, isReportPassFor, ReportPassNotice } from '../components/ReportPass';
import { AnalyticsLanding, type AnalyticsChannel, type AnalyticsPlatform, analyticsExamples } from '../components/AnalyticsLanding';
import { AnalyticsKpi as KpiCard } from '../components/AnalyticsKpi';
import { PlatformSegmentTitle } from '../components/PlatformSegmentTitle';
import { QuickSourceTrackingButton, SourceTrackingControl } from '../components/SourceTracking';
import { PostCard } from '../components/PostCard';
import { FormatRankingPanel } from '../components/FormatRankingPanel';
import { PostingTimesPanel } from '../components/PostingTimesPanel';
import { Tooltip } from '@alfalab/core-components-tooltip';
import { YoutubeAnalyticsView } from '../components/YoutubeAnalyticsView';
import { SubscriberHistoryPanel } from '../components/SubscriberHistoryPanel';
import { SubscriptionFlowPanel } from '../components/SubscriptionFlowPanel';
import { PostViewsCurvePanel } from '../components/PostViewsCurvePanel';
import { TelegramPage } from './TelegramPage';
import { getChange } from '../utils/change';
import { reachBreakdown } from '../utils/reachBreakdown';
import { formatDate, MAX_CUSTOM_PERIOD_DAYS } from '../utils/date';
import { appHref } from '../utils/appPaths';
import { buildReportPath } from '../utils/reportFile';
import { detectPlatform, matchesVkGroup, normalizeVkQuery, vkSearchQuery } from '../utils/sourceQuery';
import { trackPdfReportOpen, trackPreviewUnlock, type PreviewUnlockTarget } from '../utils/visit';

type ChartMetric = 'views' | 'activity' | 'comments' | 'engagement';
type AnalyticsSection = 'summary' | 'audience' | 'posts' | 'competitors';
type AnalyticsPostSort = 'likes' | 'reposts' | 'comments' | 'actions' | 'views' | 'er' | 'reach' | 'bookmarks' | 'date';
type AnalyticsPostListFilter = 'all' | 'media' | 'photo' | 'video' | 'gif' | 'text';
type AnalyticsPost = CommunityAnalytics['wall']['topPosts'][number];

const AnalyticsChart = lazy(() => import('../components/AnalyticsChart'));
const VIEWS_CHART_TITLE = 'Средние просмотры поста по дате публикации';
const VIEWS_CHART_NOTE = 'Просмотры на момент загрузки данных. Свежие публикации ещё набирают просмотры. Дни без публикаций показаны пропусками.';
const RECENT_GROUPS_STORAGE_KEY = 'socstat.analytics.recent-groups';
const MAX_RECENT_GROUPS = 5;

const periods: Array<{ key: AnalyticsPeriod; label: string }> = [
  { key: 'week', label: 'Последние 7 дней' },
  { key: 'twoWeek', label: 'Последние 14 дней' },
  { key: 'month', label: 'Последние 30 дней' },
  { key: 'currentMonth', label: 'Текущий месяц' },
  { key: 'previousMonth', label: 'Предыдущий месяц' },
  { key: 'custom', label: 'Произвольный период' }
];
const quickPeriodKeys: AnalyticsPeriod[] = ['week', 'month', 'currentMonth'];
const quickPeriodLabels: Partial<Record<AnalyticsPeriod, string>> = { week: '7 дней', month: '30 дней', currentMonth: 'Текущий месяц' };
const otherPeriodOptions = periods
  .filter((item) => !quickPeriodKeys.includes(item.key))
  .map((item) => ({ key: item.key, content: item.label }));

const chartMetrics: Array<{ key: ChartMetric; label: string }> = [
  { key: 'views', label: 'Просмотры поста' },
  { key: 'activity', label: 'Реакции' },
  { key: 'comments', label: 'Комментарии на пост' },
  { key: 'engagement', label: 'ER' }
];

const analyticsPostSortOptions: Array<{ key: AnalyticsPostSort; label: string }> = [
  { key: 'likes', label: 'Лайки' },
  { key: 'reposts', label: 'Репосты' },
  { key: 'comments', label: 'Комментарии' },
  { key: 'actions', label: 'Все реакции' },
  { key: 'views', label: 'Просмотры' },
  { key: 'reach', label: 'Охват поста' },
  { key: 'bookmarks', label: 'Сохранения' },
  { key: 'er', label: 'ER' },
  { key: 'date', label: 'Дата' }
];
const analyticsPostSortSelectOptions = analyticsPostSortOptions.map((option) => ({
  key: option.key,
  content: option.label
}));
const analyticsPostFilterOptions: Array<{ key: AnalyticsPostListFilter; label: string }> = [
  { key: 'all', label: 'Все' },
  { key: 'media', label: 'С вложениями' },
  { key: 'photo', label: 'Фото' },
  { key: 'video', label: 'Видео' },
  { key: 'gif', label: 'GIF' },
  { key: 'text', label: 'Без вложений' }
];
const ANALYTICS_POSTS_PAGE_SIZE = 18;
const analyticsLoadingSteps = [
  { label: 'Получаем данные сообщества' },
  { label: 'Загружаем статистику VK' },
  { label: 'Анализируем публикации' },
  { label: 'Собираем отчёт' }
];
const youtubeLoadingSteps = [
  { label: 'Получаем данные канала' },
  { label: 'Загружаем список видео' },
  { label: 'Считаем результативность' },
  { label: 'Собираем обзор' }
];

function formatNumber(value: number | null, maximumFractionDigits = 0) {
  if (value === null) return '—';
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits }).format(value);
}

function formatPercent(value: number | null) {
  if (value === null) return 'Недоступно';
  const absoluteValue = Math.abs(value);
  const maximumFractionDigits = absoluteValue > 0 && absoluteValue < 0.01 ? 4 : absoluteValue > 0 && absoluteValue < 0.1 ? 3 : 1;
  return `${formatNumber(value, maximumFractionDigits)}%`;
}

function formatDatePickerValue(value: string) {
  if (!value) return '';
  const [year, month, day] = value.split('-');
  return year && month && day ? `${day}.${month}.${year}` : '';
}

function formatShortDate(value: string) {
  const [year, month, day] = value.split('-');
  return year && month && day ? `${day}.${month}.${year.slice(-2)}` : '-';
}

function formatIsoDate(value: Date) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const normalizeQuery = normalizeVkQuery;

function getPostActions(post: AnalyticsPost) {
  return post.likes + post.reposts + post.comments;
}

function getAnalyticsPostSortValue(post: AnalyticsPost, sort: AnalyticsPostSort) {
  if (sort === 'date') return new Date(post.date).getTime();
  if (sort === 'actions') return getPostActions(post);
  return post[sort] ?? 0;
}

function matchesAnalyticsPostFilter(post: AnalyticsPost, filter: AnalyticsPostListFilter) {
  if (filter === 'all') return true;
  if (filter === 'media') return post.media.length > 0;
  if (filter === 'text') return post.media.length === 0;
  return post.media.some((item) => item.type === filter);
}

function plural(value: number, one: string, few: string, many: string) {
  const mod10 = Math.abs(value) % 10;
  const mod100 = Math.abs(value) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function parseDayLabel(value: string) {
  const [day, month, year] = value.split('.');
  return `${year}-${month}-${day}`;
}

function periodLabel(dateFrom: string, dateTo: string) {
  return `${formatDate(dateFrom)} — ${formatDate(dateTo)}`;
}

type AnalyticsPageProps = {
  groups: SavedGroup[];
  hasPaidAccess: boolean;
  isTrialActive: boolean;
  isAdmin?: boolean;
  activeTo?: string;
  reportPass?: ReportPassState | null;
  onAccountChange?: () => void;
};

export function AnalyticsPage(props: AnalyticsPageProps) {
  const [searchParams] = useSearchParams();

  if (searchParams.get('platform') === 'telegram' && searchParams.get('channel')) {
    return <TelegramPage groups={props.groups} isAdmin={props.isAdmin} hasPaidAccess={props.hasPaidAccess} activeTo={props.activeTo} reportPass={props.reportPass ?? null} onAccountChange={props.onAccountChange} />;
  }

  return <CommunityAnalyticsPage {...props} />;
}

function CommunityAnalyticsPage({
  groups,
  hasPaidAccess,
  isTrialActive,
  isAdmin = false,
  activeTo,
  reportPass: accountReportPass = null,
  onAccountChange
}: AnalyticsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const groupIdParam = searchParams.get('groupId');
  const platformParam = searchParams.get('platform');
  const analyticsPlatform = platformParam === 'youtube' || platformParam === 'telegram' ? platformParam : 'vk';
  const [searchPlatform, setSearchPlatform] = useState<AnalyticsPlatform>(analyticsPlatform);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<AnalyticsChannel[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<AnalyticsChannel | null>(null);
  const [recentGroups, setRecentGroups] = useState<AnalyticsChannel[]>([]);
  const [isCommunityPickerOpen, setIsCommunityPickerOpen] = useState(true);
  const [period, setPeriod] = useState<AnalyticsPeriod>('month');
  const [customDateFrom, setCustomDateFrom] = useState('');
  const [customDateTo, setCustomDateTo] = useState('');
  const [analytics, setAnalytics] = useState<CommunityAnalytics | null>(null);
  const [analyticsSection, setAnalyticsSection] = useState<AnalyticsSection>(searchParams.get('section') === 'competitors' ? 'competitors' : 'summary');
  const [analyticsPostSort, setAnalyticsPostSort] = useState<AnalyticsPostSort>('likes');
  const [analyticsPostListFilter, setAnalyticsPostListFilter] = useState<AnalyticsPostListFilter>('all');
  const [visibleAnalyticsPostsCount, setVisibleAnalyticsPostsCount] = useState(ANALYTICS_POSTS_PAGE_SIZE);
  const [message, setMessage] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isLoadingAnalytics, setIsLoadingAnalytics] = useState(false);
  const [analyticsLoadingStep, setAnalyticsLoadingStep] = useState(0);
  // YouTube без доступа: вместо отчёта — явный блок про оплату.
  const [isPlatformLocked, setIsPlatformLocked] = useState(false);
  // Бесплатный полный отчёт: ref нужен loadAnalytics сразу после включения, до перерисовки.
  const [reportPass, setReportPass] = useState<ReportPassState | null>(accountReportPass);
  const reportPassRef = useRef(reportPass);
  reportPassRef.current = reportPass;
  const [isActivatingPass, setIsActivatingPass] = useState(false);
  useEffect(() => setReportPass(accountReportPass), [accountReportPass]);

  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(RECENT_GROUPS_STORAGE_KEY) ?? '[]') as AnalyticsChannel[];
      if (Array.isArray(saved)) setRecentGroups(saved.filter((group) => group.id !== undefined).map((group) => ({ ...group, platform: group.platform ?? 'vk' })).slice(0, MAX_RECENT_GROUPS));
    } catch {
      window.localStorage.removeItem(RECENT_GROUPS_STORAGE_KEY);
    }
  }, []);

  const mapSavedGroups = (sourceGroups: SavedGroup[]) => sourceGroups
    .map<AnalyticsChannel>((group) => ({ id: group.externalId, name: group.name, platform: group.platform, screen_name: group.handle, photo_100: group.photo, members_count: group.membersCount, url: group.url }));
  const bonusGroups = useMemo(() => mapSavedGroups(groups.filter((group) => group.source === 'free' || group.source === 'bonus')), [groups]);
  const trackedGroups = useMemo(() => mapSavedGroups(groups.filter((group) => group.source !== 'free' && group.source !== 'bonus')), [groups]);
  const rememberGroup = (group: AnalyticsChannel) => setRecentGroups((current) => {
    const next = [group, ...current.filter((item) => `${item.platform}:${item.id}` !== `${group.platform}:${group.id}`)].slice(0, MAX_RECENT_GROUPS);
    window.localStorage.setItem(RECENT_GROUPS_STORAGE_KEY, JSON.stringify(next));
    return next;
  });

  const loadAnalytics = async (group: AnalyticsChannel = selectedGroup!, nextPeriod: AnalyticsPeriod = period, forceRefresh = false) => {
    if (!group) return setMessage('Выберите сообщество для анализа.');
    if (group.platform === 'telegram') {
      navigate(`/analytics?platform=telegram&channel=${encodeURIComponent(group.screen_name ?? String(group.id))}&section=${analyticsSection}`);
      return;
    }
    const hasBonusAccess = groups.some((savedGroup) =>
      (savedGroup.source === 'free' || savedGroup.source === 'bonus') && savedGroup.platform === group.platform && String(savedGroup.externalId) === String(group.id)
    );
    // Без доступа VK открывается кратким отчётом за неделю, YouTube — только по тарифу.
    const showPlatformLock = () => {
      setAnalytics(null);
      setSelectedGroup(group);
      setIsCommunityPickerOpen(false);
      setIsPlatformLocked(true);
    };
    if (!hasPaidAccess && !hasBonusAccess && group.platform === 'youtube' && !isReportPassFor(reportPassRef.current, 'youtube', group.id)) {
      showPlatformLock();
      if (groupIdParam !== String(group.id) || analyticsPlatform !== group.platform) {
        navigate(`/analytics?groupId=${encodeURIComponent(String(group.id))}&platform=${group.platform}&section=${analyticsSection}`);
      }
      return;
    }

    if (nextPeriod === 'custom') {
      const today = new Date().toISOString().slice(0, 10);
      const duration = customDateFrom && customDateTo ? Math.floor((new Date(`${customDateTo}T00:00:00`).getTime() - new Date(`${customDateFrom}T00:00:00`).getTime()) / 86_400_000) + 1 : 0;
      if (!customDateFrom || !customDateTo || customDateFrom > customDateTo || customDateTo > today || duration > MAX_CUSTOM_PERIOD_DAYS) return setMessage(`Укажите период до ${MAX_CUSTOM_PERIOD_DAYS} дней без будущих дат.`);
    }

    setSelectedGroup(group);
    setIsCommunityPickerOpen(false);
    setIsPlatformLocked(false);
    setSearchResults([]);
    if (groupIdParam !== String(group.id) || analyticsPlatform !== group.platform) {
      navigate(`/analytics?groupId=${encodeURIComponent(String(group.id))}&platform=${group.platform}&section=${analyticsSection}`);
    }
    setIsLoadingAnalytics(true);
    setAnalyticsLoadingStep(0);
    const loadingStepTimer = window.setInterval(() => {
      setAnalyticsLoadingStep((current) => Math.min(current + 1, analyticsLoadingSteps.length - 1));
    }, 900);
    setMessage(null);
    const customQuery = nextPeriod === 'custom' ? `&dateFrom=${customDateFrom}&dateTo=${customDateTo}` : '';
    const refreshQuery = forceRefresh ? '&refresh=1' : '';
    try {
      const data = await apiGet<CommunityAnalytics>(`/api/analytics/community/${encodeURIComponent(String(group.id))}?platform=${group.platform}&period=${nextPeriod}${customQuery}${refreshQuery}`);
      setAnalytics(data);
      if (data.preview) setPeriod('week');
      const analyzedGroup: AnalyticsChannel = { id: data.group.id, name: data.group.name, platform: data.platform ?? group.platform, screen_name: data.group.screenName, photo_100: data.group.photo, members_count: data.group.membersCount, url: data.group.url };
      setSelectedGroup(analyzedGroup);
      rememberGroup(analyzedGroup);
    } catch (error) {
      setAnalytics(null);
      if (error instanceof ApiError && error.status === 402) {
        showPlatformLock();
      } else {
        setMessage(error instanceof Error ? error.message : 'Не удалось получить анализ сообщества.');
      }
    } finally {
      window.clearInterval(loadingStepTimer);
      setIsLoadingAnalytics(false);
    }
  };

  // Ссылка на «чистую» аналитику (например, с экрана блокировки) возвращает к выбору сообщества.
  useEffect(() => {
    if (groupIdParam) return;
    setSelectedGroup(null);
    setAnalytics(null);
    setIsPlatformLocked(false);
    setSearchPlatform(analyticsPlatform);
  }, [groupIdParam, analyticsPlatform]);

  useEffect(() => {
    if (!groupIdParam) return;
    if (selectedGroup?.platform === analyticsPlatform && String(selectedGroup.id) === groupIdParam) return;
    loadAnalytics({ id: groupIdParam, name: groupIdParam, platform: analyticsPlatform });
  }, [groupIdParam, analyticsPlatform]);

  const runSearch = async (text: string, platform: AnalyticsPlatform, openSingleResult = false) => {
    const normalized = normalizeQuery(text);
    if (!normalized) return setMessage('Вставьте ссылку или введите название канала.');
    setIsSearching(true); setMessage(null); setSearchResults([]);
    try {
      let results: AnalyticsChannel[];
      if (platform === 'telegram') {
        const channel = await apiGet<TelegramAnalytics['channel']>(`/api/telegram/channels/resolve?q=${encodeURIComponent(text.trim())}`);
        results = [{ id: channel.id, name: channel.title, platform: 'telegram', screen_name: channel.username, photo_100: channel.photo, members_count: channel.subscribers, url: channel.url }];
      } else if (platform === 'youtube') {
        const data = await apiGet<VkListResponse<YoutubeChannel>>(`/api/youtube/channels/search?q=${encodeURIComponent(text.trim())}`);
        results = data.items.map((channel) => ({ id: channel.id, name: channel.name, platform: 'youtube', screen_name: channel.handle, photo_100: channel.photo, members_count: channel.followersCount, url: channel.url }));
        if (!results.length) setMessage('YouTube-каналы не найдены.');
      } else {
        const data = await apiGet<VkListResponse<VkGroup>>(`/api/vk/groups/search?q=${encodeURIComponent(vkSearchQuery(text))}&count=10`);
        results = data.items.map((group) => ({ ...group, platform: 'vk' }));
        if (!results.length) setMessage('Сообщества не найдены.');
      }
      const exactMatch = platform === 'vk' ? results.find((group) => matchesVkGroup(group, text)) : undefined;
      if (exactMatch || (openSingleResult && results.length)) {
        loadAnalytics(exactMatch ?? results[0]);
        return;
      }
      setSearchResults(results);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось найти сообщества.');
    } finally { setIsSearching(false); }
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    // По ссылке площадку определяем сами, а если пришёл ровно один канал — сразу открываем отчёт.
    const detectedPlatform = detectPlatform(query);
    const platform = detectedPlatform ?? searchPlatform;
    setSearchPlatform(platform);
    void runSearch(query, platform, detectedPlatform === 'telegram' || detectedPlatform === 'youtube');
  };

  const openExample = (example: (typeof analyticsExamples)[number]) => {
    setSearchPlatform(example.platform);
    void runSearch(example.query, example.platform, true);
  };

  const isPreview = Boolean(analytics?.preview);
  const unlockPreview = (target: PreviewUnlockTarget) => {
    trackPreviewUnlock(target);
    if (reportPass?.status === 'available' && highlightReportPassOffer()) return;
    navigate('/payment');
  };

  const activateReportPass = async () => {
    const group = selectedGroup;
    if (!group || (group.platform !== 'vk' && group.platform !== 'youtube')) return;
    const sourceId = String(analytics?.group.id ?? group.id);
    setIsActivatingPass(true);
    setMessage(null);
    try {
      const next = await apiPost<ReportPassState>('/api/analytics/report-pass', { platform: group.platform, sourceId, sourceName: analytics?.group.name ?? group.name });
      reportPassRef.current = next;
      setReportPass(next);
      onAccountChange?.();
      await loadAnalytics({ ...group, id: sourceId }, 'week');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось открыть полный отчёт.');
      onAccountChange?.();
    } finally {
      setIsActivatingPass(false);
    }
  };

  const changeSection = (id: string | number) => {
    setAnalyticsSection(id as AnalyticsSection);
    const next = new URLSearchParams(searchParams);
    next.set('section', String(id));
    setSearchParams(next, { replace: true });
  };

  const changePeriod = (nextPeriod: AnalyticsPeriod) => {
    if (isPreview) return unlockPreview('period');
    setPeriod(nextPeriod);
    if (nextPeriod !== 'custom' && selectedGroup) loadAnalytics(selectedGroup, nextPeriod);
  };

  const analyticsPosts = useMemo(() => [...(analytics?.wall.topPosts ?? [])]
    .filter((post) => matchesAnalyticsPostFilter(post, analyticsPostListFilter))
    .sort((left, right) => getAnalyticsPostSortValue(right, analyticsPostSort) - getAnalyticsPostSortValue(left, analyticsPostSort)), [analytics, analyticsPostListFilter, analyticsPostSort]);
  const visibleAnalyticsPosts = analyticsPosts.slice(0, visibleAnalyticsPostsCount);
  const hiddenAnalyticsPostsCount = Math.max(analyticsPosts.length - visibleAnalyticsPosts.length, 0);

  useEffect(() => {
    setVisibleAnalyticsPostsCount(ANALYTICS_POSTS_PAGE_SIZE);
  }, [analytics, analyticsPostListFilter, analyticsPostSort]);

  useEffect(() => {
    if (analytics?.platform === 'youtube' && analyticsSection === 'audience') setAnalyticsSection('summary');
  }, [analytics?.platform, analyticsSection]);

  const chartData = useMemo(() => {
    if (!analytics) return [];
    const previousByDayIndex = new Map(
      analytics.previous.wall.dayGroups.map((day) => [day.dayIndex, day])
    );
    return analytics.wall.dayGroups.map((day) => ({
      date: day.date,
      views: { current: day.averageViews, previous: previousByDayIndex.get(day.dayIndex)?.averageViews },
      activity: { current: day.actions, previous: previousByDayIndex.get(day.dayIndex)?.actions },
      comments: { current: day.posts ? day.comments / day.posts : null, previous: previousByDayIndex.get(day.dayIndex)?.posts ? previousByDayIndex.get(day.dayIndex)!.comments / previousByDayIndex.get(day.dayIndex)!.posts : null },
      engagement: { current: day.er, previous: previousByDayIndex.get(day.dayIndex)?.er }
    }));
  }, [analytics]);

  const showReachChart = Boolean(analytics?.group.isManagedByCurrentUser && !analytics.stats.unavailable);
  const visibilityData = useMemo(() => {
    if (!analytics) return [];
    if (!showReachChart) {
      return chartData.map((day) => ({
        date: day.date,
        current: day.views.current,
        previous: analytics.previous.wall.available ? day.views.previous : null
      }));
    }
    const previousDays = new Map((analytics.previous.stats?.dayGroups ?? []).map((day) => [day.dayIndex, day.reach]));
    return (analytics.stats.dayGroups ?? []).map((day) => ({
      date: day.date,
      current: day.reach,
      previous: previousDays.get(day.dayIndex) ?? null
    }));
  }, [analytics, chartData, showReachChart]);
  const hasVisibilityData = visibilityData.some((day) => day.current !== null || day.previous != null);
  const hasPreviousVisibilityData = visibilityData.some((day) => day.previous != null);

  const insights = useMemo(() => {
    if (!analytics) return [];
    const previous = analytics.previous.wall;
    const previousWall = previous.available ? previous : null;
    const result: Array<{ tone: 'good' | 'warn' | 'neutral'; title: string; fact: string; action: string }> = [];
    const erChange = getChange(analytics.wall.erAverage, previousWall?.erAverage ?? null);
    const postChange = getChange(analytics.wall.periodPosts, previousWall?.periodPosts ?? null);
    const viewsChange = getChange(analytics.wall.averageViewsPerPost, previousWall?.averageViewsPerPost ?? null);
    if (erChange && postChange) {
      const direction = erChange.state === 'down' ? 'снизился' : erChange.state === 'up' ? 'вырос' : 'почти не изменился';
      const posts = analytics.wall.periodPosts;
      result.push({
        tone: erChange.state === 'down' ? 'warn' : erChange.state === 'up' ? 'good' : 'neutral',
        title: `ER ${direction} ${erChange.percent === null ? '' : `на ${formatPercent(Math.abs(erChange.percent))}`}`.trim(),
        fact: `ER ${formatPercent(analytics.wall.erAverage)}, ${formatNumber(posts)} ${plural(posts, 'публикация', 'публикации', 'публикаций')}${postChange.state === 'up' && erChange.state === 'down' ? ' — постов стало больше, а интереса к каждому меньше' : ''}.`,
        action: erChange.state === 'down' ? 'Проверьте слабые посты и повторяющиеся рубрики.' : 'Закрепите сильные темы и попробуйте их развить.'
      });
    }
    if (viewsChange) result.push({
      tone: viewsChange.state === 'down' ? 'warn' : viewsChange.state === 'up' ? 'good' : 'neutral',
      title: `Средние просмотры поста ${viewsChange.state === 'down' ? 'снизились' : viewsChange.state === 'up' ? 'выросли' : 'стабильны'}`,
      fact: `${formatNumber(analytics.wall.averageViewsPerPost)} ${plural(Math.round(analytics.wall.averageViewsPerPost), 'просмотр', 'просмотра', 'просмотров')} на пост${viewsChange.percent === null ? '' : `, ${viewsChange.percent > 0 ? '+' : ''}${formatPercent(viewsChange.percent)} к прошлому периоду`}.`,
      action: 'Сравните время, тему и первые строки сильных и слабых постов.'
    });
    const eligible = analytics.wall.topPosts.filter((post) => !post.isAd);
    const byFormat = new Map<string, AnalyticsPost[]>();
    eligible.forEach((post) => byFormat.set(post.contentType, [...(byFormat.get(post.contentType) ?? []), post]));
    const formatLeader = [...byFormat.entries()].filter(([, posts]) => posts.length >= 3).map(([name, posts]) => {
      const ers = posts.map((post) => post.er).sort((left, right) => left - right);
      return { name, posts, er: posts.reduce((sum, post) => sum + post.er, 0) / posts.length, medianEr: ers[Math.floor(ers.length / 2)], views: posts.reduce((sum, post) => sum + post.views, 0) / posts.length, actions: posts.reduce((sum, post) => sum + getPostActions(post), 0) / posts.length };
    }).sort((left, right) => right.medianEr - left.medianEr || right.er - left.er || right.actions - left.actions || right.views - left.views)[0];
    if (formatLeader) {
      const count = formatLeader.posts.length;
      result.push({
        tone: 'good',
        title: `${formatLeader.name} — сильный формат`,
        fact: `${formatNumber(count)} ${plural(count, 'органическая публикация', 'органические публикации', 'органических публикаций')}, медианный ER ${formatPercent(formatLeader.medianEr)}${count <= 4 ? ' — выборка маленькая, вывод предварительный' : ''}.`,
        action: 'Добавьте 1–2 публикации этого формата в контент-план и сравните результат.'
      });
    }
    const ads = analytics.wall.topPosts.filter((post) => post.isAd);
    if (ads.length) result.push({
      tone: 'neutral',
      title: `${formatNumber(ads.length)} ${plural(ads.length, 'рекламная публикация', 'рекламные публикации', 'рекламных публикаций')}`,
      fact: `Это ${formatPercent((ads.length / Math.max(analytics.wall.periodPosts, 1)) * 100)} публикаций периода, их метрики заметно отличаются от обычных постов.`,
      action: 'Включите фильтр «Органические», чтобы оценить контент без рекламы.'
    });
    const denseDay = [...analytics.wall.dayGroups].sort((left, right) => right.posts - left.posts)[0];
    if (denseDay?.posts > 1 && denseDay.averageActionsPerPost !== null) result.push({
      tone: 'neutral',
      title: `Самый плотный день — ${formatDate(denseDay.date)}`,
      fact: `${formatNumber(denseDay.posts)} ${plural(denseDay.posts, 'пост', 'поста', 'постов')}, ${formatNumber(denseDay.averageActionsPerPost)} ${plural(Math.round(denseDay.averageActionsPerPost), 'реакция', 'реакции', 'реакций')} на пост — публикации могли отнимать внимание друг у друга.`,
      action: 'Попробуйте разнести посты по разным дням и сравните реакции.'
    });
    return result.slice(0, 5);
  }, [analytics]);

  const summaryHeadline = useMemo(() => {
    if (!analytics?.wall.periodPosts) return null;
    const { wall } = analytics;
    const hasViews = wall.availability?.views !== false;
    const hasEr = wall.availability?.er !== false;
    const posts = wall.periodPosts;
    const averages = [
      hasViews && `${formatNumber(wall.averageViewsPerPost)} ${plural(Math.round(wall.averageViewsPerPost), 'просмотр', 'просмотра', 'просмотров')}`,
      hasEr && `ER ${formatPercent(wall.erAverage)}`
    ].filter(Boolean).join(' и ');
    const base = `Вышло ${formatNumber(posts)} ${plural(posts, 'публикация', 'публикации', 'публикаций')}${averages ? `, в среднем ${averages} на пост` : ''}.`;
    const previous = analytics.previous.wall.available ? analytics.previous.wall : null;
    if (!previous) return base;
    const signed = (label: string, current: number, before: number) => {
      const percent = getChange(current, before)?.percent;
      return percent == null ? null : `${label} ${percent > 0 ? '+' : ''}${formatPercent(percent)}`;
    };
    const changes = [
      hasViews && signed('просмотры', wall.averageViewsPerPost, previous.averageViewsPerPost),
      hasEr && signed('ER', wall.erAverage, previous.erAverage)
    ].filter(Boolean).join(', ');
    return changes ? `${base} К прошлому периоду: ${changes}.` : base;
  }, [analytics]);

  const renderCommunityOption = (group: AnalyticsChannel, context?: string) => <button className="community-option" key={`${group.platform}:${group.id}`} type="button" onClick={() => loadAnalytics(group)}>{group.photo_100 ?? group.photo_50 ? <img src={group.photo_100 ?? group.photo_50} alt="" /> : <span className="community-avatar-placeholder" />}<span><strong>{group.name}</strong><small>{group.platform === 'youtube' ? 'YouTube' : group.platform === 'telegram' ? 'Telegram' : 'VK'} · {group.screen_name ?? group.id}{context ? ` · ${context}` : ''}</small></span><ChevronRight size={18} /></button>;

  const isStatsUnavailable = Boolean(analytics?.stats.unavailable);
  const isErUnavailable = analytics?.wall.availability?.er === false;
  const currentPeriodLabel = analytics ? periodLabel(analytics.period.dateFrom, analytics.period.dateTo) : '';
  const analyticsCommunityPeriodLabel = analytics
    ? analytics.platform === 'youtube'
      ? `Видео опубликованы ${formatShortDate(analytics.period.dateFrom)} — ${formatShortDate(analytics.period.dateTo)}`
      : `За период ${formatShortDate(analytics.period.dateFrom)} — ${formatShortDate(analytics.period.dateTo)}`
    : null;
  const previousPeriodLabel = analytics ? periodLabel(analytics.previous.period.dateFrom, analytics.previous.period.dateTo) : undefined;
  const hasPreviousChartData = Boolean(analytics?.previous.wall.dayGroups.length);
  const previousChartLabel = analytics && hasPreviousChartData
    ? `${previousPeriodLabel}${analytics.previous.wall.available ? '' : ' · неполные данные'}`
    : undefined;
  const averageLikesPerPost = analytics && analytics.wall.periodPosts > 0
    ? analytics.wall.likes / analytics.wall.periodPosts
    : 0;
  const previousAverageLikesPerPost = analytics?.previous.wall.available && analytics.previous.wall.periodPosts > 0
    ? analytics.previous.wall.likes / analytics.previous.wall.periodPosts
    : null;
  const averageCommentsPerPost = analytics && analytics.wall.periodPosts > 0
    ? analytics.wall.comments / analytics.wall.periodPosts
    : 0;
  const previousAverageCommentsPerPost = analytics?.previous.wall.available && analytics.previous.wall.periodPosts > 0
    ? analytics.previous.wall.comments / analytics.previous.wall.periodPosts
    : null;
  const averageRepostsPerPost = analytics && analytics.wall.periodPosts > 0
    ? analytics.wall.reposts / analytics.wall.periodPosts
    : 0;
  const previousAverageRepostsPerPost = analytics?.previous.wall.available && analytics.previous.wall.periodPosts > 0
    ? analytics.previous.wall.reposts / analytics.previous.wall.periodPosts
    : null;
  const previousAverageViewsPerPost = analytics?.previous.wall.available
    ? analytics.previous.wall.averageViewsPerPost
    : null;
  const customDateFromTimestamp = customDateFrom ? new Date(`${customDateFrom}T00:00:00`).getTime() : undefined;
  const customDateToTimestamp = customDateTo ? new Date(`${customDateTo}T00:00:00`).getTime() : undefined;
  const customPeriodEndMaxDate = customDateFromTimestamp
    ? Math.min(Date.now(), customDateFromTimestamp + (MAX_CUSTOM_PERIOD_DAYS - 1) * 86_400_000)
    : Date.now();
  const activeLoadingSteps = selectedGroup?.platform === 'youtube' ? youtubeLoadingSteps : analyticsLoadingSteps;
  const selectedTrackingSource = selectedGroup && analytics
    && String(analytics.group.id) === String(selectedGroup.id)
    && (!analytics.platform || analytics.platform === selectedGroup.platform) ? {
    platform: selectedGroup.platform,
    externalId: String(analytics.group.externalId ?? selectedGroup.id),
    name: analytics.group.name ?? selectedGroup.name,
    handle: analytics.group.screenName ?? selectedGroup.screen_name,
    url: analytics.group.url ?? selectedGroup.url,
    photo: analytics.group.photo ?? selectedGroup.photo_100 ?? selectedGroup.photo_50,
    membersCount: analytics.group.membersCount ?? selectedGroup.members_count ?? null
  } : null;

  return <>
    <section className="page-grid analytics-page">
    {!selectedGroup ? <AnalyticsLanding
      query={query}
      searchPlatform={searchPlatform}
      isSearching={isSearching}
      searchResults={searchResults}
      message={message}
      recentGroups={recentGroups}
      savedGroups={[...trackedGroups, ...bonusGroups]}
      allGroups={groups}
      hasPaidAccess={hasPaidAccess}
      isTrialActive={isTrialActive}
      activeTo={activeTo}
      onQueryChange={setQuery}
      onPlatformChange={(platform) => { setSearchPlatform(platform); setSearchResults([]); setMessage(null); }}
      onSearch={search}
      onExample={openExample}
      onPick={(group) => loadAnalytics(group)}
      onAccountChange={onAccountChange}
      onTrackError={setMessage}
    /> : <>
      <header className="span-2 analytics-hero">
        {selectedGroup.photo_100 ?? selectedGroup.photo_50 ? <img className="analytics-hero-avatar" src={selectedGroup.photo_100 ?? selectedGroup.photo_50} alt="" /> : <span className="analytics-hero-avatar community-avatar-placeholder" />}
        <div className="analytics-hero-text">
          <small className="analytics-platform-label"><img className="analytics-platform-icon" src={selectedGroup.platform === 'youtube' ? '/youtube-logo.png' : '/vk-network-logo.png'} alt="" />{selectedGroup.platform === 'youtube' ? 'YouTube · аналитика канала' : 'ВКонтакте · аналитика сообщества'}</small>
          <h2>{selectedGroup.name}</h2>
          {analytics && <p>{analytics.group.membersCount !== null && `${formatNumber(analytics.group.membersCount)} ${plural(analytics.group.membersCount, 'подписчик', 'подписчика', 'подписчиков')}`}{analytics.group.membersCount !== null && analyticsSection !== 'competitors' && ' · '}{analyticsSection !== 'competitors' && analyticsCommunityPeriodLabel}</p>}
        </div>
        <div className="analytics-actions"><Button className="analytics-action-button" client="desktop" leftAddons={<ArrowLeftRight size={16} />} size={40} type="button" view="secondary" onClick={() => setIsCommunityPickerOpen((value) => !value)}>Сменить</Button>{analyticsSection !== 'competitors' && !isPlatformLocked && <Button className="analytics-action-button" client="desktop" disabled={isLoadingAnalytics} leftAddons={<RefreshCw size={16} />} size={40} type="button" view="secondary" onClick={() => isPreview ? unlockPreview('refresh') : loadAnalytics(selectedGroup, period, true)}>Обновить</Button>}{analytics && !isPreview && !isPlatformLocked && !isLoadingAnalytics && selectedGroup.platform !== 'telegram' && <Button className="analytics-action-button pdf-download-button" client="desktop" href={appHref(buildReportPath({ platform: selectedGroup.platform, id: String(analytics.group.id), period, dateFrom: customDateFrom, dateTo: customDateTo }))} leftAddons={<FileDown size={16} />} onClick={() => trackPdfReportOpen(selectedGroup.platform === 'youtube' ? 'youtube' : 'vk')} rel="noreferrer" size={40} target="_blank" view="primary">Скачать PDF</Button>}<Button className="analytics-action-button" client="desktop" href={analytics?.group.url ?? selectedGroup.url ?? `https://vk.com/${analytics?.group.screenName ?? selectedGroup.screen_name ?? `club${selectedGroup.id}`}`} leftAddons={<ExternalLink size={16} />} rel="noreferrer" size={40} target="_blank" view="secondary">Открыть {selectedGroup.platform === 'youtube' ? 'YouTube' : 'VK'}</Button>{isAdmin && selectedGroup.platform !== 'youtube' && <Button className="analytics-action-button" client="desktop" leftAddons={<ClipboardCheck size={16} />} size={40} type="button" view="secondary" onClick={() => navigate(`/ad-check?platform=vk&q=${encodeURIComponent(String(analytics?.group.id ?? selectedGroup.id))}`)}>Проверить перед рекламой</Button>}</div>
        {selectedTrackingSource && <SourceTrackingControl groups={groups} onAccountChange={onAccountChange} source={selectedTrackingSource} />}
      </header>
      {isCommunityPickerOpen && <div className="panel span-2 community-picker">{recentGroups.length > 0 && <div className="community-picker-section"><div className="community-picker-title"><Clock3 size={17} /><strong>Недавно анализировали</strong></div><div className="community-options">{recentGroups.map((group) => renderCommunityOption(group, 'недавний анализ'))}</div></div>}{bonusGroups.length > 0 && <div className="community-picker-section"><div className="community-picker-title"><Users size={17} /><strong>Бонусные источники</strong></div><div className="community-options">{bonusGroups.map((group) => renderCommunityOption(group, 'доступно без тарифа'))}</div></div>}{trackedGroups.length > 0 && <div className="community-picker-section"><div className="community-picker-title"><Users size={17} /><strong>Отслеживаемые источники</strong></div><div className="community-options">{trackedGroups.map((group) => renderCommunityOption(group))}</div></div>}<SegmentedControl className="social-platform-switcher" onChange={(id) => { setSearchPlatform(id as AnalyticsPlatform); setSearchResults([]); setMessage(null); }} selectedId={searchPlatform} size={40}><Segment id="vk" title={<PlatformSegmentTitle platform="vk" />} /><Segment id="youtube" title={<PlatformSegmentTitle platform="youtube" />} /><Segment id="telegram" title={<PlatformSegmentTitle platform="telegram" />} /></SegmentedControl><form className="search-form" onSubmit={search}><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={searchPlatform === 'youtube' ? 'URL, @handle, channel ID или название' : searchPlatform === 'telegram' ? '@username или ссылка t.me' : 'Название, screen name или ссылка VK'} /><button type="submit" disabled={isSearching}><Search size={18} />{isSearching ? 'Ищем' : 'Найти'}</button></form>{searchResults.length > 0 && <div className="search-results">{searchResults.map((group) => <div className="analytics-result-row" key={`${group.platform}:${group.id}`}><button className="analytics-result" type="button" onClick={() => loadAnalytics(group)}>{group.photo_100 ?? group.photo_50 ? <img src={group.photo_100 ?? group.photo_50} alt="" /> : <span className="community-avatar-placeholder" />}<span><strong>{group.name}</strong><small>{group.screen_name ?? group.id}{group.members_count === null ? ' · Подписчики: Недоступно' : group.members_count ? ` · ${formatNumber(group.members_count)} подписчиков` : ''}</small></span></button><QuickSourceTrackingButton groups={groups} onAccountChange={onAccountChange} onError={setMessage} source={{ platform: group.platform, externalId: String(group.id), name: group.name, handle: group.screen_name, url: group.url, photo: group.photo_100 ?? group.photo_50, membersCount: group.members_count }} /></div>)}</div>}</div>}
      {message && <div className="span-2 form-message">{message}</div>}
      {isPlatformLocked && <PlatformAccessLock platform="youtube" activeTo={activeTo} reportPass={reportPass} isActivatingPass={isActivatingPass} onActivatePass={activateReportPass} />}
      {analytics?.reportPass && !isLoadingAnalytics && <ReportPassNotice expiresAt={analytics.reportPass.expiresAt} />}
      {!isPlatformLocked && <div className="span-2 analytics-toolbar">
        {analytics && !isLoadingAnalytics && <div className="analytics-section-switcher">
          {analytics.platform === 'youtube'
          ? <SegmentedControl selectedId={analyticsSection} size={40} onChange={changeSection}><Segment id="summary" title="Обзор" /><Segment id="posts" title="Видео" /><Segment id="competitors" title="Конкуренты" /></SegmentedControl>
          : <SegmentedControl selectedId={analyticsSection} size={40} onChange={changeSection}><Segment id="summary" title="Сводная" /><Segment id="audience" title="Аудитория" /><Segment id="posts" title="Посты" /><Segment id="competitors" title="Конкуренты" /></SegmentedControl>}
        </div>}
        {analyticsSection !== 'competitors' && <div className="period-tabs">{periods.filter((item) => quickPeriodKeys.includes(item.key)).map((item) => <Button className={`period-tab-button ${period === item.key ? 'period-tab-button-active' : ''}`} client="desktop" disabled={isLoadingAnalytics} key={item.key} size={40} type="button" view="secondary" leftAddons={isPreview && item.key !== 'week' ? <LockKeyhole size={14} /> : undefined} onClick={() => changePeriod(item.key)}>{quickPeriodLabels[item.key]}</Button>)}<Select className="analytics-period-select" client="desktop" disabled={isLoadingAnalytics} options={otherPeriodOptions} optionsListWidth="content" placeholder="Другой период" selected={quickPeriodKeys.includes(period) ? null : period} size={40} onChange={({ selected }) => selected && changePeriod(selected.key as AnalyticsPeriod)} /></div>}
      </div>}
      {!isPlatformLocked && analyticsSection !== 'competitors' && period === 'custom' && <div className="panel span-2"><div className="custom-period-form"><div className="custom-period-fields"><CalendarInput className="custom-period-picker" client="desktop" label="Дата начала" maxDate={customDateToTimestamp ?? Date.now()} size={40} value={formatDatePickerValue(customDateFrom)} onChange={(_, { date }) => !Number.isNaN(date.getTime()) && setCustomDateFrom(formatIsoDate(date))} /><CalendarInput className="custom-period-picker" client="desktop" label="Дата окончания" maxDate={customPeriodEndMaxDate} minDate={customDateFromTimestamp} size={40} value={formatDatePickerValue(customDateTo)} onChange={(_, { date }) => !Number.isNaN(date.getTime()) && setCustomDateTo(formatIsoDate(date))} /><Button className="custom-period-submit" client="desktop" disabled={!selectedGroup || !customDateFrom || !customDateTo || isLoadingAnalytics} size={40} type="button" view="primary" onClick={() => selectedGroup && loadAnalytics(selectedGroup, 'custom')}>Применить период</Button></div><span className="custom-period-hint">Можно выбрать период до {MAX_CUSTOM_PERIOD_DAYS} дней включительно.</span></div></div>}
    </>}
    {isLoadingAnalytics && <div className="panel span-2 analytics-loading" aria-live="polite" role="status"><div><strong>Готовим аналитику</strong><span>{activeLoadingSteps[analyticsLoadingStep].label}</span></div><div aria-label={activeLoadingSteps[analyticsLoadingStep].label} className="analytics-loading-progress" role="progressbar"><span /></div></div>}
    {analytics?.vkStatsLimited && !isLoadingAnalytics && analyticsSection !== 'competitors' && <VkStatsNotice />}
    {analytics && !isLoadingAnalytics && isPreview && <AnalyticsPreviewView analytics={analytics} section={analyticsSection} reportPass={reportPass} isActivatingPass={isActivatingPass} onActivatePass={activateReportPass} />}
    {analytics && !isLoadingAnalytics && !isPreview && <>
      {analyticsSection === 'competitors' && <CompetitorsPanel platform={analytics.platform ?? 'vk'} sourceId={analytics.group.externalId ?? analytics.group.id} sourceName={analytics.group.name} />}
      {analytics.platform === 'youtube' && (analyticsSection === 'summary' || analyticsSection === 'posts') && <YoutubeAnalyticsView analytics={analytics} section={analyticsSection === 'posts' ? 'posts' : 'summary'} />}
      {analytics.platform !== 'youtube' && analyticsSection === 'summary' && <>
      <div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Главное за период</h2><p>{currentPeriodLabel}. Сравниваем с предыдущим периодом: {previousPeriodLabel}.</p></div>{isStatsUnavailable && <Tooltip content={<div className="growth-help-content"><p>VK не отдал статистику этого сообщества{analytics.stats.unavailableReason ? `: ${analytics.stats.unavailableReason}` : ': обычно она открыта только его администраторам.'}</p><p>Поэтому охват недоступен. Прирост подписчиков считается по ежедневным срезам Socstat — смотрите блок «Динамика подписчиков».</p></div>} position="left" targetTag="span" view="hint"><button className="youtube-data-info" type="button"><CircleHelp size={18} /> Почему нет охвата</button></Tooltip>}</div>{analytics.warnings.map((warning) => <div className="debug-error" key={warning}>{warning}</div>)}{summaryHeadline && <p className="analytics-headline">{summaryHeadline}</p>}<div className={`analytics-kpi-grid ${isStatsUnavailable ? '' : 'summary-kpi-grid'}`}>{!isStatsUnavailable && <><KpiCard breakdown={isStatsUnavailable ? null : reachBreakdown(analytics.stats.reach, analytics.stats.reachSubscribers)} label="Охват сообщества" value={isStatsUnavailable ? 'Недоступно' : formatNumber(analytics.stats.reach)} change={getChange(analytics.stats.reach, analytics.previous.stats?.reach ?? null)} tooltip="Сколько уникальных людей видели записи сообщества за период — по статистике VK. Полоса показывает, сколько из них — свои подписчики, а сколько пришло из репостов и рекомендаций." unavailable={isStatsUnavailable || analytics.stats.reach === null} /></>}<KpiCard label="Реакции" value={formatNumber(analytics.wall.actions)} change={getChange(analytics.wall.actions, analytics.previous.wall.available ? analytics.previous.wall.actions : null)} tooltip="Лайки, репосты и комментарии публикаций, вышедших в выбранный период, на момент загрузки." comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="ER" value={formatPercent(analytics.wall.erAverage)} change={getChange(analytics.wall.erAverage, analytics.previous.wall.available ? analytics.previous.wall.erAverage : null)} tooltip="Средняя вовлечённость поста: лайки, репосты и комментарии, делённые на текущее число подписчиков." comparisonUnavailable={!analytics.previous.wall.available} isEr /><KpiCard label="Средние просмотры поста" value={formatNumber(analytics.wall.averageViewsPerPost)} change={getChange(analytics.wall.averageViewsPerPost, analytics.previous.wall.available ? analytics.previous.wall.averageViewsPerPost : null)} tooltip="Сколько просмотров в среднем набрала публикация периода на момент загрузки. Свежие посты ещё набирают просмотры." comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="Публикации" value={formatNumber(analytics.wall.periodPosts)} change={getChange(analytics.wall.periodPosts, analytics.previous.wall.available ? analytics.previous.wall.periodPosts : null)} tooltip="Количество публикаций, попавших в выбранный период." comparisonUnavailable={!analytics.previous.wall.available} /></div></div>
      <SubscriberHistoryPanel platform="vk" sourceId={analytics.group.id} period={analytics.period} currentSubscribers={analytics.group.membersCount} officialGrowth={isStatsUnavailable ? null : { total: analytics.stats.growth, subscribed: analytics.stats.subscribed, unsubscribed: analytics.stats.unsubscribed }} />
      {!isStatsUnavailable && <SubscriptionFlowPanel days={analytics.stats.dayGroups ?? []} periodLabel={currentPeriodLabel} />}
      <PostViewsCurvePanel platform="vk" sourceId={String(analytics.group.id)} subscribers={analytics.group.membersCount} knownPosts={analytics.wall.topPosts} />
      <div className="panel span-2 analytics-section">
        <div className="section-title"><div>
          <h2>Динамика видимости</h2>
          <p>{showReachChart
            ? 'Вы управляете этим сообществом. Показываем охват по дням из статистики VK.'
            : analytics.vkStatsLimited
              ? 'Пока охват недоступен, показываем средние просмотры поста по открытым данным публикаций.'
              : analytics.group.isManagedByCurrentUser
                ? 'Вы управляете этим сообществом, но доступ к статистике VK не предоставлен. Показываем средние просмотры поста.'
                : 'Для сообществ, которыми вы не управляете, показываем средние просмотры поста по открытым данным публикаций.'}</p>
        </div></div>
        {hasVisibilityData ? <Suspense fallback={<div className="empty-state">Загружаем график...</div>}>
          <AnalyticsChart
            kind={showReachChart ? 'reach' : 'views'}
            title={showReachChart ? 'Охват сообщества по дням' : VIEWS_CHART_TITLE}
            data={visibilityData}
            currentPeriodLabel={currentPeriodLabel}
            previousPeriodLabel={hasPreviousVisibilityData ? previousPeriodLabel : undefined}
            connectNulls={false}
          />
        </Suspense> : <div className="empty-state">{!showReachChart
          ? 'Нет публикаций для графика. Выберите другой период.'
          : 'За выбранный период нет дневных данных об охвате. Попробуйте обновить данные или выбрать другой период.'}</div>}
        <p className="visibility-chart-note">{!showReachChart
          ? VIEWS_CHART_NOTE
          : 'Дни без данных показаны пропусками.'}
          {hasPreviousVisibilityData && ' Пунктир — предыдущий аналогичный период.'}
        </p>
      </div>
      <div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Инсайты</h2></div></div>{insights.length ? <div className={`insight-grid insight-grid-count-${insights.length}`}>{insights.map((insight) => <div className={`insight-card ${insight.tone}`} key={insight.title}>{insight.tone === 'warn' ? <TrendingDown size={18} /> : insight.tone === 'good' ? <TrendingUp size={18} /> : <BarChart3 size={18} />}<div><strong>{insight.title}</strong><span>{insight.fact}</span><span className="insight-action">{insight.action}</span></div></div>)}</div> : <div className="empty-state">Недостаточно публикаций для выводов. Выберите более длинный период или обновите данные.</div>}</div>
      <div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Публикации</h2><p>Самые активные публикации за выбранный период.</p></div></div>{analytics.wall.topPosts.length ? <div className="posts-list posts-carousel">{analytics.wall.topPosts.slice(0, 6).map((post) => <PostCard key={post.id} post={{ ...post, group: analytics.group }} />)}</div> : <div className="empty-state">За выбранный период публикаций не найдено.</div>}</div>
      </>}
      {analytics.platform !== 'youtube' && analyticsSection === 'audience' && <><div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Вовлечённость аудитории</h2><p>Показатели ER за выбранный период и их сравнение с предыдущим периодом.</p></div></div><div className="analytics-kpi-grid audience-er-kpi-grid"><KpiCard label="Средняя вовлечённость на пост (ER)" value={isErUnavailable ? 'Недоступно' : formatPercent(analytics.wall.erAverage)} change={isErUnavailable ? null : getChange(analytics.wall.erAverage, analytics.previous.wall.available ? analytics.previous.wall.erAverage : null)} tooltip="Средняя вовлечённость поста: лайки, репосты и комментарии, делённые на текущее число подписчиков." unavailable={isErUnavailable} comparisonUnavailable={!analytics.previous.wall.available} isEr /><KpiCard label="Максимальная вовлечённость поста (ER)" value={isErUnavailable ? 'Недоступно' : formatPercent(analytics.wall.erMax)} change={isErUnavailable ? null : getChange(analytics.wall.erMax, analytics.previous.wall.available ? analytics.previous.wall.erMax : null)} tooltip="Максимальный ER среди публикаций выбранного периода." unavailable={isErUnavailable} comparisonUnavailable={!analytics.previous.wall.available} isEr /></div>{chartData.length ? <Suspense fallback={<div className="empty-state">Загружаем график...</div>}><AnalyticsChart kind="engagement" title="ER публикаций по дням" data={chartData.map((day) => ({ date: day.date, ...day.engagement }))} currentPeriodLabel={currentPeriodLabel} previousPeriodLabel={previousChartLabel} /></Suspense> : <div className="empty-state">Нет публикаций для графика.</div>}</div><div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Просмотры</h2><p>Средние просмотры публикации по дате публикации.</p></div></div>{hasPreviousChartData && !analytics.previous.wall.available && <div className="debug-error">Линия предыдущего периода построена по неполной истории.</div>}{chartData.length ? <Suspense fallback={<div className="empty-state">Загружаем график...</div>}><div className="analytics-chart-item"><div className="analytics-chart-kpis"><KpiCard label="Средние просмотры публикации" value={formatNumber(analytics.wall.averageViewsPerPost, 1)} change={getChange(analytics.wall.averageViewsPerPost, previousAverageViewsPerPost)} tooltip="Сколько просмотров в среднем набрала публикация периода на момент загрузки. Свежие посты ещё набирают просмотры." comparisonUnavailable={!analytics.previous.wall.available} /></div><AnalyticsChart kind="views" title={VIEWS_CHART_TITLE} data={chartData.map((day) => ({ date: day.date, ...day.views }))} currentPeriodLabel={currentPeriodLabel} previousPeriodLabel={previousChartLabel} connectNulls={false} /></div></Suspense> : <div className="empty-state">Нет публикаций для графика.</div>}<p className="visibility-chart-note">{VIEWS_CHART_NOTE}{hasPreviousChartData && ' Пунктир — предыдущий аналогичный период.'}</p></div><div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Реакции</h2><p>Доступные реакции публикаций за выбранный период.</p></div></div>{chartData.length ? <Suspense fallback={<div className="empty-state">Загружаем график...</div>}><div className="analytics-chart-item"><div className="analytics-chart-kpis"><KpiCard label="Среднее количество реакций на пост" value={formatNumber(analytics.wall.averageActionsPerPost, 1)} change={getChange(analytics.wall.averageActionsPerPost, analytics.previous.wall.available ? analytics.previous.wall.averageActionsPerPost : null)} tooltip="Сколько доступных реакций в среднем получает одна публикация." comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="Среднее количество лайков на пост" value={analytics.wall.availability?.likes === false ? 'Недоступно' : formatNumber(averageLikesPerPost, 1)} change={analytics.wall.availability?.likes === false ? null : getChange(averageLikesPerPost, previousAverageLikesPerPost)} tooltip="Сколько лайков в среднем получает одна публикация." unavailable={analytics.wall.availability?.likes === false} comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="Всего репостов" value={analytics.wall.availability?.reposts === false ? 'Недоступно' : formatNumber(analytics.wall.reposts)} change={analytics.wall.availability?.reposts === false ? null : getChange(analytics.wall.reposts, analytics.previous.wall.available ? analytics.previous.wall.reposts : null)} tooltip="Сколько раз публикациями периода поделились. VK может не отдавать репосты, если они скрыты." unavailable={analytics.wall.availability?.reposts === false} comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="Среднее количество репостов на пост" value={analytics.wall.availability?.reposts === false ? 'Недоступно' : formatNumber(averageRepostsPerPost, 1)} change={analytics.wall.availability?.reposts === false ? null : getChange(averageRepostsPerPost, previousAverageRepostsPerPost)} tooltip="Сколько раз публикациями периода поделились. VK может не отдавать репосты, если они скрыты." unavailable={analytics.wall.availability?.reposts === false} comparisonUnavailable={!analytics.previous.wall.available} /></div><AnalyticsChart kind="activity" title="Реакции на публикации по дням" data={chartData.map((day) => ({ date: day.date, ...day.activity }))} currentPeriodLabel={currentPeriodLabel} previousPeriodLabel={previousChartLabel} /></div></Suspense> : <div className="empty-state">Нет публикаций для графика.</div>}</div><div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Комментарии</h2><p>Общее и среднее количество комментариев к публикациям.</p></div></div>{chartData.length ? <Suspense fallback={<div className="empty-state">Загружаем график...</div>}><div className="analytics-chart-item"><div className="analytics-chart-kpis"><KpiCard label="Всего комментариев" value={analytics.wall.availability?.comments === false ? 'Недоступно' : formatNumber(analytics.wall.comments)} change={analytics.wall.availability?.comments === false ? null : getChange(analytics.wall.comments, analytics.previous.wall.available ? analytics.previous.wall.comments : null)} tooltip="Комментарии могут быть отключены или скрыты." unavailable={analytics.wall.availability?.comments === false} comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="Среднее количество комментариев на пост" value={analytics.wall.availability?.comments === false ? 'Недоступно' : formatNumber(averageCommentsPerPost, 1)} change={analytics.wall.availability?.comments === false ? null : getChange(averageCommentsPerPost, previousAverageCommentsPerPost)} tooltip="Комментарии могут быть отключены или скрыты." unavailable={analytics.wall.availability?.comments === false} comparisonUnavailable={!analytics.previous.wall.available} /></div><AnalyticsChart kind="comments" title="Комментарии на публикации по дням" data={chartData.map((day) => ({ date: day.date, ...day.comments }))} currentPeriodLabel={currentPeriodLabel} previousPeriodLabel={previousChartLabel} /></div></Suspense> : <div className="empty-state">Нет публикаций для графика.</div>}</div></>}
      {analytics.platform !== 'youtube' && analyticsSection === 'posts' && <><div className="panel span-2 analytics-section"><div className="section-title"><div><h2>Показатели публикаций</h2><p>Данные за выбранный период и сравнение с предыдущим периодом.</p></div></div><div className="analytics-kpi-grid posts-kpi-grid"><KpiCard label="Публикации" value={formatNumber(analytics.wall.periodPosts)} change={getChange(analytics.wall.periodPosts, analytics.previous.wall.available ? analytics.previous.wall.periodPosts : null)} tooltip="Количество публикаций, попавших в выбранный период." comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="Охват постов" value={formatNumber(analytics.wall.views)} change={getChange(analytics.wall.views, analytics.previous.wall.available ? analytics.previous.wall.views : null)} tooltip="Суммарное количество просмотров публикаций за выбранный период." comparisonUnavailable={!analytics.previous.wall.available} /><KpiCard label="Средний охват постов" value={formatNumber(analytics.wall.averageViewsPerPost, 1)} change={getChange(analytics.wall.averageViewsPerPost, analytics.previous.wall.available ? analytics.previous.wall.averageViewsPerPost : null)} tooltip="Среднее количество просмотров одной публикации за выбранный период." comparisonUnavailable={!analytics.previous.wall.available} /></div></div><FormatRankingPanel periodLabel={currentPeriodLabel} posts={analytics.wall.topPosts} /><PostingTimesPanel periodLabel={currentPeriodLabel} posts={analytics.wall.topPosts.filter((post) => !post.isAd)} /><div className="panel span-2 posts-section"><div className="section-title"><div><h2>Все публикации</h2><p>Показано {formatNumber(visibleAnalyticsPosts.length)} из {formatNumber(analyticsPosts.length)}.</p></div></div><div className="posts-toolbar"><ArrowDownUp size={16} /><span>Сортировка</span><Select className="analytics-post-sort-select" client="desktop" options={analyticsPostSortSelectOptions} optionsListWidth="content" selected={analyticsPostSort} size={40} onChange={({ selected }) => selected && setAnalyticsPostSort(selected.key as AnalyticsPostSort)} /></div><div className="post-filter-tabs">{analyticsPostFilterOptions.map((option) => <Button className={analyticsPostListFilter === option.key ? 'post-filter-button active' : 'post-filter-button'} client="desktop" key={option.key} size={40} type="button" view="secondary" onClick={() => setAnalyticsPostListFilter(option.key)}>{option.label}</Button>)}</div>{analyticsPosts.length ? <><div className="posts-list">{visibleAnalyticsPosts.map((post) => <PostCard key={post.id} post={{ ...post, group: analytics.group }} />)}</div>{hiddenAnalyticsPostsCount > 0 && <Button className="load-more-button" client="desktop" size={40} type="button" view="secondary" onClick={() => setVisibleAnalyticsPostsCount((count) => count + ANALYTICS_POSTS_PAGE_SIZE)}>Показать ещё {formatNumber(Math.min(hiddenAnalyticsPostsCount, ANALYTICS_POSTS_PAGE_SIZE))}</Button>}</> : <div className="empty-state">За выбранный период публикаций не найдено.</div>}</div></>}
    </>}
    {analytics && !isLoadingAnalytics && !isPlatformLocked && analyticsSection !== 'competitors' &&
      <SurveyCard key={isPreview ? 'access-ended' : 'report'} place={isPreview ? 'access-ended' : 'report'} />}
    </section>
  </>;
}
