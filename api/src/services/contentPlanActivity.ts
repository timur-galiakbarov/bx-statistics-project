import type { Request } from 'express';
import type { ContentPlanEventType } from '../models/contentPlanActivity.js';
import { trackActivity } from './activityTracking.js';

/** Никогда не передаёт тело запроса или текст ошибки в аналитику. */
export async function trackContentPlanOperation<T>(
  req: Request, type: ContentPlanEventType, operation: () => Promise<T>,
  options: { platform?: 'vk' | 'telegram'; prefix?: 'bot' | 'channel'; refinement?: boolean } = {}
): Promise<T> {
  const label = (value: string) => options.prefix ? `${options.prefix}_${value}` : value;
  trackActivity(req, type, { platform: options.platform, label: label(options.refinement ? 'refine_start' : 'start') });
  try {
    const result = await operation();
    trackActivity(req, type, { platform: options.platform, label: label(options.refinement ? 'refine_success' : 'success') }, false);
    return result;
  } catch (error) {
    const limited = (error as { code?: string } | null)?.code === 'CONTENT_PLAN_AI_LIMIT';
    trackActivity(req, type, { platform: options.platform, label: label(limited ? 'limit' : 'error') }, false);
    throw error;
  }
}
