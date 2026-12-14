import type { CommunityAnalytics, SubscriberHistory, TelegramAnalytics } from '../api/types';
import { getChange, type MetricChange } from './change';
import { formatDate } from './date';
import { buildFormatRanking, type RankingPost } from './formatRanking';
import type { PostingPost } from './postingTimes';
import { reachBreakdown, type ReachBreakdown } from './reachBreakdown';
import type { FlowDay } from './subscriptionFlow';

/**
 * Данные для PDF-отчёта: одна плоская модель на VK, Telegram и YouTube.
 * Строится из тех же ответов API, что и страница аналитики, поэтому сервер для PDF не нужен.
 */

export type ReportPlatform = 'vk' | 'youtube' | 'telegram';

export type ReportKpiItem = {
  label: string;
  value: string;
  change?: MetricChange | null;
  caption?: string;
  unavailable?: boolean;
  comparisonUnavailable?: boolean;
  isEr?: boolean;
  breakdown?: ReachBreakdown | null;
};

export type ReportChartPoint = { date: string; current: number | null; previous?: number | null };

export type ReportChartSpec = {
  key: string;
  title: string;
  metric: string;
  percent?: boolean;
  connectNulls?: boolean;
  currentLabel: string;
  previousLabel?: string;
  data: ReportChartPoint[];
  note?: string;
};

export type ReportPostColumn = { key: string; label: string; numeric?: boolean };

export type ReportPostRow = {
  id: string;
  date: string;
  title: string;
  url: string;
  isAd?: boolean;
  values: Record<string, string>;
};

export type ReportPostTable = {
  title: string;
  note: string;
  columns: ReportPostColumn[];
  rows: ReportPostRow[];
  empty: string;
};

export type ReportInsight = { tone: 'good' | 'warn' | 'neutral'; title: string; fact: string; action?: string };

export type ReportExtras = {
  subscriptionFlow?: { days: FlowDay[]; periodLabel: string };
  formats?: { posts: RankingPost[]; periodLabel: string };
  postingTimes?: { posts: PostingPost[]; periodLabel: string };
};

export type ReportDocument = {
  platform: ReportPlatform;
  platformLabel: string;
  sourceName: string;
  sourceHandle?: string | null;
  sourceUrl?: string | null;
  sourcePhoto?: string | null;
  sourceMeta?: string | null;
  period: { dateFrom: string; dateTo: string };
  comparison?: { dateFrom: string; dateTo: string } | null;
  headline?: string | null;
  /** Три главных числа для обложки: значение и подпись. */
  coverFigures: Array<{ label: string; value: string }>;
  kpis: ReportKpiItem[];
  charts: ReportChartSpec[];
  extras: ReportExtras;
  posts: ReportPostTable;
  insights: ReportInsight[];
  notes: string[];
  generatedAt: Date;
};

const TOP_POSTS_LIMIT = 10;

function num(value: number, digits = 0) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value);
}

function pct(value: number | null) {
  if (value === null || !Number.isFinite(value)) return 'Недоступно';
  const absoluteValue = Math.abs(value);
  const digits = absoluteValue > 0 && absoluteValue < 0.01 ? 4 : absoluteValue > 0 && absoluteValue < 0.1 ? 3 : 1;
  return `${num(value, digits)}%`;
}

function plural(value: number, one: string, few: string, many: string) {
  const mod10 = Math.abs(value) % 10;
  const mod100 = Math.abs(value) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function periodLabel(period: { dateFrom: string; dateTo: string }) {
  return `${formatDate(period.dateFrom)} — ${formatDate(period.dateTo)}`;
}

function excerpt(text: string, limit = 110) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > limit ? `${clean.slice(0, limit - 1).trimEnd()}…` : clean;
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Срезы подписчиков за период: график не должен вылезать в историю за его границы. */
function snapshotPoints(history: SubscriberHistory | null, period: { dateFrom: string; dateTo: string }) {
  return (history?.points ?? []).filter((point) => point.date >= period.dateFrom && point.date <= period.dateTo);
}

function subscribersChart(history: SubscriberHistory | null, period: { dateFrom: string; dateTo: string }): ReportChartSpec[] {
  const points = snapshotPoints(history, period);
  if (points.filter((point) => point.subscribers !== null).length < 2) return [];
  return [{
    key: 'subscribers',
    title: 'Подписчики по дням',
    metric: 'Подписчики, человек',
    connectNulls: true,
    currentLabel: 'Ночные срезы Socstat',
    data: points.map((point) => ({ date: point.date, current: point.subscribers })),
    note: 'Socstat сохраняет число подписчиков раз в сутки. Первая точка появляется после ближайшего ночного среза.'
  }];
}

const MISSING_SNAPSHOTS_NOTE = 'График подписчиков появится, когда накопятся хотя бы два ночных среза Socstat.';

function subscribersMeta(count: number | null, hidden?: boolean) {
  if (hidden) return 'Подписчики скрыты';
  if (count === null) return null;
  return `${num(count)} ${plural(count, 'подписчик', 'подписчика', 'подписчиков')}`;
}

function sumPosts(posts: Array<{ views: number }>) {
  return posts.reduce((sum, post) => sum + post.views, 0);
}

// ——— VK ———

function buildVkCharts(analytics: CommunityAnalytics, history: SubscriberHistory | null): ReportChartSpec[] {
  const { stats, wall } = analytics;
  const charts: ReportChartSpec[] = [];
  const currentLabel = periodLabel(analytics.period);
  const previousLabel = periodLabel(analytics.previous.period);
  const reachDays = stats.dayGroups ?? [];

  if (!stats.unavailable && reachDays.some((day) => day.reach !== null)) {
    const previousDays = new Map((analytics.previous.stats?.dayGroups ?? []).map((day) => [day.dayIndex, day.reach]));
    charts.push({
      key: 'reach',
      title: 'Охват сообщества по дням',
      metric: 'Охват, человек',
      connectNulls: false,
      currentLabel,
      previousLabel: analytics.previous.stats ? previousLabel : undefined,
      data: reachDays.map((day) => ({ date: day.date, current: day.reach, previous: previousDays.get(day.dayIndex) ?? null })),
      note: 'Дни без данных показаны пропусками. Пунктир — предыдущий аналогичный период.'
    });
  } else if (wall.dayGroups.some((day) => day.averageViews !== null)) {
    const previousDays = new Map(analytics.previous.wall.dayGroups.map((day) => [day.dayIndex, day.averageViews]));
    charts.push({
      key: 'views',
      title: 'Средние просмотры поста по дате публикации',
      metric: 'Просмотры',
      connectNulls: false,
      currentLabel,
      previousLabel: analytics.previous.wall.available ? previousLabel : undefined,
      data: wall.dayGroups.map((day) => ({ date: day.date, current: day.averageViews, previous: previousDays.get(day.dayIndex) ?? null })),
      note: 'Просмотры на момент загрузки данных: свежие публикации ещё набирают. Дни без публикаций — пропуски.'
    });
  }

  if (wall.dayGroups.some((day) => day.er !== null)) {
    charts.push({
      key: 'engagement',
      title: 'ER публикаций по дням',
      metric: 'ER',
      percent: true,
      currentLabel,
      data: wall.dayGroups.map((day) => ({ date: day.date, current: day.er }))
    });
  }

  charts.push(...subscribersChart(history, analytics.period));
  return charts;
}

function buildVkInsights(analytics: CommunityAnalytics): ReportInsight[] {
  const { wall } = analytics;
  const previous = analytics.previous.wall.available ? analytics.previous.wall : null;
  const insights: ReportInsight[] = [];
  const erChange = getChange(wall.erAverage, previous?.erAverage ?? null);
  const postsChange = getChange(wall.periodPosts, previous?.periodPosts ?? null);

  if (erChange && postsChange && wall.periodPosts > 0) {
    const direction = erChange.state === 'down' ? 'снизился' : erChange.state === 'up' ? 'вырос' : 'почти не изменился';
    insights.push({
      tone: erChange.state === 'down' ? 'warn' : erChange.state === 'up' ? 'good' : 'neutral',
      title: `ER ${direction}${erChange.percent === null ? '' : ` на ${pct(Math.abs(erChange.percent))}`}`,
      fact: `ER ${pct(wall.erAverage)}, ${num(wall.periodPosts)} ${plural(wall.periodPosts, 'публикация', 'публикации', 'публикаций')}${postsChange.state === 'up' && erChange.state === 'down' ? ' — постов стало больше, а интереса к каждому меньше' : ''}.`,
      action: erChange.state === 'down' ? 'Проверьте слабые посты и повторяющиеся рубрики.' : 'Закрепите сильные темы и попробуйте их развить.'
    });
  }

  const viewsChange = getChange(wall.averageViewsPerPost, previous?.averageViewsPerPost ?? null);
  if (viewsChange) {
    insights.push({
      tone: viewsChange.state === 'down' ? 'warn' : viewsChange.state === 'up' ? 'good' : 'neutral',
      title: `Средние просмотры поста ${viewsChange.state === 'down' ? 'снизились' : viewsChange.state === 'up' ? 'выросли' : 'стабильны'}`,
      fact: `${num(wall.averageViewsPerPost)} ${plural(Math.round(wall.averageViewsPerPost), 'просмотр', 'просмотра', 'просмотров')} на пост${viewsChange.percent === null ? '' : `, ${viewsChange.percent > 0 ? '+' : ''}${pct(viewsChange.percent)} к прошлому периоду`}.`,
      action: 'Сравните время, тему и первые строки сильных и слабых постов.'
    });
  }

  const ranking = buildFormatRanking(wall.topPosts);
  const bestFormat = ranking.hasData ? ranking.best : null;
  if (bestFormat && bestFormat.medianViews !== null) {
    insights.push({
      tone: 'good',
      title: `${bestFormat.format} — сильный формат`,
      fact: `${num(bestFormat.posts)} ${plural(bestFormat.posts, 'органическая публикация', 'органические публикации', 'органических публикаций')}, медиана просмотров ${num(bestFormat.medianViews)}, медианный ER ${pct(bestFormat.medianEr)}.`,
      action: 'Добавьте 1–2 публикации этого формата в контент-план и сравните результат.'
    });
  }

  const ads = wall.topPosts.filter((post) => post.isAd).length;
  if (ads) {
    insights.push({
      tone: 'neutral',
      title: `${num(ads)} ${plural(ads, 'рекламная публикация', 'рекламные публикации', 'рекламных публикаций')}`,
      fact: `Это ${pct((ads / Math.max(wall.periodPosts, 1)) * 100)} публикаций периода, их метрики заметно отличаются от обычных постов.`,
      action: 'Оценивайте контент без рекламы: она исключена из выводов о форматах и времени.'
    });
  }

  return insights.slice(0, 4);
}

function buildVkReport(analytics: CommunityAnalytics, history: SubscriberHistory | null): ReportDocument {
  const { wall, stats, group } = analytics;
  const previousWall = analytics.previous.wall.available ? analytics.previous.wall : null;
  const statsUnavailable = stats.unavailable;
  const comparison = analytics.previous.period;
  const hasPosts = wall.periodPosts > 0;

  const kpis: ReportKpiItem[] = [
    statsUnavailable
      ? { label: 'Охват сообщества', value: 'Недоступно', unavailable: true, caption: 'VK не отдаёт статистику этого сообщества' }
      : {
        label: 'Охват сообщества',
        value: num(stats.reach),
        change: getChange(stats.reach, analytics.previous.stats?.reach ?? null),
        breakdown: reachBreakdown(stats.reach, stats.reachSubscribers),
        caption: 'Уникальные люди, видевшие записи'
      },
    { label: 'Реакции', value: num(wall.actions), change: getChange(wall.actions, previousWall?.actions ?? null), caption: 'Лайки, репосты и комментарии' },
    { label: 'ER', value: hasPosts ? pct(wall.erAverage) : '—', change: hasPosts ? getChange(wall.erAverage, previousWall?.erAverage ?? null) : null, isEr: hasPosts, caption: hasPosts ? 'Средняя вовлечённость поста' : 'Публикаций за период нет' },
    { label: 'Средние просмотры поста', value: hasPosts ? num(wall.averageViewsPerPost) : '—', change: hasPosts ? getChange(wall.averageViewsPerPost, previousWall?.averageViewsPerPost ?? null) : null, caption: hasPosts ? 'На момент загрузки' : 'Публикаций за период нет' },
    { label: 'Публикации', value: num(wall.periodPosts), change: getChange(wall.periodPosts, previousWall?.periodPosts ?? null), caption: 'Вышли за период' },
    { label: 'Подписчики', value: group.membersCount === null ? 'Недоступно' : num(group.membersCount), unavailable: group.membersCount === null, caption: group.membersCount === null ? undefined : 'Сейчас' }
  ];

  const top = [...wall.topPosts].sort((left, right) => right.views - left.views).slice(0, TOP_POSTS_LIMIT);
  const withReach = top.some((post) => typeof post.reach === 'number' && post.reach > 0);
  const withBookmarks = top.some((post) => typeof post.bookmarks === 'number' && post.bookmarks > 0);
  const columns: ReportPostColumn[] = [
    { key: 'views', label: 'Просмотры', numeric: true },
    { key: 'reactions', label: 'Реакции', numeric: true },
    { key: 'er', label: 'ER', numeric: true },
    ...(withReach ? [{ key: 'reach', label: 'Охват', numeric: true }] : []),
    ...(withBookmarks ? [{ key: 'bookmarks', label: 'Сохранения', numeric: true }] : [])
  ];

  const charts = buildVkCharts(analytics, history);
  const notes = [
    'Просмотры, реакции и охват — на момент загрузки данных. Свежие публикации ещё набирают показатели, поэтому сравнение с прошлым периодом смещено в его пользу.',
    'ER считается относительно текущего числа подписчиков, а не размера аудитории на дату публикации.',
    ...(charts.some((chart) => chart.key === 'subscribers') ? [] : [MISSING_SNAPSHOTS_NOTE]),
    ...(statsUnavailable ? ['VK не даёт Socstat доступ к статистике этого сообщества: охват недоступен, прирост подписчиков считается по ночным срезам.'] : []),
    ...(previousWall ? [] : ['В прошлом периоде не было публикаций — сравнивать не с чем, дельты не показаны.']),
    ...(wall.isComplete ? [] : ['Часть публикаций периода могла не попасть в выборку из-за лимитов VK.']),
    ...analytics.warnings
  ];

  const headline = wall.periodPosts
    ? `Вышло ${num(wall.periodPosts)} ${plural(wall.periodPosts, 'публикация', 'публикации', 'публикаций')}, в среднем ${num(wall.averageViewsPerPost)} ${plural(Math.round(wall.averageViewsPerPost), 'просмотр', 'просмотра', 'просмотров')} и ER ${pct(wall.erAverage)} на пост.`
    : 'За выбранный период публикаций нет.';

  return {
    platform: 'vk',
    platformLabel: 'ВКонтакте · аналитика сообщества',
    sourceName: group.name,
    sourceHandle: group.screenName ? `@${group.screenName}` : null,
    sourceUrl: group.url ?? null,
    sourcePhoto: group.photo ?? null,
    sourceMeta: subscribersMeta(group.membersCount),
    period: analytics.period,
    comparison,
    headline,
    coverFigures: [
      { label: 'Охват за период', value: statsUnavailable ? 'Недоступно' : num(stats.reach) },
      { label: 'ER', value: hasPosts ? pct(wall.erAverage) : '—' },
      { label: 'Публикации', value: num(wall.periodPosts) }
    ],
    kpis,
    charts,
    extras: {
      subscriptionFlow: statsUnavailable ? undefined : { days: stats.dayGroups ?? [], periodLabel: periodLabel(analytics.period) },
      formats: { posts: wall.topPosts, periodLabel: periodLabel(analytics.period) },
      postingTimes: { posts: wall.topPosts.filter((post) => !post.isAd), periodLabel: periodLabel(analytics.period) }
    },
    posts: {
      title: 'Публикации',
      note: `Топ-${TOP_POSTS_LIMIT} публикаций периода по просмотрам.`,
      columns,
      rows: top.map((post) => ({
        id: String(post.id),
        date: post.date,
        title: excerpt(post.text) || 'Публикация без текста',
        url: post.url,
        isAd: post.isAd,
        values: {
          views: num(post.views),
          reactions: num(post.likes + post.reposts + post.comments),
          er: pct(post.er),
          reach: post.reach ? num(post.reach) : '—',
          bookmarks: post.bookmarks ? num(post.bookmarks) : '—'
        }
      })),
      empty: 'За выбранный период публикаций не найдено.'
    },
    insights: buildVkInsights(analytics),
    notes,
    generatedAt: new Date()
  };
}

// ——— Telegram ———

function buildTelegramCharts(analytics: TelegramAnalytics, history: SubscriberHistory | null): ReportChartSpec[] {
  const charts: ReportChartSpec[] = [];
  const currentLabel = periodLabel(analytics.period);
  const dayViews = analytics.daily.map((day) => ({ date: day.date, current: day.posts ? day.views / day.posts : null }));
  if (dayViews.some((day) => day.current !== null)) {
    charts.push({
      key: 'views',
      title: 'Средние просмотры поста по дате публикации',
      metric: 'Просмотры',
      connectNulls: false,
      currentLabel,
      data: dayViews,
      note: 'Просмотры накопительные и показаны на момент загрузки: свежие публикации ещё набирают аудиторию.'
    });
  }
  charts.push(...subscribersChart(history, analytics.period));
  return charts;
}

function buildTelegramInsights(analytics: TelegramAnalytics): ReportInsight[] {
  const posts = analytics.posts;
  if (!posts.length) return [];
  const byEngagement = [...posts].sort((left, right) => right.engagement - left.engagement)[0];
  const byViews = [...posts].sort((left, right) => right.views - left.views)[0];
  const media = posts.filter((post) => post.mediaType).length;
  const insights: ReportInsight[] = [{
    tone: 'good',
    title: `Лидер по вовлечению — публикация от ${formatDate(byEngagement.date)}`,
    fact: `${num(byEngagement.engagement)} действий и ${num(byEngagement.views)} просмотров.`,
    action: 'Используйте её тему и подачу как ориентир для следующих публикаций.'
  }];
  if (byViews.id !== byEngagement.id) {
    insights.push({
      tone: 'neutral',
      title: `Максимум просмотров — ${num(byViews.views)}`,
      fact: `Публикация от ${formatDate(byViews.date)} заметно влияет на средние показатели периода.`,
      action: 'Сравните её формат и время выхода с остальными постами.'
    });
  }
  insights.push({
    tone: 'neutral',
    title: `Публикаций с вложениями: ${num(media)}`,
    fact: `${pct(media / posts.length * 100)} контента периода содержит медиа.`,
    action: 'Сопоставьте этот показатель с лидерами по просмотрам и реакциям.'
  });
  return insights;
}

function buildTelegramReport(analytics: TelegramAnalytics, history: SubscriberHistory | null): ReportDocument {
  const { summary, channel } = analytics;
  const previous = analytics.previous.summary;
  const hasPrevious = previous.posts > 0;
  const comparison = hasPrevious ? analytics.previous.period : null;
  const period = analytics.period;
  const hasPosts = summary.posts > 0;

  const kpis: ReportKpiItem[] = [
    { label: 'Публикации', value: num(summary.posts), change: getChange(summary.posts, hasPrevious ? previous.posts : null), caption: `${num(summary.postsPerWeek, 1)} в неделю` },
    { label: 'Просмотры', value: num(summary.views), caption: 'Сумма просмотров публикаций' },
    { label: 'Средние просмотры поста', value: hasPosts ? num(summary.averageViews) : '—', change: hasPosts ? getChange(summary.averageViews, hasPrevious ? previous.averageViews : null) : null, caption: hasPosts ? 'На момент загрузки' : 'Публикаций за период нет' },
    { label: 'Действия', value: num(summary.actions), caption: 'Реакции, комментарии и пересылки' },
    { label: 'ER по просмотрам', value: hasPosts ? pct(summary.engagementRate) : '—', change: hasPosts ? getChange(summary.engagementRate, hasPrevious ? previous.engagementRate : null) : null, isEr: hasPosts, caption: hasPosts ? 'Доля действий от просмотров' : 'Публикаций за период нет' },
    { label: 'Пересылки', value: num(summary.forwards), caption: 'Публичный счётчик Telegram' }
  ];

  const top = [...analytics.posts].sort((left, right) => right.views - left.views).slice(0, TOP_POSTS_LIMIT);
  const columns: ReportPostColumn[] = [
    { key: 'views', label: 'Просмотры', numeric: true },
    { key: 'reactions', label: 'Реакции', numeric: true },
    { key: 'forwards', label: 'Пересылки', numeric: true },
    { key: 'comments', label: 'Комментарии', numeric: true },
    { key: 'er', label: 'ER', numeric: true }
  ];

  const formats: RankingPost[] = analytics.posts.map((post) => ({
    contentType: post.mediaType
      ? { photo: 'Фото', video: 'Видео', document: 'Файл', poll: 'Опрос', other: 'Медиа' }[post.mediaType]
      : 'Без вложений',
    views: post.views,
    er: post.views ? (post.engagement / post.views) * 100 : null
  }));
  const postingPosts: PostingPost[] = analytics.posts.map((post) => ({
    date: post.date,
    views: post.views,
    er: post.views ? (post.engagement / post.views) * 100 : null
  }));
  const charts = buildTelegramCharts(analytics, history);

  return {
    platform: 'telegram',
    platformLabel: 'Telegram · аналитика канала',
    sourceName: channel.title,
    sourceHandle: channel.username ? `@${channel.username}` : null,
    sourceUrl: channel.url ?? null,
    sourcePhoto: channel.photo ?? null,
    sourceMeta: subscribersMeta(channel.subscribers),
    period,
    comparison,
    headline: summary.posts
      ? `Вышло ${num(summary.posts)} ${plural(summary.posts, 'публикация', 'публикации', 'публикаций')} — ${num(summary.postsPerWeek, 1)} в неделю. В среднем ${num(summary.averageViews)} ${plural(Math.round(summary.averageViews), 'просмотр', 'просмотра', 'просмотров')} на пост, ER ${pct(summary.engagementRate)} от просмотров.`
      : 'За выбранный период публикаций нет.',
    coverFigures: [
      { label: 'Просмотры', value: num(summary.views) },
      { label: 'ER по просмотрам', value: hasPosts ? pct(summary.engagementRate) : '—' },
      { label: 'Публикации', value: num(summary.posts) }
    ],
    kpis,
    charts,
    extras: {
      formats: { posts: formats, periodLabel: periodLabel(period) },
      postingTimes: { posts: postingPosts, periodLabel: periodLabel(period) }
    },
    posts: {
      title: 'Публикации',
      note: `Топ-${TOP_POSTS_LIMIT} публикаций периода по просмотрам.`,
      columns,
      rows: top.map((post) => ({
        id: String(post.id),
        date: post.date,
        title: excerpt(post.text) || 'Публикация без текста',
        url: post.url,
        values: {
          views: num(post.views),
          reactions: num(post.reactions),
          forwards: num(post.forwards),
          comments: num(post.comments),
          er: pct(post.views ? (post.engagement / post.views) * 100 : null)
        }
      })),
      empty: 'За выбранный период публикаций не найдено.'
    },
    insights: buildTelegramInsights(analytics),
    notes: [
      'Просмотры, реакции и пересылки Telegram — публичные счётчики на момент загрузки.',
      'У Telegram нет доступного публично охвата и официальных подписок/отписок — эти блоки не входят в отчёт.',
      ...(charts.some((chart) => chart.key === 'subscribers') ? [] : [MISSING_SNAPSHOTS_NOTE]),
      ...(hasPrevious ? [] : ['В прошлом периоде не было публикаций — сравнивать не с чем, дельты не показаны.']),
      ...(analytics.posts.length ? [] : ['Публикаций за период нет: средние значения не показаны, чтобы не выдавать отсутствие данных за ноль.'])
    ],
    generatedAt: new Date()
  };
}

// ——— YouTube ———

function youtubeEngagement(post: { views: number; likes: number; comments: number }) {
  return post.views > 0 ? ((post.likes + post.comments) / post.views) * 100 : null;
}

function buildYoutubeCharts(analytics: CommunityAnalytics, history: SubscriberHistory | null): ReportChartSpec[] {
  const charts: ReportChartSpec[] = [];
  const currentLabel = periodLabel(analytics.period);
  const { wall } = analytics;
  const previousDays = new Map(analytics.previous.wall.dayGroups.map((day) => [day.dayIndex, day.averageViews]));
  if (wall.dayGroups.some((day) => day.averageViews !== null)) {
    charts.push({
      key: 'views',
      title: 'Средние просмотры видео по дате публикации',
      metric: 'Просмотры',
      connectNulls: false,
      currentLabel,
      previousLabel: analytics.previous.wall.available ? periodLabel(analytics.previous.period) : undefined,
      data: wall.dayGroups.map((day) => ({ date: day.date, current: day.averageViews, previous: previousDays.get(day.dayIndex) ?? null })),
      note: 'Просмотры на момент загрузки: свежие видео ещё набирают. Дни без публикаций — пропуски.'
    });
  }
  charts.push(...subscribersChart(history, analytics.period));
  return charts;
}

function buildYoutubeInsights(analytics: CommunityAnalytics): ReportInsight[] {
  const posts = analytics.wall.topPosts;
  if (!posts.length) return [];
  const totalViews = sumPosts(posts);
  const byViews = [...posts].sort((left, right) => right.views - left.views)[0];
  const byEngagement = [...posts].filter((post) => post.views > 0).sort((left, right) => (youtubeEngagement(right) ?? 0) - (youtubeEngagement(left) ?? 0))[0];
  const insights: ReportInsight[] = [{
    tone: 'neutral',
    title: `Лидер по просмотрам — ${excerpt(byViews.media[0]?.title || byViews.text, 90) || 'видео периода'}`,
    fact: `${num(byViews.views)} просмотров — ${pct(totalViews ? (byViews.views / totalViews) * 100 : null)} всех просмотров периода.`,
    action: 'Разберите тему, заголовок и подачу этого видео.'
  }];
  if (byEngagement && byEngagement.id !== byViews.id) {
    insights.push({
      tone: 'good',
      title: `Лучшая вовлечённость — ${excerpt(byEngagement.media[0]?.title || byEngagement.text, 90) || 'видео периода'}`,
      fact: `${pct(youtubeEngagement(byEngagement))} реакций от просмотров.`,
      action: 'Проверьте, что в этом видео удерживает зрителя.'
    });
  }
  if (typeof analytics.stats.subscriberGrowth === 'number') {
    insights.push({
      tone: analytics.stats.subscriberGrowth >= 0 ? 'good' : 'warn',
      title: `Канал ${analytics.stats.subscriberGrowth >= 0 ? 'вырос' : 'потерял'} ${num(Math.abs(analytics.stats.subscriberGrowth))} ${plural(Math.abs(analytics.stats.subscriberGrowth), 'подписчика', 'подписчика', 'подписчиков')}`,
      fact: 'Прирост за период по ночным срезам Socstat.',
      action: 'Сопоставьте прирост с публикациями периода.'
    });
  }
  return insights;
}

function buildYoutubeReport(analytics: CommunityAnalytics, history: SubscriberHistory | null): ReportDocument {
  const { wall, group, stats } = analytics;
  const posts = wall.topPosts;
  const views = sumPosts(posts);
  const likes = posts.reduce((sum, post) => sum + post.likes, 0);
  const comments = posts.reduce((sum, post) => sum + post.comments, 0);
  const periodDays = Math.max(1, Math.round((new Date(`${analytics.period.dateTo}T00:00:00`).getTime() - new Date(`${analytics.period.dateFrom}T00:00:00`).getTime()) / 86_400_000) + 1);
  const viewsPerDay = median(posts.map((post) => post.views / Math.max(1, (Date.now() - new Date(post.date).getTime()) / 86_400_000)));
  const previousWall = analytics.previous.wall;
  const hasPreviousVideos = previousWall.available && previousWall.periodPosts > 0;

  const kpis: ReportKpiItem[] = [
    { label: 'Опубликовано', value: num(posts.length), change: getChange(posts.length, hasPreviousVideos ? previousWall.periodPosts : null), caption: `${num(posts.length / periodDays * 7, 1)} видео в неделю` },
    { label: 'Просмотры', value: num(views), change: getChange(views, hasPreviousVideos ? previousWall.views : null), caption: 'Видео периода, на момент загрузки' },
    { label: 'Медиана просмотров в день', value: num(viewsPerDay, 1), caption: 'С учётом возраста каждого видео' },
    { label: 'Вовлечённость', value: pct(views ? ((likes + comments) / views) * 100 : null), change: getChange(views ? ((likes + comments) / views) * 100 : null, hasPreviousVideos ? previousWall.erAverage : null), isEr: true, caption: 'Лайки и комментарии к просмотрам' },
    { label: 'Подписчики', value: group.membersCount === null ? 'Недоступно' : num(group.membersCount), unavailable: group.membersCount === null, caption: typeof stats.subscriberGrowth === 'number' ? `${stats.subscriberGrowth >= 0 ? '+' : ''}${num(stats.subscriberGrowth)} за период` : 'Прирост по срезам пока не накоплен' },
    { label: 'Просмотры канала', value: typeof group.channelViewCount === 'number' ? num(group.channelViewCount) : 'Недоступно', unavailable: typeof group.channelViewCount !== 'number', caption: 'За всё время' }
  ];

  const top = [...posts].sort((left, right) => right.views - left.views).slice(0, TOP_POSTS_LIMIT);
  const columns: ReportPostColumn[] = [
    { key: 'views', label: 'Просмотры', numeric: true },
    { key: 'velocity', label: 'В день', numeric: true },
    { key: 'likes', label: 'Лайки', numeric: true },
    { key: 'comments', label: 'Комментарии', numeric: true },
    { key: 'er', label: 'Вовлечённость', numeric: true }
  ];
  const charts = buildYoutubeCharts(analytics, history);

  return {
    platform: 'youtube',
    platformLabel: 'YouTube · аналитика канала',
    sourceName: group.name,
    sourceHandle: group.screenName ? `@${group.screenName}` : null,
    sourceUrl: group.url ?? null,
    sourcePhoto: group.photo ?? null,
    sourceMeta: subscribersMeta(group.membersCount, group.subscribersHidden),
    period: analytics.period,
    comparison: analytics.previous.period,
    headline: posts.length
      ? `Вышло ${num(posts.length)} ${plural(posts.length, 'видео', 'видео', 'видео')} — ${num(posts.length / periodDays * 7, 1)} в неделю. Типичное видео набирает ${num(viewsPerDay)} ${plural(Math.round(viewsPerDay), 'просмотр', 'просмотра', 'просмотров')} в день.`
      : 'За выбранный период видео не найдено.',
    coverFigures: [
      { label: 'Просмотры видео', value: num(views) },
      { label: 'Вовлечённость', value: pct(views ? ((likes + comments) / views) * 100 : null) },
      { label: 'Видео за период', value: num(posts.length) }
    ],
    kpis,
    charts,
    extras: {},
    posts: {
      title: 'Видео периода',
      note: `Топ-${TOP_POSTS_LIMIT} видео по просмотрам.`,
      columns,
      rows: top.map((post) => ({
        id: String(post.id),
        date: post.date,
        title: excerpt(post.media[0]?.title || post.text) || 'Видео без названия',
        url: post.url,
        values: {
          views: num(post.views),
          velocity: num(post.views / Math.max(1, (Date.now() - new Date(post.date).getTime()) / 86_400_000), 1),
          likes: num(post.likes),
          comments: num(post.comments),
          er: pct(youtubeEngagement(post))
        }
      })),
      empty: 'За выбранный период видео не найдено.'
    },
    insights: buildYoutubeInsights(analytics),
    notes: [
      'Публичные данные YouTube: просмотры, лайки и комментарии на момент загрузки.',
      'Свежие видео ещё набирают просмотры — сравнение с прошлым периодом смещено в его пользу.',
      ...(charts.some((chart) => chart.key === 'subscribers') ? [] : [MISSING_SNAPSHOTS_NOTE]),
      ...(posts.length ? [] : ['За период нет видео: средние значения не показаны, чтобы не выдавать отсутствие данных за ноль.']),
      ...(hasPreviousVideos ? [] : ['В прошлом периоде не было видео — сравнивать не с чем, дельты не показаны.'])
    ],
    generatedAt: new Date()
  };
}

export function buildReportDocument(
  analytics: CommunityAnalytics | TelegramAnalytics,
  history: SubscriberHistory | null,
  platform: ReportPlatform
): ReportDocument {
  if (platform === 'telegram') return buildTelegramReport(analytics as TelegramAnalytics, history);
  if (platform === 'youtube') return buildYoutubeReport(analytics as CommunityAnalytics, history);
  return buildVkReport(analytics as CommunityAnalytics, history);
}
