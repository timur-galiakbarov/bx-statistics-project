import { contentPlanEventTypes, type ContentPlanStats, type ContentPlanEventType } from '../models/contentPlanActivity.js';

type Event = { userId: { toString(): string }; type: string; label?: string; platform?: string; createdAt: Date };

/** На входе — события выбранного периода без администраторов. Не восстанавливаем прошлое из текущих постов. */
export function summarizeContentPlanActivity(events: Event[]): ContentPlanStats {
  const rows = new Map<string, { type: ContentPlanEventType; label: string; platform: string; count: number; users: Set<string> }>();
  const steps = new Map<string, { viewed?: number; started?: number; saved?: number; scheduled?: number; published?: number }>();
  for (const event of [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    if (!(contentPlanEventTypes as readonly string[]).includes(event.type)) continue;
    const id = event.userId.toString();
    const label = event.label ?? '';
    const platform = event.platform ?? '';
    const key = `${event.type}|${label}|${platform}`;
    const row = rows.get(key) ?? { type: event.type as ContentPlanEventType, label, platform, count: 0, users: new Set<string>() };
    row.count++;
    row.users.add(id);
    rows.set(key, row);
    const step = steps.get(id) ?? {};
    const at = event.createdAt.getTime();
    if (event.type === 'content_plan_view') step.viewed ??= at;
    if (step.viewed !== undefined && event.type === 'content_plan_editor' && ['new', 'edit', 'resume'].includes(label)) step.started ??= at;
    if (step.started !== undefined && event.type === 'content_plan_post_save') {
      if (['draft', 'scheduled', 'local_draft'].includes(label)) step.saved ??= at;
      if (label === 'scheduled') step.scheduled ??= at;
    }
    if (step.saved !== undefined && event.type === 'content_plan_publish_result' && ['manual_success', 'auto_success'].includes(label)) step.published ??= at;
    steps.set(id, step);
  }
  const funnel = { viewed: 0, started: 0, saved: 0, scheduled: 0, published: 0 };
  for (const step of steps.values()) {
    for (const key of Object.keys(funnel) as Array<keyof typeof funnel>) {
      if (step[key] !== undefined) funnel[key]++;
    }
  }
  return {
    funnel,
    rows: [...rows.values()].map(row => ({ ...row, users: row.users.size }))
      .sort((a, b) => a.type.localeCompare(b.type) || a.label.localeCompare(b.label) || a.platform.localeCompare(b.platform))
  };
}
