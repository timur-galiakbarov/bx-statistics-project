import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import { Types } from 'mongoose';
import { SavedGroupModel } from '../models/SavedGroup.js';
import { VkTokenModel } from '../models/VkToken.js';
import { mapUser } from '../repositories/accountRepository.js';
import { accountRouter } from '../routes/account.js';

test('список загружается из базы без VK, счётчики доступны только для своих записей небольшими партиями', async t => {
  const user = mapUser({ _id: new Types.ObjectId(), firstName: 'Test', lastName: '', activeTo: new Date(), isAdmin: false });
  const group = { _id: new Types.ObjectId(), vkGroupId: '42', source: 'bookmark', membersCount: 1 };
  const id = group._id.toString();
  const foreign = new Types.ObjectId().toString();
  const queries: unknown[] = [];
  t.mock.method(SavedGroupModel, 'find', (query: unknown) => {
    queries.push(query);
    return { sort: () => ({ lean: async () => [group] }) };
  });
  const tokens = t.mock.method(VkTokenModel, 'findOne', () => ({
    sort: () => ({ lean: async () => ({ accessToken: 'test' }) })
  }));
  const request = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ response: [{ id: 42, members_count: 74 }] }));
  const app = express();
  app.use((req, _res, next) => { if (req.header('x-test')) req.user = user; next(); });
  app.use('/api/account', accountRouter);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/account/groups`;
  const options = { headers: { 'x-test': '1' } };
  const readCounts = async (response: Response) => (await response.json() as { data: { id: string; membersCount: number }[] }).data;
  const initial = await request(url, options);
  assert.equal((await readCounts(initial))[0].membersCount, 1);
  assert.equal(tokens.mock.callCount(), 0);
  assert.equal((await request(url + '/counts?ids=' + id)).status, 401);
  for (const ids of ['', 'bad', Array(13).fill(id).join(',')]) {
    assert.equal((await request(url + '/counts?ids=' + ids, options)).status, 400);
  }
  const refreshed = await request(url + '/counts?ids=' + id + ',' + foreign, options);
  assert.deepEqual(await readCounts(refreshed), [{ id, membersCount: 74 }]);
  assert.deepEqual(queries, [{ userId: user.id }, { userId: user.id, _id: { $in: [id, foreign] } }]);
});
