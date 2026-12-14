import type { Types } from 'mongoose';
import { PaymentModel } from '../models/Payment.js';
import { UserModel } from '../models/User.js';
import { acquisitionSource, type Acquisition } from '../repositories/accountRepository.js';
import { dayPlan, plans } from '../routes/payments.js';
import { getAdminActivityStats, mskDayKey, mskDayStart } from './activityStatsService.js';
import { getContentPlanLaunchStats } from './contentPlanLaunchStats.js';
import { summarizeDayPlanExperiment } from './dayPlan.js';
import { getFeatureMode } from './featureFlags.js';
import { getAdminPlacementStats } from './placementStatsService.js';
import { getAdminPreviewStats } from './previewStatsService.js';
import { getAdminPushStats } from './pushStatsService.js';
import { getAdminVkReportStats } from './vkReportStatsService.js';

const DAY_MS = 86_400_000;
const MONTHS = 12;

export type AdminExportMonth = {
  month: string;
  registrations: number;
  registrationsBySource: Record<string, number>;
  payments: number;
  revenue: number;
  payers: number;
  firstTimePayers: number;
  firstTimeRevenue: number;
};

export type AdminExportPayment = {
  paidAt: string;
  amount: number;
  period: string;
  userKey: string;
  isFirstPayment: boolean;
  registeredAt: string | null;
  daysFromRegistration: number | null;
  source: string;
  campaign: string;
};

type PaymentRow = { userId: Types.ObjectId; amount: number; period: string; paidAt?: Date; createdAt: Date };
type UserRow = { _id: Types.ObjectId; createdAt: Date; acquisition?: Acquisition };

/** Месяц по Москве в формате YYYY-MM. */
function mskMonthKey(date: Date) {
  return mskDayKey(date).slice(0, 7);
}

/** Начало месяца по Москве, на shiftMonths назад от текущего. */
function mskMonthStart(now: Date, shiftMonths: number) {
  const [year, month] = mskMonthKey(now).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - shiftMonths, 1) - 3 * 3_600_000);
}

/**
 * Сводка для разговора с агентом о состоянии Socstat: деньги и регистрации по месяцам,
 * посещаемость и воронка за период, платежи с источником и лагом от регистрации.
 * Администраторы исключены, имён и VK ID в выгрузке нет — пользователи различаются по userKey.
 */
export async function getAdminExport(requestedDays: unknown, now = new Date()) {
  const [activity, contentPlanV2, preview, push, vkReports, placements, dayPlanMode] = await Promise.all([
    getAdminActivityStats(requestedDays, now),
    getContentPlanLaunchStats(requestedDays, now),
    getAdminPreviewStats(requestedDays, now),
    getAdminPushStats(requestedDays, now),
    getAdminVkReportStats(requestedDays, now),
    getAdminPlacementStats(requestedDays, now),
    getFeatureMode('dayPlan')
  ]);
  const days = activity.days;
  const rangeStart = mskDayStart(now, -(days - 1));
  const monthsStart = mskMonthStart(now, MONTHS - 1);

  const adminIds = await UserModel.distinct('_id', { isAdmin: true }) as Types.ObjectId[];
  const notAdmin = { $nin: adminIds };

  const [usersTotal, usersWithAccess, allPayments, registrations, experimentUsers] = await Promise.all([
    UserModel.countDocuments({ isAdmin: { $ne: true } }),
    UserModel.countDocuments({ isAdmin: { $ne: true }, activeTo: { $gt: now } }),
    PaymentModel.find({ status: 'paid', amount: { $gt: 0 }, userId: notAdmin })
      .select({ userId: 1, amount: 1, period: 1, paidAt: 1, createdAt: 1 })
      .lean<PaymentRow[]>(),
    UserModel.find({ isAdmin: { $ne: true }, createdAt: { $gte: monthsStart } })
      .select({ createdAt: 1, acquisition: 1 })
      .lean<UserRow[]>(),
    UserModel.find({ isAdmin: { $ne: true }, 'dayPlanExperiment.shownAt': { $lte: now } })
      .select({ dayPlanExperiment: 1 }).lean()
  ]);

  const paidAtOf = (payment: PaymentRow) => payment.paidAt ?? payment.createdAt;
  const payments = [...allPayments].sort((a, b) => paidAtOf(a).getTime() - paidAtOf(b).getTime());
  const dayPlanExperiment = summarizeDayPlanExperiment(
    experimentUsers.flatMap(({ _id, dayPlanExperiment: exposure }) => exposure?.group && exposure.shownAt
      ? [{ id: _id.toString(), group: exposure.group, shownAt: exposure.shownAt }]
      : []),
    payments.map((payment) => ({
      userId: payment.userId.toString(), paidAt: paidAtOf(payment), amount: payment.amount, period: payment.period
    })),
    now
  );
  const firstPaymentAt = new Map<string, number>();
  for (const payment of payments) {
    const id = payment.userId.toString();
    if (!firstPaymentAt.has(id)) firstPaymentAt.set(id, paidAtOf(payment).getTime());
  }
  const isFirst = (payment: PaymentRow) => firstPaymentAt.get(payment.userId.toString()) === paidAtOf(payment).getTime();

  const months = new Map<string, AdminExportMonth & { payerSet: Set<string> }>();
  for (let shift = MONTHS - 1; shift >= 0; shift -= 1) {
    const month = mskMonthKey(mskMonthStart(now, shift));
    months.set(month, {
      month,
      registrations: 0,
      registrationsBySource: {},
      payments: 0,
      revenue: 0,
      payers: 0,
      firstTimePayers: 0,
      firstTimeRevenue: 0,
      payerSet: new Set()
    });
  }
  for (const user of registrations) {
    const row = months.get(mskMonthKey(user.createdAt));
    if (!row) continue;
    const source = acquisitionSource(user.acquisition) ?? 'без меток';
    row.registrations += 1;
    row.registrationsBySource[source] = (row.registrationsBySource[source] ?? 0) + 1;
  }
  for (const payment of payments) {
    const row = months.get(mskMonthKey(paidAtOf(payment)));
    if (!row) continue;
    row.payments += 1;
    row.revenue += payment.amount;
    row.payerSet.add(payment.userId.toString());
    if (isFirst(payment)) {
      row.firstTimePayers += 1;
      row.firstTimeRevenue += payment.amount;
    }
  }

  // Платежи периода с источником первого касания и временем от регистрации до оплаты.
  const periodPayments = payments.filter((payment) => paidAtOf(payment) >= rangeStart).reverse();
  const payers = await UserModel.find({ _id: { $in: [...new Set(periodPayments.map((payment) => payment.userId.toString()))] } })
    .select({ createdAt: 1, acquisition: 1 })
    .lean<UserRow[]>();
  const payerById = new Map(payers.map((user) => [user._id.toString(), user]));
  // Короткий стабильный ключ вместо ID: позволяет видеть повторные оплаты одного человека.
  const userKeys = new Map<string, string>();
  const userKey = (id: string) => {
    if (!userKeys.has(id)) userKeys.set(id, `u${userKeys.size + 1}`);
    return userKeys.get(id)!;
  };
  const recentPayments: AdminExportPayment[] = periodPayments.map((payment) => {
    const id = payment.userId.toString();
    const user = payerById.get(id);
    const paidAt = paidAtOf(payment);
    return {
      paidAt: paidAt.toISOString(),
      amount: payment.amount,
      period: payment.period,
      userKey: userKey(id),
      isFirstPayment: isFirst(payment),
      registeredAt: user?.createdAt.toISOString() ?? null,
      daysFromRegistration: user ? Math.floor((paidAt.getTime() - user.createdAt.getTime()) / DAY_MS) : null,
      source: acquisitionSource(user?.acquisition) ?? 'без меток',
      campaign: user?.acquisition?.utmCampaign ?? ''
    };
  });

  // В ленте действий имена и внутренние ID не нужны агенту.
  const feed = activity.feed.map(({ id: _id, userId, userName: _userName, ...item }) => ({ ...item, userKey: userKey(userId) }));

  return {
    about: {
      product: 'Socstat — сервис статистики сообществ VK, каналов YouTube и Telegram по подписке',
      generatedAt: now.toISOString(),
      periodDays: days,
      timezone: 'Europe/Moscow (UTC+3); дни и месяцы считаются по Москве',
      notes: [
        'Администраторы исключены из всех цифр.',
        'Деньги — в рублях, только успешные платежи с суммой больше нуля.',
        `activity.trackingSince — с этой даты собираются визиты, отказы и действия; регистрации, каналы и оплаты есть за всю историю.`,
        'activity.periods: today/yesterday/week/previousWeek/month — сводки по активным пользователям (users), визитам и деньгам.',
        'activity.funnel — когорта зарегистрировавшихся за periodDays: сколько добавили канал, открыли аналитику, вернулись на другой день и оплатили. Оплаты давних пользователей сюда не входят. usedAnalytics и returned считаются только по funnel.tracked — зарегистрировавшимся после activity.trackingSince (у более ранних действия не записаны), поэтому их долю считай от tracked, а не от registered.',
        'activity.periodPayments — все оплаты за periodDays: fromCohort — от зарегистрировавшихся за период (они же funnel.paid), firstTime — первая оплата зарегистрированных раньше, renewals — оплаты тех, кто уже платил.',
        'activity.acquisition — та же когорта по источнику первого касания (utm_source, vk_ads по rb_clickid, yandex_direct по yclid или referrer).',
        'Источники регистраций записываются с вечера 2026-10-05; у более ранних регистраций источник — «без меток».',
        'activity.adReturns — уже зарегистрированные, вернувшиеся по рекламной ссылке; оплаты в 30 дней после возврата.',
        'activity.engagement.stickiness — средний DAU за 7 дней / MAU; returnRate — доля когорты, вернувшейся на другой день (только зарегистрировавшиеся после trackingSince, их число — returnCohort).',
        'contentPlanV2 — пульт запуска контент-плана: режим фичи, предусловия публикации, активация, причины блокировки сохранения, результат из постов и окно покрытия. Администраторы исключены.',
        'preview — краткий отчёт VK для пользователей без доступа: просмотры, клики по закрытым блокам, оплаты после первого просмотра; passUsers — включили бесплатный полный отчёт (VK или YouTube, один источник на 24 часа раз в 30 дней), passPaidUsers/passRevenue — оплаты после включения; lockViewers — видели заглушку «доступ закончился» на YouTube и в Telegram.',
        'push — подписки на уведомления, воронка мягкого запроса и напоминания об окончании доступа (продление — оплата в 7 дней после пуша).',
        'vkReports — еженедельный отчёт сообщениями сообщества VK: mode — переключатель фичи (off / admins / all), connectedUsers — разрешили сообщения, connectPlaces — где нажимали «Подключить» за periodDays и сколько из нажавших подключены, reports — отправленные за periodDays (full — с доступом, locked — доступ закончился), clicked — переход по ссылке из отчёта, paid — оплата в 7 дней после отчёта.',
        'placements — подбор площадок VK за periodDays: mode — переключатель фичи; users/searches — кто и сколько раз подбирал, repeatUsers — подбирали в 2+ разных дня, cityShare — доля подборов с городом (местный бизнес), остальные — по всей России; groupShare — доля подборов от своей группы (ссылка или выбор из списка); sizeMatchOpenShare — какую долю открытий площадок дают сопоставимые по размеру со своей группой; thinResults — подборы с выдачей меньше 5 строк, rulesSearches — подборы, где DeepSeek не помог и сработали запасные правила; topCities («без города» — подборы по всей России); openUsers/selectUsers/priceUsers/filterUsers — открыли сообщество или контакт, отметили «в подборку», ввели цену, включили фильтр (sizeFilters: small до 50 тыс., medium 50–500 тыс., large больше 500 тыс., sells — только продающие рекламу); limitUsers — упёрлись в дневной лимит, paywallClicks — нажали на тариф под закрытыми строками (rows) и в сообщении о лимите (limit); paidAfterFirstSearch/paidAfterLimit — оплаты после первого подбора и после первого упора в лимит. shortlist — подборки на момент выгрузки, не за период: у скольких пользователей есть подборка, сколько в них площадок, сколько с ценой, statuses — площадки по статусам (new — добавлена, contacted — написал, answered — ответили, agreed — договорились, published — реклама вышла, declined — отказ). ai — счётчики DeepSeek из Redis по новым (не из кэша) подборам, включая админов: fallbacks — подборы, где часть работы сделали правила, calls/failed — запросы к DeepSeek и неудачные, tokens, avgSeconds — среднее время запроса.',
        'monthly — последние 12 месяцев: регистрации по источникам, платежи, выручка, плательщики и впервые заплатившие.',
        'recentPayments — платежи за periodDays, новые сверху; userKey одинаков у одного пользователя внутри выгрузки.',
        'pricing.newCustomers — единые действующие цены для всех пользователей.',
        'dayPlanExperiment — сравнение двух групп по первым 30 суткам после первого показа тарифов. Выручка и покупки включают только пользователей, для которых этот срок прошёл.'
      ]
    },
    pricing: {
      newCustomers: plans.map(({ id, priceRub, monthlyPriceRub }) => ({ id, priceRub, monthlyPriceRub })),
      dayPlan: { priceRub: dayPlan.priceRub, hours: 24, mode: dayPlanMode }
    },
    totals: {
      users: usersTotal,
      usersWithActiveAccess: usersWithAccess,
      payersAllTime: firstPaymentAt.size,
      paymentsAllTime: payments.length,
      revenueAllTime: payments.reduce((sum, payment) => sum + payment.amount, 0)
    },
    monthly: [...months.values()].map(({ payerSet, ...row }) => ({ ...row, payers: payerSet.size })),
    activity: { ...activity, feed },
    contentPlanV2,
    preview,
    push,
    vkReports,
    placements,
    dayPlanExperiment,
    recentPayments
  };
}
