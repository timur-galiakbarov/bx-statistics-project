/** Старые ссылки на покупку и возврат ЮMoney должны открывать оплату, а не профиль. */
export function getLegacyPaymentPath(search: string, hash = '') {
  const params = new URLSearchParams(search);
  const isRenewalLink = params.get('from')?.startsWith('push_')
    || (params.get('utm_source') === 'vk_msg' && params.get('utm_campaign') === 'weekly');
  return params.has('plan') || params.has('payment') || isRenewalLink || hash === '#pricing-purchase'
    ? `/payment${search}${hash}`
    : null;
}
