import type { ContentPlanStats } from '../../api/src/models/contentPlanActivity';
export type User = {
  id?: string;
  vkId?: string;
  first_name: string;
  last_name: string;
  userFullName: string;
  photo_200?: string;
  activeTo: string;
  activeToExact?: string;
  trialEndsAt?: string;
  freeGroupsDisabled?: boolean;
  vkCommunityPilot?: boolean;
  isAdmin: boolean;
  enforceAccessRestrictions: boolean;
  /** Бесплатный полный отчёт без доступа; null, когда доступ активен. */
  reportPass?: ReportPassState | null;
  vkReports?: VkReportSettings;
  /** Подбор площадок включён этому пользователю переключателем фичи. */
  placementsEnabled?: boolean;
  /** Пользователю доступен собственный или совместный контент-план. */
  contentPlanEnabled?: boolean;
  /** Режим фичи contentPlan: по нему показываем плашку «только для админов». */
  contentPlanMode?: FeatureMode;
};

/** Один полный отчёт VK или YouTube на 24 часа раз в 30 дней для пользователя без доступа. */
export type ReportPassState =
  | { status: 'available' }
  | { status: 'active'; platform: 'vk' | 'youtube'; sourceId: string; sourceName: string; expiresAt: string; nextAt: string }
  | { status: 'used'; nextAt: string };

/** Еженедельный отчёт сообщением от сообщества socstat во VK. enabled — фича включена этому пользователю. */
export type VkReportSettings = {
  enabled: boolean;
  vkConnected: boolean;
  weeklyReport: boolean;
  connectUrl: string;
};

export type FeatureMode = 'off' | 'admins' | 'all';
export type FeatureFlag = { key: 'vkReports' | 'placements' | 'contentPlan' | 'contentPlanImages' | 'survey' | 'dayPlan'; mode: FeatureMode; updatedAt: string | null };

export type SocialPlatform = 'vk' | 'youtube' | 'telegram';

export type ComparisonCollection = {
  id: string;
  purpose?: 'comparison' | 'posts';
  name: string;
  period: AnalyticsPeriod;
  sources: Array<{ platform: SocialPlatform; externalId: string; name: string; handle?: string; photo?: string; membersCount?: number | null }>;
  updatedAt: string;
};

export type TelegramAnalytics = {
  channel: {
    id: string;
    username: string;
    title: string;
    description: string;
    photo: string;
    subscribers: number | null;
    url: string;
    verified: boolean;
    canViewAdminStats: boolean;
  };
  period: { key: AnalyticsPeriod; dateFrom: string; dateTo: string };
  summary: {
    posts: number;
    views: number;
    reactions: number;
    comments: number;
    forwards: number;
    actions: number;
    averageViews: number;
    averageReachRate: number | null;
    engagementRate: number;
    postsPerWeek: number;
  };
  daily: Array<{ date: string; posts: number; views: number; reactions: number; comments: number; forwards: number }>;
  previous: {
    period: { dateFrom: string; dateTo: string };
    summary: {
      posts: number;
      views: number;
      reactions: number;
      comments: number;
      forwards: number;
      actions: number;
      averageViews: number;
      averageReachRate: number | null;
      engagementRate: number;
      postsPerWeek: number;
    };
    daily: Array<{ date: string; posts: number; views: number; reactions: number; comments: number; forwards: number }>;
    posts: TelegramAnalytics['posts'];
  };
  posts: Array<{
    id: number;
    date: string;
    timestamp: number;
    text: string;
    url: string;
    views: number;
    forwards: number;
    reactions: number;
    comments: number;
    engagement: number;
    mediaType: 'photo' | 'video' | 'document' | 'poll' | 'other' | null;
    mediaUrl?: string;
  }>;
};

export type SocialChannel = {
  platform: SocialPlatform;
  externalId: string;
  name: string;
  handle?: string;
  url: string;
  photo?: string;
  followersCount?: number | null;
};

export type SavedGroup = SocialChannel & {
  id: string;
  source: 'free' | 'bonus' | 'bookmark' | 'favorite' | 'managed';
  isTracked: boolean;
  trackedSince?: string;
  vkGroupId: string;
  membersCount?: number | null;
};

export type YoutubeChannel = {
  platform: 'youtube';
  id: string;
  externalId: string;
  name: string;
  description: string;
  handle?: string;
  url: string;
  photo?: string;
  followersCount: number | null;
  subscribersHidden: boolean;
  videoCount: number;
  viewCount: number;
};

export type TelegramChannel = {
  platform: 'telegram';
  id: string;
  externalId: string;
  name: string;
  description: string;
  handle: string;
  url: string;
  photo?: string;
  followersCount: number | null;
  verified: boolean;
};

export type VkGroup = {
  id: number;
  name: string;
  screen_name?: string;
  photo_50?: string;
  photo_100?: string;
  photo_200?: string;
  members_count?: number;
  is_admin?: number | boolean;
  is_member?: number | boolean;
  is_subscribed?: number | boolean;
};

export type VkListResponse<T> = {
  count: number;
  items: T[];
};

export type DashboardPeriod = 'today' | 'yesterday' | 'last7days' | 'last30days' | 'last90days' | 'currentMonth' | 'custom';

export type DashboardSummaryItem = {
  activityUnavailable?: boolean;
  cachedMetricsAt?: string;
  vkStatsLimited?: boolean;
  savedGroupId: string;
  source: string;
  platform: SocialPlatform;
  group: {
    id: number | string;
    name: string;
    screenName?: string;
    photo?: string;
  };
  membersCount: number | null;
  isManagedByUser: boolean;
  statsAvailable: boolean | null;
  growth: {
    total: number;
    subscribed: number;
    unsubscribed: number;
  };
  traffic: {
    views: number;
  };
  reach: {
    subscribers: number | null;
    total: number | null;
  };
  activity: {
    likes: number;
    reposts: number;
    comments: number;
  };
  /** Прирост подписчиков по ежедневным срезам Socstat (Telegram, YouTube и VK без доступа к статистике). */
  snapshotGrowth: SnapshotGrowth | null;
  warnings: string[];
  error: null | {
    code: string;
    message: string;
    vkCode?: number;
  };
};

export type SnapshotGrowth = {
  total: number | null;
  since: string | null;
  historySince: string | null;
  /** Without access the server hides the number and sends only the direction. */
  locked?: boolean;
  direction?: 'up' | 'down' | 'steady' | null;
};

export type SubscriberHistory = {
  platform: SocialPlatform;
  externalId: string;
  days: number;
  points: Array<{ date: string; subscribers: number | null; change: number | null }>;
  periodGrowth: SnapshotGrowth | null;
};

export type DashboardSummary = {
  period: {
    key: DashboardPeriod;
    dateFrom: string;
    dateTo: string;
  };
  groups: DashboardSummaryItem[];
};

export type VkPermissions = {
  mask: number;
  permissions: Record<string, boolean>;
  requiredForDashboard: {
    groups: boolean;
    stats: boolean;
    wall: boolean;
  };
};

export type VkAppInfo = {
  count?: number;
  items?: Array<{
    id: number;
    title: string;
    type?: string;
    author_id?: number;
    author_url?: string;
    screen_name?: string;
    description?: string;
  }>;
};

export type VkOAuthDebug = {
  clientId: string;
  scope: string;
  forceRevoke: boolean;
  codeRedirectUrl: string;
  implicitRedirectUrl: string;
  codeAuthorizeUrl: string;
  implicitAuthorizeUrl: string;
  productionLegacyAuthorizeUrl: string;
};

export type VkTokenStatus = {
  hasToken: boolean;
  isExpired: boolean;
  expiresAt: string | null;
  scopes: string[];
  createdAt: string | null;
  updatedAt: string | null;
};

export type VkManualStatsResult = unknown;

export type VkChannelDebug = {
  groupInfo: unknown;
  wall: null | {
    count?: number;
    items?: Array<{
      id?: number;
      date?: number;
      text?: string;
      likes?: { count?: number };
      reposts?: { count?: number };
      comments?: { count?: number };
      views?: { count?: number };
    }>;
  };
  postReach: unknown | null;
  stats: unknown | null;
  warnings: string[];
};

export type AnalyticsPeriod = 'week' | 'twoWeek' | 'month' | 'currentMonth' | 'previousMonth' | 'custom';

export type CommunityAnalytics = {
  vkStatsLimited?: boolean;
  platform?: 'vk' | 'youtube' | 'telegram';
  period: {
    key: AnalyticsPeriod;
    dateFrom: string;
    dateTo: string;
  };
  group: {
    id: number | string;
    platform?: 'vk' | 'youtube' | 'telegram';
    externalId?: string;
    name: string;
    screenName?: string;
    description?: string;
    photo?: string;
    membersCount: number | null;
    url?: string;
    subscribersHidden?: boolean;
    channelViewCount?: number;
    publicVideoCount?: number;
    isManagedByCurrentUser?: boolean;
  };
  stats: {
    unavailable: boolean;
    /** Ответ VK, объясняющий, почему статистика недоступна. */
    unavailableReason?: string | null;
    growth: number;
    subscribed: number;
    unsubscribed: number;
    views: number;
    reach: number | null;
    reachSubscribers: number | null;
    /** YouTube: прирост подписчиков за период по снимкам; null — снимков не хватает. */
    subscriberGrowth?: number | null;
    /** YouTube: прирост просмотров канала за период по снимкам. */
    channelViewsGrowth?: number | null;
    dayGroups?: Array<{ date: string; dayIndex: number; reach: number | null; subscribed: number | null; unsubscribed: number | null }>;
  };
  wall: {
    totalPosts: number;
    periodPosts: number;
    actions: number;
    likes: number;
    reposts: number;
    comments: number;
    views: number;
    averageActionsPerPost: number;
    averageActionsPerDay: number;
    averagePostsPerDay: number;
    averageViewsPerPost: number;
    maxViews: number;
    minViews: number;
    adsPosts: number;
    erAverage: number;
    erMax: number;
    medianViewsPerPost?: number;
    availability?: {
      subscribers: boolean;
      views: boolean;
      likes: boolean;
      comments: boolean;
      reposts: boolean;
      er: boolean;
    };
    isComplete: boolean;
    /** С какого дня собираются снимки постов: раньше него 7-дневных просмотров нет. */
    maturedSince?: string | null;
    dayGroups: Array<{
      date: string;
      dayIndex: number;
      posts: number;
      likes: number;
      reposts: number;
      comments: number;
      actions: number;
      views: number;
      er: number | null;
      averageViews: number | null;
      averageActionsPerPost: number | null;
    }>;
    topPosts: Array<{
      id: number;
      date: string;
      text: string;
      url: string;
      media: Array<{
        type: 'photo' | 'video' | 'gif';
        url: string;
        title: string;
      }>;
      likes: number;
      reposts: number;
      comments: number;
      views: number;
      er: number;
      isAd: boolean;
      contentType: string;
      /** partnerStats: охват поста. */
      reach?: number | null;
      bookmarks?: number | null;
      hides?: number | null;
      subscriptions?: number | null;
      /** Клики по ссылкам есть только у историй, у постов обычно null. */
      linkClicks?: number | null;
      /** Просмотры через 7 суток по снимкам; null — снимков нужного возраста нет. */
      viewsAt7d?: number | null;
    }>;
  };
  previous: {
    period: {
      dateFrom: string;
      dateTo: string;
    };
    stats: null | {
      growth: number;
      reach: number | null;
      dayGroups?: Array<{ date: string; dayIndex: number; reach: number | null; subscribed: number | null; unsubscribed: number | null }>;
    };
    wall: CommunityAnalytics['wall'] & { available: boolean };
  };
  photos: {
    total: number;
    period: number;
    likes: number;
    reposts: number;
    comments: number;
    views: number;
  };
  videos: {
    total: number;
    period: number;
    likes: number;
    reposts: number;
    comments: number;
    views: number;
  };
  warnings: string[];
  unavailableMetrics?: Record<string, boolean>;
  /** Present when the user has no access: closed metrics are zeroed by the server. */
  preview?: {
    insights: Array<{ tone: 'good' | 'warn' | 'neutral'; title: string }>;
    hiddenPosts: number;
    snapshotGrowth: SnapshotGrowth | null;
  };
  /** Present when the full report is open by the free pass. */
  reportPass?: { expiresAt: string };
};

export type CompareItem = {
  groupId: string;
  platform?: SocialPlatform;
  analytics: CommunityAnalytics | null;
  error: null | {
    code: string;
    message: string;
    vkCode?: number;
  };
};

export type CompareResult = {
  items: CompareItem[];
};

export type PostsAnalysisGroup = {
  groupId: string;
  platform?: SocialPlatform;
  group: CommunityAnalytics['group'] | null;
  summary: null | {
    totalPosts: number;
    periodPosts: number;
    likes: number;
    reposts: number;
    comments: number;
    views: number;
    actions: number;
    averageActionsPerPost: number;
    averageViewsPerPost: number;
    erAverage: number;
  };
  error: null | {
    code: string;
    message: string;
    vkCode?: number;
  };
};

export type PostsAnalysisPost = {
  id: string;
  vkId: number;
  group: CommunityAnalytics['group'];
  date: string;
  text: string;
  url: string;
  media: Array<{
    type: 'photo' | 'video' | 'gif' | 'document' | 'poll' | 'other';
    url: string;
    title: string;
  }>;
  likes: number;
  reposts: number;
  comments: number;
  views: number;
  actions: number;
  er: number;
  isAd: boolean;
  contentType?: string;
};

export type PostsAnalysisResult = {
  period: {
    key: AnalyticsPeriod;
    dateFrom: string;
    dateTo: string;
  };
  groups: PostsAnalysisGroup[];
  posts: PostsAnalysisPost[];
};

export type NewsItem = {
  id: string;
  title: string;
  date: string;
  body: string;
};

export type PaymentPlan = {
  id: 'day' | 'month' | 'quarter' | 'year' | 'admin-test';
  title: string;
  months?: number;
  days?: number;
  priceRub: number;
  monthlyPriceRub?: number;
  durationLabel?: string;
};

export type PaymentIntent = {
  paymentId: string;
  provider: 'yoomoney';
  action: string;
  method: 'POST';
  fields: Record<string, string>;
};

export type PaymentHistoryItem = {
  id: string;
  provider: string;
  amount: number;
  period: string;
  status: 'pending' | 'paid' | 'failed' | string;
  providerTransactionId?: string;
  createdAt: string;
  updatedAt: string;
};

export type AdminPaymentHistoryItem = PaymentHistoryItem & {
  user: null | {
    id: string;
    vkId: string;
    name: string;
    activeTo: string;
  };
};

export type AdminUserPaymentItem = AdminPaymentHistoryItem & {
  paidAt: string | null;
};

export type AdminPaymentActionResult = {
  status: string;
  activeTo?: string;
  payment: AdminPaymentHistoryItem | null;
};

export type AdminPaymentsMonthlySummary = {
  current: { count: number; amount: number };
  previous: { count: number; amount: number };
};

export type SnapshotPlatformCoverage = {
  /** null for days before coverage records: only the number of snapshots is known. */
  sources: number | null;
  collected: number;
  postsPending: number;
  stoppedReason: string | null;
};

export type SnapshotSourceOrigin = 'dashboard' | 'competitors' | 'collections' | 'viewed' | 'compare' | 'posts' | 'adcheck' | 'placement' | 'seed' | 'telegram-peer';

export type SnapshotBase = {
  platforms: Array<{
    platform: 'vk' | 'youtube' | 'telegram';
    /** Sources in today's snapshot list. */
    sources: number;
    /** Sources with at least one snapshot ever. */
    withHistory: number;
    byOrigin: Partial<Record<SnapshotSourceOrigin, number>>;
  }>;
};

export type SnapshotDayCoverage = {
  date: string;
  lastPassAt: string | null;
  vk: SnapshotPlatformCoverage | null;
  youtube: SnapshotPlatformCoverage | null;
  telegram: SnapshotPlatformCoverage | null;
};

export type AdminActivitySummary = {
  users: number;
  newUsers: number;
  returningUsers: number;
  visits: number;
  pageViews: number;
  bounceRate: number | null;
  avgVisitSeconds: number | null;
  pagesPerVisit: number | null;
  actions: number;
  groupsAdded: number;
  usersAddedGroups: number;
  payments: number;
  revenue: number;
};

export type AdminActivityDay = {
  date: string;
  users: number;
  newUsers: number;
  visits: number;
  bounces: number;
  groupsAdded: number;
  payments: number;
  revenue: number;
};

export type AdminActivityFeedItem = {
  id: string;
  at: string;
  userId: string;
  userName: string;
  type: string;
  platform?: string;
  label?: string;
  amount?: number;
};

export type AdminActivityStats = {
  contentPlan: ContentPlanStats;
  days: number;
  trackingSince: string | null;
  vkManagement: { total: number; managers: number; nonManagers: number; unknown: number; managerShare: number | null };
  periods: Record<'today' | 'yesterday' | 'week' | 'previousWeek' | 'month', AdminActivitySummary>;
  daily: AdminActivityDay[];
  engagement: {
    avgDau7: number;
    mau: number;
    stickiness: number | null;
    avgActiveDays30: number | null;
    visitsPerUser30: number | null;
    returnRate: number | null;
    returnCohort: number;
  };
  funnel: { registered: number; addedGroup: number; usedAnalytics: number; returned: number; paid: number; tracked: number };
  periodPayments: {
    payments: number;
    revenue: number;
    fromCohort: { payments: number; revenue: number };
    firstTime: { payments: number; revenue: number };
    renewals: { payments: number; revenue: number };
  };
  acquisition: Array<{ source: string; campaign: string; registrations: number; addedGroup: number; paid: number }>;
  adReturns: Array<{ label: string; users: number; paid: number; revenue: number }>;
  groups: {
    byPlatform: Array<{ key: string; count: number }>;
    bySource: Array<{ key: string; count: number }>;
    top: Array<{ name: string; platform: string; users: number }>;
  };
  pages: Array<{ path: string; visits: number; users: number; entries: number }>;
  actions: Array<{ type: string; count: number; users: number }>;
  devices: Array<{ key: string; visits: number }>;
  hours: number[];
  feed: AdminActivityFeedItem[];
};

export type AdminContentPlanLaunchStats = {
  days: number;
  mode: FeatureMode;
  imageMode: FeatureMode;
  rangeStart: string;
  trackingSince: string | null;
  historySince: string | null;
  eventDays: number;
  preconditions: {
    publishCapableUsers: number;
    usersWithChannels: number;
    connectedChannels: number;
    channelsNeedingAttention: number;
  };
  activation: {
    viewers: number;
    views: number;
    entries: number;
    visits: number;
    editorStarts: number;
    savedUsers: number;
    savedEvents: number;
    saveBlocked: Array<{ label: string; count: number; users: number }>;
    connectionOpens: number;
    connectionSteps: Array<{ label: string; count: number; users: number }>;
    connectionAttempts: number;
    connectionSuccesses: number;
    publishes: number;
    publishResults: Array<{ label: string; count: number; users: number }>;
    aiEvents: number;
  };
  posts: {
    created: number;
    published: number;
    failed: number;
    drafts: number;
    scheduled: number;
    authorsCreated: number;
    authorsPublished: number;
    byPlatform: Array<{ platform: string; published: number; failed: number; drafts: number }>;
    draftsAged: { over7: number; over14: number; over30: number };
    lastPublishedAt: string | null;
    lastSavedAt: string | null;
  };
  channels: {
    connected: number;
    needsAttention: number;
    newInPeriod: number;
    byPlatform: Array<{ platform: string; connected: number; needsAttention: number }>;
  };
  attention: Array<{ kind: string; count: number }>;
};

export type AdminUserAccessResult = {
  user: {
    id: string;
    vkId: string;
    name: string;
    activeTo: string;
  };
};

export type RecentAdminUser = {
  id: string;
  bitrixId?: number;
  vkId?: string;
  name: string;
  hasActiveAccess: boolean;
  registeredAt: string;
  lastLoginAt: string;
  lastActivityAt: string;
  vkManagement?: {
    managesCommunity: boolean | null;
    checkedAt: string | null;
  };
  activeTo: string;
};

export type AdminActiveUsers = {
  total: number;
  paid: number;
  withoutPayment: number;
  users: Array<RecentAdminUser & { hasPaidPayment: boolean }>;
};

export type AdminUserActivityVisit = {
  id: string;
  startedAt: string;
  lastSeenAt: string;
  seconds: number;
  pageViews: number;
  actions: number;
  entryPath?: string;
  paths: string[];
  device?: string;
};

export type AdminUserActivity = {
  user: {
    id: string;
    name: string;
    vkId?: string;
    bitrixId?: number;
    registeredAt: string;
    lastLoginAt: string | null;
    lastActivityAt: string | null;
    activeTo: string;
    hasPaidPayment: boolean;
  };
  days: number;
  trackingSince: string | null;
  summary: {
    period: { visits: number; pageViews: number; actions: number; activeDays: number };
    allTime: {
      visits: number;
      pageViews: number;
      actions: number;
      activeDays: number;
      firstVisitAt: string | null;
      lastVisitAt: string | null;
      lastActionAt: string | null;
    };
    payments: { count: number; revenue: number };
  };
  visits: AdminUserActivityVisit[];
  events: Array<{ id: string; at: string; type: string; platform?: string; label?: string }>;
  payments: Array<{
    id: string;
    amount: number;
    period: string;
    status: string;
    createdAt: string;
    paidAt: string | null;
  }>;
};

export type PostViewCurves = {
  days: number;
  /** Сколько постов попало в ночные срезы за период. */
  snapshotPosts: number;
  milestones: Array<{ hours: number; median: number | null; posts: number }>;
  curve: Array<{ hours: number; median: number | null; posts: number }>;
  posts: Array<{
    postId: string;
    publishedAt: string;
    latestViews: number | null;
    latestHours: number;
    milestones: Record<string, number | null>;
  }>;
};

export type AdminPreviewStats = {
  days: number;
  viewers: number;
  views: number;
  unlockUsers: number;
  unlockTargets: Array<{ label: string; users: number }>;
  paidUsers: number;
  revenue: number;
  passUsers: number;
  passPaidUsers: number;
  passRevenue: number;
  lockViewers: Array<{ platform: 'youtube' | 'telegram'; users: number }>;
};

/** PDF-отчёты за период: GET /api/analytics/admin/pdf-stats. Админы исключены. */
export type AdminPdfStats = {
  days: number;
  openUsers: number;
  opens: number;
  printUsers: number;
  prints: number;
  platforms: Array<{
    platform: string;
    openUsers: number;
    opens: number;
    printUsers: number;
    prints: number;
  }>;
};

export type AdminPushStats = {
  days: number;
  subscribedUsers: number;
  subscribedBrowsers: number;
  prompt: { shown: number; accepted: number; subscribed: number; dismissed: number; denied: number };
  reminders: Array<{ kind: string; sent: number; clicked: number; renewed: number; revenue: number }>;
};

export type AdminVkReportStats = {
  days: number;
  mode: FeatureMode;
  configured: boolean;
  connectedUsers: number;
  weeklyEnabledUsers: number;
  connectPlaces: Array<{ place: string; users: number; connected: number }>;
  reports: { sent: number; full: number; locked: number; failed: number; clicked: number; paid: number; revenue: number };
};

/** Подбор площадок за период: GET /api/account/admin/placements/stats. Админы исключены, кроме счётчиков AI. */
export type AdminPlacementStats = {
  days: number;
  mode: FeatureMode;
  users: number;
  searches: number;
  repeatUsers: number;
  cityShare: number | null;
  groupShare: number | null;
  sizeMatchOpenShare: number | null;
  thinResults: number;
  rulesSearches: number;
  topCities: Array<{ city: string; users: number; searches: number }>;
  openUsers: number;
  selectUsers: number;
  selectedCommunities: number;
  priceUsers: number;
  filterUsers: number;
  sizeFilters: Array<{ size: string; users: number }>;
  limitUsers: number;
  paywallClicks: { rows: number; limit: number };
  paidAfterFirstSearch: { users: number; revenue: number };
  paidAfterLimit: { users: number; revenue: number };
  shortlist: { users: number; items: number; withPrice: number; statuses: Record<string, number> };
  ai: { searches: number; fallbacks: number; calls: number; failed: number; tokens: number; avgSeconds: number | null };
};

/** Как пост распознан как реклама: отметка VK, токен erid или строка маркировки. */
export type AdMarker = 'platform' | 'erid' | 'label';

export type AdCheckUsage = { used: number; limit: number; paid: boolean };

/** Проверка канала перед рекламой: GET /api/ad-check. */
export type AdCheckResult = {
  platform: 'vk' | 'telegram';
  source: { id: string; name: string; url: string; photo: string | null; subscribers: number | null };
  loadedAt: string;
  windowDays: number;
  /** Загружены все публикации окна; VK отдаёт не больше 100 последних. */
  complete: boolean;
  coverageDays: number;
  postsPerDay: number;
  estimate: {
    source: 'snapshots' | 'current';
    hours: number | null;
    views: number;
    lower: number;
    upper: number;
    posts: number;
  } | null;
  viewsToSubscribers: number | null;
  engagement: number | null;
  ads: {
    posts: number;
    perWeek: number;
    share: number | null;
    medianViews: number | null;
    organicMedianViews: number | null;
    markers: Record<AdMarker, number>;
  };
  milestones: Array<{ hours: number; median: number | null; posts: number }> | null;
  trackingSince: string | null;
  vkManagement: { total: number; managers: number; nonManagers: number; unknown: number; managerShare: number | null };
  history: Array<{ date: string; subscribers: number | null; change: number | null }>;
  posts: Array<{
    id: string;
    date: string;
    text: string;
    url: string;
    views: number | null;
    reactions: number | null;
    comments: number | null;
    forwards: number | null;
    ad: AdMarker | null;
  }>;
  usage: AdCheckUsage;
};

export type PlacementKind = 'topic' | 'city';
export type PlacementCity = { id: number; title: string; region: string; area: string };
/** paidLimit — подборов в сутки с тарифом: для текстов о том, что даёт тариф. */
export type PlacementUsage = { used: number; limit: number; paid: boolean; paidLimit: number; freeRows: number };

/**
 * Строка подбора площадок: GET /api/placements/search. kind — про интересы аудитории (topic) или общегородской паблик (city);
 * reason и advertisers — выводы AI по постам; просмотры — медиана текущих у постов старше 3 дней.
 */
export type PlacementRow = {
  id: number;
  name: string;
  url: string;
  photo: string | null;
  members: number;
  kind: PlacementKind;
  fit: number;
  reason: string;
  advertisers: string;
  /** Мало просмотров для своего размера или нет постов за 30 дней (silent). */
  dead: boolean;
  silent: boolean;
  /** Для местного бизнеса: общегородской паблик или группа, где город или регион есть в названии или описании. Без города всегда true. */
  local: boolean;
  /** Сопоставимо по размеру со своей группой (от половины до 20 её размеров). */
  sizeMatch: boolean;
  /** Продаёт рекламу: yes — видна реклама или продвижение сообществ; likely — об этом говорят только контакты или описание. */
  sellsAds: 'yes' | 'likely' | 'unknown';
  sellsAdsNote: string;
  /** Постов с продвижением других сообществ VK за 30 дней. */
  promoPosts: number;
  /** Строка с ценой из описания или закреплённого поста. */
  priceHint: string | null;
  locked: false;
  views: number | null;
  /** Просмотры по постам старше суток: у пабликов с десятками постов в день нет постов старше 3 дней среди последних 100. */
  viewsEarly: boolean;
  viewsLower: number | null;
  viewsUpper: number | null;
  viewsToSubscribers: number | null;
  postsPerDay: number;
  adsPerWeek: number;
  adsShare: number | null;
  engagement: number | null;
  complete: boolean;
  contacts: Array<{ label: string; url: string }>;
  messageUrl: string;
  /** Пара обычных постов и один рекламный — по ним модель решала и их видно в карточке площадки. */
  samples: PlacementSample[];
};

/** Пост, по которому оценивали площадку. */
export type PlacementSample = { text: string; date: string; comments: number | null; views: number | null; ad: boolean };

/** Строка сверх бесплатного лимита: без метрик и выводов модели. */
export type PlacementLockedRow = Pick<PlacementRow, 'id' | 'name' | 'url' | 'photo' | 'members' | 'kind' | 'sizeMatch'> & { locked: true };

/** Канал, который рекламируем: к нему привязана кампания и сравнение размеров. */
export type PlacementChannel = { id: string; name: string; photo: string | null; members: number; views: number | null };

/** Своя группа, от которой начат подбор. */
export type PlacementOwnGroup = { id: number; name: string; url: string; photo: string | null; members: number; views: number | null; closed: boolean };

export type PlacementSearchResult = {
  /** Описание задачи или пожелания к своей группе. */
  brief: string;
  ownGroup: PlacementOwnGroup | null;
  sizeRange: { min: number; max: number } | null;
  type: 'business' | 'community';
  audience: string;
  city: PlacementCity | null;
  cityMissing: boolean;
  aiUsed: boolean;
  queries: string[];
  candidates: number;
  cached: boolean;
  rows: Array<PlacementRow | PlacementLockedRow>;
  loadedAt: string;
  usage: PlacementUsage;
};

export type ShortlistStatus = 'new' | 'contacted' | 'answered' | 'agreed' | 'published' | 'declined';

/** Площадка в подборке: снимок строки подбора и записи пользователя о переговорах. */
/** Результат размещения по ночным срезам канала; reason — почему цифры ещё нет. */
export type PlacementOutcome = {
  ready: boolean;
  reason: 'pending' | 'no-data' | 'no-baseline' | null;
  gained: number | null;
  baseline: number | null;
  baselineKnown: boolean;
  days: number;
  from: string | null;
  to: string | null;
  costPerSubscriber: number | null;
  costPerThousand: number | null;
};

export type ShortlistItem = {
  groupId: number;
  /** Канал кампании; null — подбор по описанию без канала. */
  channelId: string | null;
  name: string;
  url: string;
  photo: string | null;
  members: number;
  views: number | null;
  viewsToSubscribers: number | null;
  viewsLower: number | null;
  viewsUpper: number | null;
  viewsEarly: boolean;
  sellsAds: 'yes' | 'likely' | 'unknown';
  contacts: Array<{ label: string; url: string }>;
  messageUrl: string;
  task: string;
  reason: string;
  advertisers: string;
  priceHint: string | null;
  promoPosts: number;
  adsPerWeek: number;
  complete: boolean;
  samples: PlacementSample[];
  status: ShortlistStatus;
  price: number | null;
  note: string;
  priceHistory: Array<{ price: number; at: string }>;
  publishedAt: string | null;
  /** Результат прошлого размещения, сохранённый при повторе. */
  lastPlacement: {
    publishedAt: string;
    price: number | null;
    gained: number | null;
    costPerSubscriber: number | null;
    measuredAt: string | null;
    views: number | null;
  } | null;
  /** Результат текущего размещения; считается при чтении подборки. */
  outcome: PlacementOutcome | null;
  addedAt: string;
  updatedAt: string;
};
