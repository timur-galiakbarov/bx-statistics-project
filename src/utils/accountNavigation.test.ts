import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLegacyPaymentPath } from './accountNavigation';

test('обычный профиль открывается без перенаправления на оплату', () => {
  assert.equal(getLegacyPaymentPath(''), null);
  assert.equal(getLegacyPaymentPath('?utm_source=profile'), null);
  assert.equal(getLegacyPaymentPath('', '#history'), null);
});

test('старые ссылки на срок и возврат ЮMoney сохраняют параметры при переходе на оплату', () => {
  for (const search of ['?plan=month', '?plan=quarter', '?plan=year', '?plan=day', '?from=push_expired', '?utm_source=vk_msg&utm_medium=messenger&utm_campaign=weekly', '?payment=success', '?plan=month&payment=success&utm_source=vk']) {
    assert.equal(getLegacyPaymentPath(search), `/payment${search}`);
  }
  assert.equal(getLegacyPaymentPath('', '#pricing-purchase'), '/payment#pricing-purchase');
  assert.equal(getLegacyPaymentPath('?plan=year', '#pricing-purchase'), '/payment?plan=year#pricing-purchase');
});
