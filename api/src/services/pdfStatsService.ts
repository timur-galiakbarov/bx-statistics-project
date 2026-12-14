import type { Types } from 'mongoose';
import { ActivityEventModel } from '../models/ActivityEvent.js';
import type { ActivityEventType } from '../models/ActivityEvent.js';
import { UserModel } from '../models/User.js';
import { mskDayStart } from './activityStatsService.js';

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

type PdfEvent = { userId: { toString(): string }; type: string; platform?: string | null };

const PDF_EVENT_TYPES: ActivityEventType[] = ['pdf_report_open', 'pdf_report_print'];
const PLATFORM_ORDER = ['vk', 'youtube', 'telegram'];

/** Сводит открытия предпросмотра и клики по «Скачать PDF». Админов вызывающий код уже отфильтровал. */
export function summarizePdfReportActivity(events: PdfEvent[]): Omit<AdminPdfStats, 'days'> {
  const openUsers = new Set<string>();
  const printUsers = new Set<string>();
  let opens = 0;
  let prints = 0;
  const platforms = new Map<string, { openUsers: Set<string>; printUsers: Set<string>; opens: number; prints: number }>();

  for (const event of events) {
    if (event.type !== 'pdf_report_open' && event.type !== 'pdf_report_print') continue;
    const userId = event.userId.toString();
    const platform = event.platform ?? 'unknown';
    const row = platforms.get(platform) ?? { openUsers: new Set<string>(), printUsers: new Set<string>(), opens: 0, prints: 0 };
    if (event.type === 'pdf_report_open') {
      opens += 1;
      openUsers.add(userId);
      row.opens += 1;
      row.openUsers.add(userId);
    } else {
      prints += 1;
      printUsers.add(userId);
      row.prints += 1;
      row.printUsers.add(userId);
    }
    platforms.set(platform, row);
  }

  const platformOrder = (platform: string) => {
    const index = PLATFORM_ORDER.indexOf(platform);
    return index === -1 ? PLATFORM_ORDER.length : index;
  };

  return {
    openUsers: openUsers.size,
    opens,
    printUsers: printUsers.size,
    prints,
    platforms: [...platforms.entries()]
      .map(([platform, row]) => ({
        platform,
        openUsers: row.openUsers.size,
        opens: row.opens,
        printUsers: row.printUsers.size,
        prints: row.prints
      }))
      .sort((left, right) => platformOrder(left.platform) - platformOrder(right.platform) || left.platform.localeCompare(right.platform))
  };
}

/** PDF-отчёты за период: кто открывал предпросмотр и кто нажимал печать. Администраторы исключены. */
export async function getAdminPdfStats(requestedDays: unknown, now = new Date()): Promise<AdminPdfStats> {
  const parsedDays = Number(requestedDays);
  const days = Number.isFinite(parsedDays) ? Math.min(90, Math.max(7, Math.round(parsedDays))) : 30;
  const rangeStart = mskDayStart(now, -(days - 1));

  const adminIds = await UserModel.distinct('_id', { isAdmin: true }) as Types.ObjectId[];
  const events = await ActivityEventModel.find({
    type: { $in: PDF_EVENT_TYPES },
    createdAt: { $gte: rangeStart },
    userId: { $nin: adminIds }
  }).select({ userId: 1, type: 1, platform: 1 }).lean();

  return { days, ...summarizePdfReportActivity(events) };
}
