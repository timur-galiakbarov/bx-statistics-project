import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type ErrorRequestHandler } from 'express';
import { Types } from 'mongoose';
import { ContentPlanInvitationModel } from '../models/ContentPlanInvitation.js';
import { FeatureFlagModel } from '../models/FeatureFlag.js';
import { mapUser } from '../repositories/accountRepository.js';
import { contentPlanSharingRouter } from '../routes/contentPlanSharing.js';
import { DomainError } from '../errors/domainError.js';
import { hashInvitationToken } from './contentPlanInvitations.js';

const ownerId = new Types.ObjectId();
const otherId = new Types.ObjectId();
const ownerDocument = {
  _id: ownerId,
  firstName: 'Анна',
  lastName: 'Морозова',
  activeTo: new Date('2000-01-01'),
  isAdmin: true,
  enforceAccessRestrictions: false
};

test('приглашения создаёт только администратор в своём кабинете, без оглядки на тарифную галочку', async t => {
  let actor = mapUser({ ...ownerDocument, _id: otherId, isAdmin: false });
  t.mock.method(FeatureFlagModel, 'findOne', () => ({ lean: async () => ({ mode: 'admins' }) }));
  const create = t.mock.method(ContentPlanInvitationModel, 'create', async (value: any) => ({
    _id: new Types.ObjectId(),
    createdAt: new Date(),
    ...value
  }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = actor; next(); });
  app.use('/access', contentPlanSharingRouter);
  app.use(((error, _req, res, _next) => res.status(error instanceof DomainError ? error.status : 500).json({ code: error.code })) as ErrorRequestHandler);
  const server = createServer(app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/access`;
  const createInvitation = (body: unknown) => fetch(base + '/invitations?ownerId=' + ownerId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  assert.equal((await createInvitation({})).status, 403);
  assert.equal((await fetch(base + '/invitations/' + new Types.ObjectId(), { method: 'DELETE' })).status, 403);
  assert.equal(create.mock.calls.length, 0, 'Обычный пользователь не доходит до создания приглашения');

  for (const enforceAccessRestrictions of [false, true]) {
    actor = mapUser({ ...ownerDocument, enforceAccessRestrictions });
    const response = await createInvitation({ ownerId: otherId.toString() });
    assert.equal(response.status, 200);
    const result = await response.json() as { data: { url: string; message: string; expiresAt: string } };
    const stored = create.mock.calls.at(-1)!.arguments[0] as {
      ownerId: string;
      tokenHash: string;
      expiresAt: Date;
    };
    const token = new URL(result.data.url).pathname.split('/').pop()!;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(stored.ownerId, ownerId.toString(), 'ownerId из запроса не меняет владельца приглашения');
    assert.equal(stored.tokenHash, hashInvitationToken(token));
    assert.equal(stored.ownerId === otherId.toString(), false);
    assert.equal(JSON.stringify(stored).includes(token), false, 'Исходный токен не хранится');
    assert.ok(result.data.message.includes(result.data.url));
    assert.ok(Math.abs(stored.expiresAt.getTime() - Date.now() - 7 * 24 * 60 * 60 * 1000) < 60_000);
  }
});
