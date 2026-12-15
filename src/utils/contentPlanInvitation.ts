export const VK_MESSAGES_URL = 'https://vk.com/im';

/** Telegram Share открывает выбор чата и подтверждение отправки на стороне Telegram. */
export function telegramShareUrl(message: string, inviteUrl: string) {
  const text = message
    .split(inviteUrl)
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const params = new URLSearchParams({ url: inviteUrl, text });
  return `https://t.me/share/url?${params.toString()}`;
}

export function invitationPath(token: string) {
  return `/invite/${token}`;
}

export function formatInvitationDate(value: string) {
  const date = new Date(value);
  return date.toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit'
  });
}
