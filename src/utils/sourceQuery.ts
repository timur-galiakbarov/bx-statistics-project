export type SourcePlatform = 'vk' | 'youtube' | 'telegram';

const vkLink = /^(?:https?:\/\/)?(?:(?:m|www)\.)?vk\.(?:com|ru)\//i;

// Сохраняем домен для точного поиска, но не отправляем параметры и фрагмент ссылки в журнал API.
export function vkSearchQuery(value: string) {
  const text = value.trim();
  return vkLink.test(text) ? text.split(/[?#]/, 1)[0] : text;
}

export function normalizeVkQuery(value: string) {
  const text = vkSearchQuery(value);
  const ref = vkLink.test(text) ? text.replace(vkLink, '').replace(/\/+$/, '') : text;
  return ref.replace(/^@/, '').replace(/^(?:club|public|event|-)([1-9]\d*)$/i, '$1');
}

export function matchesVkGroup(group: { id: string | number; screen_name?: string }, query: string) {
  const ref = normalizeVkQuery(query);
  return /^\d+$/.test(ref) ? String(group.id) === ref : group.screen_name?.toLowerCase() === ref.toLowerCase();
}

// Площадку можно определить только по ссылке: @username бывает и в Telegram, и на YouTube.
export function detectPlatform(value: string): SourcePlatform | null {
  if (/(^|\/\/|\.)(t|telegram)\.me\//i.test(value)) return 'telegram';
  if (/(youtube\.com|youtu\.be)\//i.test(value)) return 'youtube';
  if (/(^|\/\/|\.)vk\.(com|ru)\//i.test(value)) return 'vk';
  return null;
}
