import { contentPlanEventTypes, type ContentPlanStats } from '../models/contentPlanActivity.js';
import { summarizeContentPlanActivity } from './contentPlanActivityStats.js';
import { Types } from 'mongoose';
import { ActivityEventModel, type ActivityEventType } from '../models/ActivityEvent.js';
import { PaymentModel } from '../models/Payment.js';
import { SavedGroupModel } from '../models/SavedGroup.js';
import { UserModel } from '../models/User.js';
import { VisitModel } from '../models/Visit.js';
import { acquisitionSource, type Acquisition } from '../repositories/accountRepository.js';

// Москва живёт в UTC+3 без перехода на летнее время, поэтому хватает фиксированного сдвига.
const MSK_OFFSET_MS = 3 * 3_600_000;
const DAY_MS = 86_400_000;
const BOUNCE_MAX_MS = 15_000;
const FEED_LIMIT = 180;
const USER_FEED_LIMIT = 300;
// В статистике и выгрузке для агента лента короче, чтобы не раздувать файл.
const STATS_FEED_LIMIT = 60;
// Карточка одного пользователя: списки ограничены, чтобы не тянуть всю историю.
const USER_ACTIVITY_VISIT_LIMIT = 300;
// Действий у активного пользователя заметно больше, чем визитов: 1000 хватает на несколько месяцев.
const USER_ACTIVITY_EVENT_LIMIT = 1000;
const USER_ACTIVITY_PAYMENT_LIMIT = 100;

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
  type: ActivityEventType | 'registration' | 'payment';
  platform?: string;
  label?: string;
  amount?: number;
};

export type AdminActivityStats = {
  contentPlan: ContentPlanStats;
  days: number;
  trackingSince: string | null;
  vkManagement: { total: number; managers: number; nonManagers: number; unknown: number; managerShare: number | null };
  periods: {
    today: AdminActivitySummary;
    yesterday: AdminActivitySummary;
    week: AdminActivitySummary;
    previousWeek: AdminActivitySummary;
    month: AdminActivitySummary;
  };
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
  /**
   * usedAnalytics и returned считаются только по `tracked` — зарегистрировавшимся после начала трекинга:
   * у более ранних открытия аналитики и визиты не записаны, и они занижали бы эти шаги.
   */
  funnel: { registered: number; addedGroup: number; usedAnalytics: number; returned: number; paid: number; tracked: number };
  /** Все оплаты периода, а не только когорта воронки: кто платит — новые, давние или продлевающие. */
  periodPayments: {
    payments: number;
    revenue: number;
    fromCohort: AdminPaymentGroup;
    firstTime: AdminPaymentGroup;
    renewals: AdminPaymentGroup;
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

export type AdminPaymentGroup = { payments: number; revenue: number };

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

/**
 * Всё, что нужно, чтобы понять, пользуется человек сервисом или нет:
 * визиты с просмотренными страницами, действия и оплаты.
 */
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
  /** Начало трекинга визитов: за более раннее время данных о поведении нет. */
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
  events: Array<{ id: string; at: string; type: ActivityEventType; platform?: string; label?: string }>;
  payments: Array<{
    id: string;
    amount: number;
    period: string;
    status: string;
    createdAt: string;
    paidAt: string | null;
  }>;
};

type VisitRow = {
  userId: Types.ObjectId;
  startedAt: Date;
  lastSeenAt: Date;
  pageViews?: number;
  actions?: number;
  entryPath?: string;
  paths?: string[];
  device?: string;
};

type EventRow = { _id: Types.ObjectId; userId: Types.ObjectId; type: ActivityEventType; platform?: string; label?: string; createdAt: Date };

export function mskDayStart(date: Date, shiftDays = 0) {
  return new Date(Math.floor((date.getTime() + MSK_OFFSET_MS) / DAY_MS) * DAY_MS - MSK_OFFSET_MS + shiftDays * DAY_MS);
}

export function mskDayKey(date: Date) {
  return new Date(date.getTime() + MSK_OFFSET_MS).toISOString().slice(0, 10);
}

/** Bounce in the Metrika sense: a single page, no actions and less than 15 seconds on the site. */
export function isBounce(visit: Pick<VisitRow, 'pageViews' | 'actions' | 'startedAt' | 'lastSeenAt'>) {
  return (visit.pageViews ?? 0) <= 1
    && (visit.actions ?? 0) === 0
    && visit.lastSeenAt.getTime() - visit.startedAt.getTime() < BOUNCE_MAX_MS;
}

function ratio(numerator: number, denominator: number) {
  return denominator > 0 ? numerator / denominator : null;
}

function countBy<T>(items: T[], getKey: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = getKey(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
}

/**
 * Лента: действия плюс регистрации и оплаты, которые есть в истории и до появления трекинга.
 * С userId — только этот пользователь и больше событий: в общей ленте одного человека почти не видно.
 */
export async function getAdminActivityFeed(
  userId?: string,
  adminIds?: Types.ObjectId[],
  limit = userId ? USER_FEED_LIMIT : FEED_LIMIT
): Promise<AdminActivityFeedItem[]> {
  // Регистраций и оплат меньше, чем действий: берём треть лимита.
  const extraLimit = Math.ceil(limit / 3);
  const ids = adminIds ?? await UserModel.distinct('_id', { isAdmin: true }) as Types.ObjectId[];
  const owner = userId ?? { $nin: ids };
  const [feedEvents, feedRegistrations, feedPayments] = await Promise.all([
    ActivityEventModel.find({ userId: owner, type: { $ne: 'day_plan_offer_shown' } }).sort({ createdAt: -1 }).limit(limit).lean<EventRow[]>(),
    UserModel.find(userId ? { _id: userId } : { isAdmin: { $ne: true } }).sort({ createdAt: -1 }).limit(extraLimit)
      .select({ createdAt: 1, acquisition: 1 })
      .lean<Array<{ _id: Types.ObjectId; createdAt: Date; acquisition?: Acquisition }>>(),
    PaymentModel.find({ status: 'paid', amount: { $gt: 0 }, paidAt: { $exists: true }, userId: owner })
      .sort({ paidAt: -1 }).limit(extraLimit)
      .select({ userId: 1, amount: 1, period: 1, paidAt: 1 })
      .lean<Array<{ _id: Types.ObjectId; userId: Types.ObjectId; amount: number; period?: string; paidAt: Date }>>()
  ]);

  const feedUserIds = [...new Set([...feedEvents, ...feedPayments].map((item) => item.userId.toString())
    .concat(feedRegistrations.map((user) => user._id.toString())))];
  const feedUsers = await UserModel.find({ _id: { $in: feedUserIds } })
    .select({ firstName: 1, lastName: 1 })
    .lean<Array<{ _id: Types.ObjectId; firstName?: string; lastName?: string }>>();
  const userNames = new Map(feedUsers.map((user) => [
    user._id.toString(),
    [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Без имени'
  ]));
  const nameOf = (id: string) => userNames.get(id) ?? 'Удалённый пользователь';
  return [
    ...feedEvents.map((event) => ({
      id: event._id.toString(),
      at: event.createdAt.toISOString(),
      userId: event.userId.toString(),
      userName: nameOf(event.userId.toString()),
      type: event.type,
      platform: event.platform,
      label: event.label
    })),
    ...feedRegistrations.map((user) => ({
      id: `registration:${user._id.toString()}`,
      at: user.createdAt.toISOString(),
      userId: user._id.toString(),
      userName: nameOf(user._id.toString()),
      type: 'registration' as const,
      label: acquisitionSource(user.acquisition)
    })),
    ...feedPayments.map((payment) => ({
      id: `payment:${payment._id.toString()}`,
      at: payment.paidAt.toISOString(),
      userId: payment.userId.toString(),
      userName: nameOf(payment.userId.toString()),
      type: 'payment' as const,
      label: payment.period,
      amount: payment.amount
    }))
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/**
 * Карточка пользователя для админки: визиты, действия и оплаты.
 * Возвращает null, если пользователя нет.
 */
export async function getAdminUserActivity(
  userId: string,
  requestedDays: unknown,
  now = new Date()
): Promise<AdminUserActivity | null> {
  const parsedDays = Number(requestedDays);
  const days = Number.isFinite(parsedDays) ? Math.min(90, Math.max(7, Math.round(parsedDays))) : 30;
  const periodStart = mskDayStart(now, -(days - 1));

  const user = await UserModel.findById(userId)
    .select({ legacy: 1, vkId: 1, firstName: 1, lastName: 1, createdAt: 1, lastLoginAt: 1, lastActivityAt: 1, activeTo: 1 })
    .lean<{
      _id: Types.ObjectId;
      legacy?: { bitrixId?: number };
      vkId?: string;
      firstName?: string;
      lastName?: string;
      createdAt: Date;
      lastLoginAt?: Date;
      lastActivityAt?: Date;
      activeTo: Date;
    }>();

  if (!user) return null;

  const userObjectId = new Types.ObjectId(userId);
  const noDayPlanOffer = { $ne: 'day_plan_offer_shown' } as const;

  const [visits, periodVisitStats, allTimeVisitStats, events, periodActions, allTimeActions, payments, paidTotals, firstVisit] = await Promise.all([
    VisitModel.find({ userId: userObjectId })
      .sort({ startedAt: -1 })
      .limit(USER_ACTIVITY_VISIT_LIMIT)
      .select({ visitId: 1, startedAt: 1, lastSeenAt: 1, pageViews: 1, actions: 1, entryPath: 1, paths: 1, device: 1 })
      .lean<Array<VisitRow & { visitId: string }>>(),
    VisitModel.aggregate<{ visits: number; pageViews: number; activeDays: number }>([
      { $match: { userId: userObjectId, startedAt: { $gte: periodStart } } },
      {
        $group: {
          _id: null,
          visits: { $sum: 1 },
          pageViews: { $sum: '$pageViews' },
          days: { $addToSet: { $dateToString: { format: '%Y-%m-%d', date: '$startedAt', timezone: 'Europe/Moscow' } } }
        }
      },
      { $project: { _id: 0, visits: 1, pageViews: 1, activeDays: { $size: '$days' } } }
    ]),
    VisitModel.aggregate<{
      visits: number;
      pageViews: number;
      activeDays: number;
      firstVisitAt: Date;
      lastVisitAt: Date;
    }>([
      { $match: { userId: userObjectId } },
      {
        $group: {
          _id: null,
          visits: { $sum: 1 },
          pageViews: { $sum: '$pageViews' },
          days: { $addToSet: { $dateToString: { format: '%Y-%m-%d', date: '$startedAt', timezone: 'Europe/Moscow' } } },
          firstVisitAt: { $min: '$startedAt' },
          lastVisitAt: { $max: '$startedAt' }
        }
      },
      { $project: { _id: 0, visits: 1, pageViews: 1, activeDays: { $size: '$days' }, firstVisitAt: 1, lastVisitAt: 1 } }
    ]),
    ActivityEventModel.find({ userId: userObjectId, type: noDayPlanOffer })
      .sort({ createdAt: -1 })
      .limit(USER_ACTIVITY_EVENT_LIMIT)
      .select({ userId: 1, type: 1, platform: 1, label: 1, createdAt: 1 })
      .lean<EventRow[]>(),
    ActivityEventModel.countDocuments({ userId: userObjectId, passive: { $ne: true }, type: noDayPlanOffer, createdAt: { $gte: periodStart } }),
    ActivityEventModel.aggregate<{ count: number; lastActionAt: Date | null }>([
      { $match: { userId: userObjectId, passive: { $ne: true }, type: noDayPlanOffer } },
      { $group: { _id: null, count: { $sum: 1 }, lastActionAt: { $max: '$createdAt' } } }
    ]),
    PaymentModel.find({ userId: userObjectId })
      .sort({ createdAt: -1 })
      .limit(USER_ACTIVITY_PAYMENT_LIMIT)
      .select({ amount: 1, period: 1, status: 1, createdAt: 1, paidAt: 1 })
      .lean<Array<{
        _id: Types.ObjectId;
        amount: number;
        period: string;
        status: string;
        createdAt: Date;
        paidAt?: Date;
      }>>(),
    PaymentModel.aggregate<{ count: number; revenue: number }>([
      { $match: { userId: userObjectId, status: 'paid', amount: { $gt: 0 } } },
      { $group: { _id: null, count: { $sum: 1 }, revenue: { $sum: '$amount' } } }
    ]),
    VisitModel.findOne().sort({ startedAt: 1 }).select({ startedAt: 1 }).lean<{ startedAt: Date } | null>()
  ]);

  const period = periodVisitStats[0];
  const allTimeVisits = allTimeVisitStats[0];
  const actions = allTimeActions[0];
  const paid = paidTotals[0] ?? { count: 0, revenue: 0 };

  return {
    user: {
      id: user._id.toString(),
      name: [user.firstName, user.lastName].filter(Boolean).join(' ') || 'Без имени',
      vkId: user.vkId,
      bitrixId: user.legacy?.bitrixId,
      registeredAt: user.createdAt.toISOString(),
      lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      lastActivityAt: user.lastActivityAt?.toISOString() ?? null,
      activeTo: user.activeTo.toISOString().slice(0, 10),
      hasPaidPayment: paid.count > 0
    },
    days,
    trackingSince: firstVisit?.startedAt.toISOString() ?? null,
    summary: {
      period: {
        visits: period?.visits ?? 0,
        pageViews: period?.pageViews ?? 0,
        actions: periodActions,
        activeDays: period?.activeDays ?? 0
      },
      allTime: {
        visits: allTimeVisits?.visits ?? 0,
        pageViews: allTimeVisits?.pageViews ?? 0,
        actions: actions?.count ?? 0,
        activeDays: allTimeVisits?.activeDays ?? 0,
        firstVisitAt: allTimeVisits?.firstVisitAt?.toISOString() ?? null,
        lastVisitAt: allTimeVisits?.lastVisitAt?.toISOString() ?? null,
        lastActionAt: actions?.lastActionAt?.toISOString() ?? null
      },
      payments: { count: paid.count, revenue: paid.revenue }
    },
    visits: visits.map((visit) => ({
      id: visit.visitId,
      startedAt: visit.startedAt.toISOString(),
      lastSeenAt: visit.lastSeenAt.toISOString(),
      seconds: Math.max(0, Math.round((visit.lastSeenAt.getTime() - visit.startedAt.getTime()) / 1000)),
      pageViews: visit.pageViews ?? 0,
      actions: visit.actions ?? 0,
      entryPath: visit.entryPath,
      paths: visit.paths ?? [],
      device: visit.device
    })),
    events: events.map((event) => ({
      id: event._id.toString(),
      at: event.createdAt.toISOString(),
      type: event.type,
      platform: event.platform,
      label: event.label
    })),
    payments: payments.map((payment) => ({
      id: payment._id.toString(),
      amount: payment.amount,
      period: payment.period,
      status: payment.status,
      createdAt: payment.createdAt.toISOString(),
      paidAt: payment.paidAt?.toISOString() ?? null
    }))
  };
}

export async function getAdminActivityStats(requestedDays: unknown, now = new Date()): Promise<AdminActivityStats> {
  const parsedDays = Number(requestedDays);
  const days = Number.isFinite(parsedDays) ? Math.min(90, Math.max(7, Math.round(parsedDays))) : 30;
  const todayStart = mskDayStart(now);
  const tomorrowStart = mskDayStart(now, 1);
  // Сводки за 30 дней и прошлую неделю нужны при любом выбранном периоде графика.
  const windowStart = mskDayStart(now, -(Math.max(days, 30) - 1));
  const rangeStart = mskDayStart(now, -(days - 1));

  // Администраторы постоянно заходят в кабинет и искажают статистику.
  const adminIds = await UserModel.distinct('_id', { isAdmin: true }) as Types.ObjectId[];
  const notAdmin = { $nin: adminIds };

  const [visits, events, activeUsers, registrations, groups, payments, firstVisit, feed, contentPlanEvents] = await Promise.all([
    VisitModel.find({ startedAt: { $gte: windowStart }, userId: notAdmin })
      .select({ userId: 1, startedAt: 1, lastSeenAt: 1, pageViews: 1, actions: 1, entryPath: 1, paths: 1, device: 1 })
      .lean<VisitRow[]>(),
    ActivityEventModel.find({ createdAt: { $gte: windowStart }, userId: notAdmin, passive: { $ne: true }, type: { $ne: 'day_plan_offer_shown' } })
      .select({ userId: 1, type: 1, platform: 1, createdAt: 1 })
      .lean<EventRow[]>(),
    UserModel.find({ isAdmin: { $ne: true }, lastActivityAt: { $gte: windowStart } })
      .select({ lastActivityAt: 1 })
      .lean<Array<{ _id: Types.ObjectId; lastActivityAt: Date }>>(),
    UserModel.find({ isAdmin: { $ne: true }, createdAt: { $gte: windowStart } })
      .select({ createdAt: 1, lastActivityAt: 1, acquisition: 1 })
      .lean<Array<{
        _id: Types.ObjectId;
        createdAt: Date;
        lastActivityAt?: Date;
        acquisition?: Acquisition;
      }>>(),
    SavedGroupModel.find({ createdAt: { $gte: windowStart }, userId: notAdmin })
      .select({ userId: 1, platform: 1, source: 1, name: 1, externalId: 1, vkGroupId: 1, createdAt: 1 })
      .lean<Array<{
        userId: Types.ObjectId;
        platform?: string;
        source: string;
        name: string;
        externalId?: string;
        vkGroupId: string;
        createdAt: Date;
      }>>(),
    PaymentModel.find({ status: 'paid', amount: { $gt: 0 }, paidAt: { $gte: windowStart }, userId: notAdmin })
      .select({ userId: 1, amount: 1, paidAt: 1 })
      .lean<Array<{ userId: Types.ObjectId; amount: number; paidAt: Date }>>(),
    VisitModel.findOne().sort({ startedAt: 1 }).select({ startedAt: 1 }).lean<{ startedAt: Date }>(),
    getAdminActivityFeed(undefined, adminIds, STATS_FEED_LIMIT),
    ActivityEventModel.find({ createdAt: { $gte: rangeStart, $lt: tomorrowStart }, userId: notAdmin, type: { $in: contentPlanEventTypes } })
      .select({ userId: 1, type: 1, platform: 1, label: 1, createdAt: 1 }).lean<EventRow[]>()
  ]);

  // Дни активности по пользователям: визиты, действия, регистрация и «последняя активность»
  // (последняя достоверна и для истории до появления трекинга визитов).
  const activeByDay = new Map<string, Set<string>>();
  const daysByUser = new Map<string, Set<string>>();
  const markActive = (userId: Types.ObjectId, date?: Date | null) => {
    if (!date || date < windowStart) return;
    const key = mskDayKey(date);
    const id = userId.toString();
    if (!activeByDay.has(key)) activeByDay.set(key, new Set());
    activeByDay.get(key)!.add(id);
    if (!daysByUser.has(id)) daysByUser.set(id, new Set());
    daysByUser.get(id)!.add(key);
  };
  visits.forEach((visit) => { markActive(visit.userId, visit.startedAt); markActive(visit.userId, visit.lastSeenAt); });
  events.forEach((event) => markActive(event.userId, event.createdAt));
  activeUsers.forEach((user) => markActive(user._id, user.lastActivityAt));
  registrations.forEach((user) => markActive(user._id, user.createdAt));

  const dayKeysBetween = (from: Date, to: Date) => {
    const keys: string[] = [];
    for (let time = from.getTime(); time < to.getTime(); time += DAY_MS) keys.push(mskDayKey(new Date(time)));
    return keys;
  };

  const summarize = (from: Date, to: Date): AdminActivitySummary => {
    const inRange = (date?: Date | null) => Boolean(date && date >= from && date < to);
    const users = new Set<string>();
    for (const key of dayKeysBetween(from, to)) activeByDay.get(key)?.forEach((id) => users.add(id));
    const periodVisits = visits.filter((visit) => inRange(visit.startedAt));
    const newUsers = registrations.filter((user) => inRange(user.createdAt)).length;
    const periodGroups = groups.filter((group) => inRange(group.createdAt));
    const periodPayments = payments.filter((payment) => inRange(payment.paidAt));
    const pageViews = periodVisits.reduce((total, visit) => total + (visit.pageViews ?? 0), 0);
    const visitMs = periodVisits.reduce((total, visit) => total + (visit.lastSeenAt.getTime() - visit.startedAt.getTime()), 0);

    return {
      users: users.size,
      newUsers,
      returningUsers: Math.max(0, users.size - newUsers),
      visits: periodVisits.length,
      pageViews,
      bounceRate: ratio(periodVisits.filter(isBounce).length, periodVisits.length),
      avgVisitSeconds: periodVisits.length ? Math.round(visitMs / periodVisits.length / 1000) : null,
      pagesPerVisit: ratio(pageViews, periodVisits.length),
      actions: events.filter((event) => inRange(event.createdAt)).length,
      groupsAdded: periodGroups.length,
      usersAddedGroups: new Set(periodGroups.map((group) => group.userId.toString())).size,
      payments: periodPayments.length,
      revenue: periodPayments.reduce((total, payment) => total + payment.amount, 0)
    };
  };

  const periods = {
    today: summarize(todayStart, tomorrowStart),
    yesterday: summarize(mskDayStart(now, -1), todayStart),
    week: summarize(mskDayStart(now, -6), tomorrowStart),
    previousWeek: summarize(mskDayStart(now, -13), mskDayStart(now, -6)),
    month: summarize(mskDayStart(now, -29), tomorrowStart)
  };

  const daily: AdminActivityDay[] = dayKeysBetween(rangeStart, tomorrowStart).map((date) => {
    const dayVisits = visits.filter((visit) => mskDayKey(visit.startedAt) === date);
    const dayPayments = payments.filter((payment) => mskDayKey(payment.paidAt) === date);
    return {
      date,
      users: activeByDay.get(date)?.size ?? 0,
      newUsers: registrations.filter((user) => mskDayKey(user.createdAt) === date).length,
      visits: dayVisits.length,
      bounces: dayVisits.filter(isBounce).length,
      groupsAdded: groups.filter((group) => mskDayKey(group.createdAt) === date).length,
      payments: dayPayments.length,
      revenue: dayPayments.reduce((total, payment) => total + payment.amount, 0)
    };
  });

  // Вовлечённость за 30 дней.
  const last7Keys = dayKeysBetween(mskDayStart(now, -6), tomorrowStart);
  const avgDau7 = last7Keys.reduce((total, key) => total + (activeByDay.get(key)?.size ?? 0), 0) / last7Keys.length;
  const monthKeys = new Set(dayKeysBetween(mskDayStart(now, -29), tomorrowStart));
  const monthUserDays = [...daysByUser.values()]
    .map((keys) => [...keys].filter((key) => monthKeys.has(key)).length)
    .filter((count) => count > 0);
  const monthStart = mskDayStart(now, -29);
  const monthVisits = visits.filter((visit) => visit.startedAt >= monthStart);
  const monthVisitors = new Set(monthVisits.map((visit) => visit.userId.toString())).size;

  // Когорта регистраций выбранного периода: что успели сделать после регистрации.
  const cohort = registrations.filter((user) => user.createdAt >= rangeStart);
  const cohortIds = cohort.map((user) => user._id);
  const [cohortWithGroups, cohortPaid] = await Promise.all([
    SavedGroupModel.distinct('userId', { userId: { $in: cohortIds } }),
    PaymentModel.distinct('userId', { status: 'paid', amount: { $gt: 0 }, userId: { $in: cohortIds } })
  ]);
  const withGroupsSet = new Set(cohortWithGroups.map((id) => id.toString()));

  // Оплаты периода: зарегистрировавшиеся за период (они же в воронке), первая оплата
  // зарегистрированных раньше (в основном пользователи старого сайта) и продления.
  const rangePayments = payments.filter((payment) => payment.paidAt >= rangeStart);
  const cohortIdSet = new Set(cohortIds.map((id) => id.toString()));
  const earlierPaidUserIds = new Set((await PaymentModel.distinct('userId', {
    status: 'paid',
    amount: { $gt: 0 },
    userId: { $in: [...new Set(rangePayments.map((payment) => payment.userId.toString()))] },
    paidAt: { $lt: rangeStart }
  })).map((id) => id.toString()));
  const paymentGroups = { fromCohort: { payments: 0, revenue: 0 }, firstTime: { payments: 0, revenue: 0 }, renewals: { payments: 0, revenue: 0 } };
  const seenPayers = new Set<string>();
  for (const payment of [...rangePayments].sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime())) {
    const id = payment.userId.toString();
    const group = cohortIdSet.has(id)
      ? paymentGroups.fromCohort
      : earlierPaidUserIds.has(id) || seenPayers.has(id) ? paymentGroups.renewals : paymentGroups.firstTime;
    group.payments += 1;
    group.revenue += payment.amount;
    seenPayers.add(id);
  }
  const paidSet = new Set(cohortPaid.map((id) => id.toString()));
  const analyticsUsers = new Set(events.filter((event) => event.type === 'analytics_view').map((event) => event.userId.toString()));
  const hasReturned = (user: (typeof cohort)[number]) => {
    const registrationKey = mskDayKey(user.createdAt);
    return [...(daysByUser.get(user._id.toString()) ?? [])].some((key) => key > registrationKey);
  };
  // Действия и визиты есть только с начала трекинга: шаги на них считаем по зарегистрировавшимся после него.
  const trackingStart = firstVisit?.startedAt;
  const trackedCohort = trackingStart ? cohort.filter((user) => user.createdAt >= trackingStart) : [];
  // Зарегистрированные сегодня ещё не могли вернуться на следующий день.
  const returnCohort = trackedCohort.filter((user) => user.createdAt < todayStart);

  const acquisitionRows = new Map<string, { source: string; campaign: string; registrations: number; addedGroup: number; paid: number }>();
  for (const user of cohort) {
    const source = acquisitionSource(user.acquisition) ?? 'без меток';
    const campaign = user.acquisition?.utmCampaign ?? '';
    const key = `${source}\u0000${campaign}`;
    const row = acquisitionRows.get(key) ?? { source, campaign, registrations: 0, addedGroup: 0, paid: 0 };
    row.registrations += 1;
    if (withGroupsSet.has(user._id.toString())) row.addedGroup += 1;
    if (paidSet.has(user._id.toString())) row.paid += 1;
    acquisitionRows.set(key, row);
  }

  // Детализация за выбранный период.
  const rangeVisits = visits.filter((visit) => visit.startedAt >= rangeStart);
  const rangeGroups = groups.filter((group) => group.createdAt >= rangeStart);
  const rangeEvents = events.filter((event) => event.createdAt >= rangeStart);

  // Возвраты по рекламе: первый возврат пользователя за период и оплаты в 30 дней после него.
  const firstReturns = new Map<string, { label: string; at: Date }>();
  for (const event of rangeEvents) {
    if (event.type !== 'ad_return') continue;
    const id = event.userId.toString();
    const current = firstReturns.get(id);
    if (!current || event.createdAt < current.at) firstReturns.set(id, { label: event.label ?? 'без меток', at: event.createdAt });
  }
  const adReturnRows = new Map<string, { label: string; users: number; paid: number; revenue: number }>();
  for (const [userId, touch] of firstReturns) {
    const row = adReturnRows.get(touch.label) ?? { label: touch.label, users: 0, paid: 0, revenue: 0 };
    const paidAfter = payments.filter((payment) => payment.userId.toString() === userId
      && payment.paidAt >= touch.at
      && payment.paidAt.getTime() - touch.at.getTime() <= 30 * DAY_MS);
    row.users += 1;
    if (paidAfter.length) row.paid += 1;
    row.revenue += paidAfter.reduce((total, payment) => total + payment.amount, 0);
    adReturnRows.set(touch.label, row);
  }

  const pages = new Map<string, { visits: number; users: Set<string>; entries: number }>();
  for (const visit of rangeVisits) {
    for (const path of new Set(visit.paths ?? [])) {
      const row = pages.get(path) ?? { visits: 0, users: new Set<string>(), entries: 0 };
      row.visits += 1;
      row.users.add(visit.userId.toString());
      pages.set(path, row);
    }
    if (visit.entryPath) {
      const row = pages.get(visit.entryPath) ?? { visits: 0, users: new Set<string>(), entries: 0 };
      row.entries += 1;
      pages.set(visit.entryPath, row);
    }
  }

  const actions = new Map<string, { count: number; users: Set<string> }>();
  for (const event of rangeEvents) {
    const row = actions.get(event.type) ?? { count: 0, users: new Set<string>() };
    row.count += 1;
    row.users.add(event.userId.toString());
    actions.set(event.type, row);
  }

  const topChannels = new Map<string, { name: string; platform: string; users: Set<string> }>();
  for (const group of rangeGroups) {
    const platform = group.platform ?? 'vk';
    const key = `${platform}:${group.externalId ?? group.vkGroupId}`;
    const row = topChannels.get(key) ?? { name: group.name, platform, users: new Set<string>() };
    row.users.add(group.userId.toString());
    topChannels.set(key, row);
  }

  const hours = Array.from({ length: 24 }, () => 0);
  rangeVisits.forEach((visit) => { hours[new Date(visit.startedAt.getTime() + MSK_OFFSET_MS).getUTCHours()] += 1; });

  const audienceIds = new Set<string>();
  for (const key of dayKeysBetween(rangeStart, tomorrowStart)) {
    activeByDay.get(key)?.forEach((id) => audienceIds.add(id));
  }
  const managementUsers = await UserModel.find({ _id: { $in: [...audienceIds] } })
    .select({ vkManagement: 1 })
    .lean<Array<{ vkManagement?: { status?: string; managesCommunity?: boolean } }>>();
  const vkManagement = summarizeVkManagement(managementUsers.map((user) => user.vkManagement));

  return {
    days,
    contentPlan: summarizeContentPlanActivity(contentPlanEvents),
    vkManagement,
    trackingSince: firstVisit?.startedAt.toISOString() ?? null,
    periods,
    daily,
    engagement: {
      avgDau7: Math.round(avgDau7 * 10) / 10,
      mau: periods.month.users,
      stickiness: ratio(avgDau7, periods.month.users),
      avgActiveDays30: monthUserDays.length
        ? monthUserDays.reduce((total, count) => total + count, 0) / monthUserDays.length
        : null,
      visitsPerUser30: ratio(monthVisits.length, monthVisitors),
      returnRate: ratio(returnCohort.filter(hasReturned).length, returnCohort.length),
      returnCohort: returnCohort.length
    },
    funnel: {
      registered: cohort.length,
      addedGroup: cohort.filter((user) => withGroupsSet.has(user._id.toString())).length,
      usedAnalytics: trackedCohort.filter((user) => analyticsUsers.has(user._id.toString())).length,
      returned: trackedCohort.filter(hasReturned).length,
      paid: cohort.filter((user) => paidSet.has(user._id.toString())).length,
      tracked: trackedCohort.length
    },
    periodPayments: {
      payments: rangePayments.length,
      revenue: rangePayments.reduce((total, payment) => total + payment.amount, 0),
      ...paymentGroups
    },
    acquisition: [...acquisitionRows.values()].sort((a, b) => b.registrations - a.registrations).slice(0, 15),
    adReturns: [...adReturnRows.values()].sort((a, b) => b.users - a.users).slice(0, 15),
    groups: {
      byPlatform: countBy(rangeGroups, (group) => group.platform ?? 'vk'),
      bySource: countBy(rangeGroups, (group) => group.source),
      top: [...topChannels.values()]
        .map((row) => ({ name: row.name, platform: row.platform, users: row.users.size }))
        .sort((a, b) => b.users - a.users)
        .slice(0, 10)
    },
    pages: [...pages.entries()]
      .map(([path, row]) => ({ path, visits: row.visits, users: row.users.size, entries: row.entries }))
      .sort((a, b) => b.visits - a.visits)
      .slice(0, 15),
    actions: [...actions.entries()]
      .map(([type, row]) => ({ type, count: row.count, users: row.users.size }))
      .sort((a, b) => b.count - a.count),
    devices: countBy(rangeVisits, (visit) => visit.device ?? 'desktop').map(({ key, count }) => ({ key, visits: count })),
    hours,
    feed
  };
}

export function summarizeVkManagement(users: Array<{ status?: string; managesCommunity?: boolean } | undefined>) {
  const managers = users.filter((user) => user?.status === 'checked' && user.managesCommunity === true).length;
  const nonManagers = users.filter((user) => user?.status === 'checked' && user.managesCommunity === false).length;
  return {
    total: users.length, managers, nonManagers,
    unknown: users.length - managers - nonManagers,
    managerShare: ratio(managers, managers + nonManagers)
  };
}
