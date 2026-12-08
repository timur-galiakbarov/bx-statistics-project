import { ActivityEventModel } from '../models/ActivityEvent.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { DomainError } from '../errors/domainError.js';
import { FeatureFlagModel } from '../models/FeatureFlag.js';
import { PaymentModel } from '../models/Payment.js';
import { UserModel } from '../models/User.js';
import { contentPlanRouter } from '../routes/contentPlan.js';
import { setFeatureMode, type FeatureKey, type FeatureMode } from './featureFlags.js';
import { redis } from './redis.js';

test('переключатель изображений защищает API независимо от текста и тарифных ограничений администратора', async (t) => {
  const tracked: any[] = [];
  t.mock.method(ActivityEventModel, 'create', async (value: any) => { tracked.push(value); return value; });
  t.mock.method(UserModel, 'updateOne', async () => ({}));
  const modes = new Map<FeatureKey, FeatureMode>();
  let user = { id: 'user-a', isAdmin: false, enforceAccessRestrictions: false };
  t.mock.method(FeatureFlagModel, 'findOne', ((filter: { key: FeatureKey }) => ({
    lean: async () => modes.has(filter.key) ? { mode: modes.get(filter.key) } : null
  })) as unknown as typeof FeatureFlagModel.findOne);
  t.mock.method(FeatureFlagModel, 'updateOne', (async () => ({})) as unknown as typeof FeatureFlagModel.updateOne);
  const lookup = t.mock.method(UserModel, 'findById', (() => ({ select: () => ({ lean: async () => ({
    ...user, activeTo: new Date(Date.now() + 86_400_000), trialEndsAt: new Date(Date.now() + 86_400_000)
  }) }) })) as unknown as typeof UserModel.findById);
  t.mock.method(PaymentModel, 'exists', (async () => null) as unknown as typeof PaymentModel.exists);
  t.mock.method(redis, 'zCount', async () => 0);
  const reserve = t.mock.method(redis, 'eval', async () => { throw new Error('Попытка не должна списываться'); });
  const previousKey = process.env.OPEN_AI_SERVICE_KEY;
  process.env.OPEN_AI_SERVICE_KEY = 'test-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.OPEN_AI_SERVICE_KEY;
    else process.env.OPEN_AI_SERVICE_KEY = previousKey;
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user as Express.Request['user']; next(); });
  app.use('/api/content-plan', contentPlanRouter);
  app.use(((error, _req, res, _next) => {
    res.status(error instanceof DomainError ? error.status : 500).json({ error: error.code });
  }) as ErrorRequestHandler);
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/content-plan`;
  const setMode = async (key: FeatureKey, mode?: FeatureMode) => {
    // Сброс кэша тем же способом, что при сохранении из админки.
    await setFeatureMode(key, mode ?? 'off', user.id);
    if (mode === undefined) modes.delete(key);
    else modes.set(key, mode);
  };
  await setMode('contentPlan', 'all');

  for (const mode of [undefined, 'off', 'admins', 'all'] as const) {
    await setMode('contentPlanImages', mode);
    for (const isAdmin of [false, true]) {
      for (const enforceAccessRestrictions of isAdmin ? [false, true] : [false]) {
        user = { ...user, isAdmin, enforceAccessRestrictions };
        const allowed = mode === 'all' || (mode === 'admins' && isAdmin);
        const before = lookup.mock.calls.length;
        const availability = await fetch(base + '/ai/image');
        assert.equal(availability.status, allowed ? 200 : 403);
        const quota = await availability.json() as { error?: string; data?: { remaining: number | null } };
        if (allowed) assert.equal(quota.data?.remaining, isAdmin && !enforceAccessRestrictions ? null : 3);
        else {
          assert.equal(quota.error, 'FEATURE_OFF');
          assert.equal(lookup.mock.calls.length, before, 'Выключение проверяется до тарифных лимитов');
        }
        // Пустой запрос проверяет допуск к генератору без обращения к OpenAI.
        const eventsBefore = tracked.length;
        const generation = await fetch(base + '/ai/image', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        assert.equal(generation.status, allowed ? 400 : 403);
        assert.equal((await generation.json() as { error: string }).error,
          allowed ? 'CONTENT_PLAN_AI_INVALID_IMAGE_PROMPT' : 'FEATURE_OFF');
        assert.deepEqual(tracked.slice(eventsBefore).map(event => [event.type, event.label, event.passive]),
          allowed ? [['content_plan_ai_image', 'start', false], ['content_plan_ai_image', 'error', true]] : [],
          'Выключенный генератор не создаёт события попыток и не обращается к ИИ');
        assert.equal((await fetch(base + '/ai/text')).status, 200, 'Текст доступен независимо от переключателя изображений');
      }
    }
  }

  await setMode('contentPlan', 'off');
  await setMode('contentPlanImages', 'all');
  for (const method of ['GET', 'POST']) {
    const response = await fetch(base + '/ai/image', { method });
    assert.equal(response.status, 403, 'Изображения не открывают выключенный контент-план');
    assert.equal((await response.json() as { message: string }).message, 'Контент-план пока недоступен.');
  }
  assert.equal(reserve.mock.calls.length, 0);
});
