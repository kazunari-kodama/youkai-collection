/**
 * POST /account/link（アカウント連携）を、DynamoDB をメモリ上のフェイクに差し替えて通す。
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

process.env.ACCOUNT_LINKS_TABLE = 'links';
process.env.CAPTURES_TABLE = 'captures';
process.env.PLAYER_PROFILE_TABLE = 'profile';

const tables = new Map<string, Map<string, Record<string, any>>>();
const tbl = (n: string) => { if (!tables.has(n)) tables.set(n, new Map()); return tables.get(n)!; };
const KEY: Record<string, (x: Record<string, any>) => string> = {
  links: (x) => x.pk, profile: (x) => x.deviceId, captures: (x) => `${x.deviceId}|${x.youkaiId}`,
};
function condFail() { const e = new Error('cond'); e.name = 'TransactionCanceledException'; return e; }

async function fakeSend(cmd: { constructor: { name: string }; input: Record<string, any> }) {
  const i = cmd.input;
  switch (cmd.constructor.name) {
    case 'GetCommand': return { Item: tbl(i.TableName).get(KEY[i.TableName](i.Key)) };
    case 'QueryCommand': {
      const d = i.ExpressionAttributeValues[':d'];
      const n = [...tbl(i.TableName).values()].filter((c) => c.deviceId === d && ['seal', 'bond', 'release'].includes(c.actionType)).length;
      return { Count: n };
    }
    case 'TransactWriteCommand': {
      // 条件を先に全部確かめてから書く（どれか失敗したら何も書かない）
      for (const t of i.TransactItems) {
        if (t.Put?.ConditionExpression) {
          const cur = tbl(t.Put.TableName).get(KEY[t.Put.TableName](t.Put.Item));
          if (cur && cur.sub !== t.Put.ExpressionAttributeValues[':sub']) throw condFail();
        }
      }
      for (const t of i.TransactItems) {
        if (t.Put) tbl(t.Put.TableName).set(KEY[t.Put.TableName](t.Put.Item), { ...t.Put.Item });
        if (t.Delete) tbl(t.Delete.TableName).delete(KEY[t.Delete.TableName](t.Delete.Key));
      }
      return {};
    }
    default: throw new Error(`unexpected ${cmd.constructor.name}`);
  }
}

type Handler = (e: APIGatewayProxyEvent, c: Context, cb: () => void) => Promise<APIGatewayProxyResult>;
let link: Handler;
before(async () => {
  const db = await import('../src/lib/dynamodb');
  (db.ddb as unknown as { send: unknown }).send = fakeSend;
  link = (await import('../src/handlers/accountLink')).handler as unknown as Handler;
});

const D1 = '11111111-1111-4111-8111-111111111111';
const D2 = '22222222-2222-4222-8222-222222222222';
const D3 = '33333333-3333-4333-8333-333333333333';
async function call(sub: string, body: Record<string, unknown>, groups = 'premium') {
  const r = await link({
    body: JSON.stringify(body),
    requestContext: { authorizer: { claims: { sub, 'cognito:groups': groups } } },
  } as unknown as APIGatewayProxyEvent, {} as Context, () => {});
  return { status: r.statusCode, body: JSON.parse(r.body) };
}
const played = (d: string) => {
  tbl('captures').set(`${d}|y1`, { deviceId: d, youkaiId: 'y1', actionType: 'seal' });
  tbl('profile').set(d, { deviceId: d, exp: 50, rank: 'C' });
};

test('ログインしていなければ使えない。無料の登録者（グループなし）でも使える', async () => {
  const anon = await (link as any)({ body: JSON.stringify({ deviceId: D1 }), requestContext: { authorizer: { claims: {} } } }, {} as any, () => {});
  assert.equal(anon.statusCode, 401);
  const r = await call('sub-free', { deviceId: '99999999-9999-4999-8999-999999999999' }, '');
  assert.equal(r.status, 200);
});

test('はじめての連携は、いまの端末の記録がアカウントの記録になる。新しい端末では聞かずに切り替わる', async () => {
  played(D1);
  const first = await call('sub-a', { deviceId: D1 });
  assert.deepEqual([first.status, first.body.status, first.body.player_id], [200, 'linked', D1]);
  // 2台目（まだ遊んでいない）
  const second = await call('sub-a', { deviceId: D2 });
  assert.deepEqual([second.body.status, second.body.player_id], ['switch', D1]);
});

test('両方に記録があれば conflict。choose で残す方を選べる', async () => {
  played(D3);
  const c = await call('sub-a', { deviceId: D3 });
  assert.equal(c.body.status, 'conflict');
  assert.equal(c.body.account.captured, 1);
  const keepDevice = await call('sub-a', { deviceId: D3, choose: 'device' });
  assert.deepEqual([keepDevice.body.status, keepDevice.body.player_id], ['linked', D3]);
  // 代表が D3 に替わったので、D1 の持ち主の行は外れている
  assert.equal(tbl('links').get(`player#${D1}`), undefined);
  const again = await call('sub-a', { deviceId: D1, choose: 'account' });
  assert.deepEqual([again.body.status, again.body.player_id], ['switch', D3]);
});

test('ほかのアカウントの記録は奪えない（新しい空の記録に切り替わる）', async () => {
  const r = await call('sub-b', { deviceId: D3 });
  assert.equal(r.body.status, 'switch');
  assert.notEqual(r.body.player_id, D3);
  assert.equal(tbl('links').get(`player#${D3}`)?.sub, 'sub-a');
});
