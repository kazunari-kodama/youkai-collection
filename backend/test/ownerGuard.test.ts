/**
 * なりすまし対策（lib/ownerGuard.ts）: 連携した記録はトークンが無いと通さない。連携していない記録は通す。
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEvent } from 'aws-lambda';

process.env.ACCOUNT_LINKS_TABLE = 'links';
const LINKED = '44444444-4444-4444-8444-444444444444';
const FREE = '55555555-5555-4555-8555-555555555555';
let checkOwner: typeof import('../src/lib/ownerGuard').checkOwner;

before(async () => {
  const db = await import('../src/lib/dynamodb');
  (db.ddb as unknown as { send: unknown }).send = async (cmd: { input: { Key: { pk: string } } }) =>
    ({ Item: cmd.input.Key.pk === `player#${LINKED}` ? { sub: 'sub-owner' } : undefined });
  ({ checkOwner } = await import('../src/lib/ownerGuard'));
});

const ev = (q: Record<string, string> | null, body: unknown, auth?: string) =>
  ({ queryStringParameters: q, body: body ? JSON.stringify(body) : null, headers: auth ? { Authorization: auth } : {} }) as unknown as APIGatewayProxyEvent;

test('連携していない記録は、これまでどおり端末IDだけで通る', async () => {
  assert.equal(await checkOwner(ev({ deviceId: FREE }, null)), null);
  assert.equal(await checkOwner(ev(null, { deviceId: FREE })), null);
});

test('連携した記録は、トークンが無い・壊れていると 401', async () => {
  const noTok = await checkOwner(ev({ deviceId: LINKED }, null));
  assert.equal(noTok?.statusCode, 401);
  assert.equal(JSON.parse(noTok!.body).reason, 'no_token');
  const bad = await checkOwner(ev(null, { deviceId: LINKED }, 'Bearer abc.def.ghi'));
  assert.equal(bad?.statusCode, 401);
  assert.equal(JSON.parse(bad!.body).reason, 'invalid_token');
});

test('端末IDの無い要求はそのまま通す', async () => {
  assert.equal(await checkOwner(ev(null, null)), null);
});

test('クエリとボディの端末IDが食い違う要求は 400（ガードのすり抜けを防ぐ）', async () => {
  const r = await checkOwner(ev({ deviceId: FREE }, { deviceId: LINKED }));
  assert.equal(r?.statusCode, 400);
  assert.equal(JSON.parse(r!.body).error, 'DEVICE_ID_MISMATCH');
  // 同じ端末IDなら従来どおり
  assert.equal(await checkOwner(ev({ deviceId: FREE }, { deviceId: FREE })), null);
});
