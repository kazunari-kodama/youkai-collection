/**
 * 魄（lib/haku.ts）の付与・上限・連携時の移し替えを、DynamoDB をメモリ上のフェイクに差し替えて確かめる。
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.HAKU_TABLE = 'haku';
process.env.ACCOUNT_LINKS_TABLE = 'links';
process.env.PLAYER_PROFILE_TABLE = 'profile';

const tables = new Map<string, Map<string, Record<string, any>>>();
const tbl = (n: string) => { if (!tables.has(n)) tables.set(n, new Map()); return tables.get(n)!; };
const keyOf = (t: string, k: Record<string, any>) => t === 'haku' ? `${k.pk}|${k.sk}` : t === 'profile' ? k.deviceId : k.pk;

/** このテストで使う形の条件だけを評価する */
function condOk(cur: Record<string, any> | undefined, expr: string | undefined, names: Record<string, string> = {}, vals: Record<string, any> = {}) {
  if (!expr) return true;
  const n = (s: string) => names[s] ?? s;
  return expr.split(' OR ').some((part) => {
    part = part.trim();
    let m = part.match(/^attribute_not_exists\((\S+)\)$/);
    if (m) return !cur || cur[n(m[1])] === undefined;
    m = part.match(/^(\S+) <= (\S+)$/);
    if (m) return cur?.[n(m[1])] !== undefined && cur[n(m[1])] <= vals[m[2]];
    m = part.match(/^(\S+) = (\S+)$/);
    if (m) return cur?.[n(m[1])] === vals[m[2]];
    throw new Error(`unsupported condition ${part}`);
  });
}
function applyUpdate(cur: Record<string, any>, expr: string, names: Record<string, string> = {}, vals: Record<string, any> = {}) {
  const n = (s: string) => names[s] ?? s;
  for (const clause of expr.split(/(?=\b(?:ADD|SET)\b)/)) {
    const [, op, rest] = clause.trim().match(/^(ADD|SET) (.*)$/)!;
    for (const a of rest.split(',')) {
      if (op === 'ADD') { const [k, v] = a.trim().split(' '); cur[n(k)] = (cur[n(k)] ?? 0) + vals[v]; }
      else { const [k, v] = a.split('=').map((x) => x.trim()); cur[n(k)] = vals[v]; }
    }
  }
}
function cancel(codes: string[]) {
  const e = new Error('cancel') as Error & { CancellationReasons: { Code: string }[] };
  e.name = 'TransactionCanceledException';
  e.CancellationReasons = codes.map((Code) => ({ Code }));
  return e;
}
async function fakeSend(cmd: { constructor: { name: string }; input: Record<string, any> }) {
  const i = cmd.input;
  if (cmd.constructor.name === 'GetCommand') return { Item: tbl(i.TableName).get(keyOf(i.TableName, i.Key)) };
  if (cmd.constructor.name !== 'TransactWriteCommand') throw new Error(`unexpected ${cmd.constructor.name}`);
  const codes = i.TransactItems.map((t: any) => {
    const op = t.Put ?? t.Update;
    const key = t.Put ? keyOf(op.TableName, op.Item) : keyOf(op.TableName, op.Key);
    return condOk(tbl(op.TableName).get(key), op.ConditionExpression, op.ExpressionAttributeNames, op.ExpressionAttributeValues) ? 'None' : 'ConditionalCheckFailed';
  });
  if (codes.includes('ConditionalCheckFailed')) throw cancel(codes);
  for (const t of i.TransactItems) {
    if (t.Put) tbl(t.Put.TableName).set(keyOf(t.Put.TableName, t.Put.Item), { ...t.Put.Item });
    if (t.Update) {
      const k = keyOf(t.Update.TableName, t.Update.Key);
      const cur = tbl(t.Update.TableName).get(k) ?? { ...t.Update.Key };
      applyUpdate(cur, t.Update.UpdateExpression, t.Update.ExpressionAttributeNames, t.Update.ExpressionAttributeValues);
      tbl(t.Update.TableName).set(k, cur);
    }
  }
  return {};
}

let haku: typeof import('../src/lib/haku');
before(async () => {
  const db = await import('../src/lib/dynamodb');
  (db.ddb as unknown as { send: unknown }).send = fakeSend;
  haku = await import('../src/lib/haku');
});
beforeEach(() => tables.clear());

const P = '11111111-1111-4111-8111-111111111111';
const wallet = (sub: string) => tbl('haku').get(`sub#${sub}|wallet`);
const txs = (sub: string) => [...tbl('haku').values()].filter((x) => x.pk === `sub#${sub}` && String(x.sk).startsWith('tx#'));

test('連携済みの記録はアカウントの財布に無償の魄として入り、取引が残る', async () => {
  tbl('links').set(`player#${P}`, { pk: `player#${P}`, sub: 'S1' });
  const r = await haku.grantHaku({ deviceId: P, amount: 5, reason: 'capture', key: 'k1' });
  assert.deepEqual(r, { granted: true, amount: 5, to: 'wallet' });
  assert.equal(wallet('S1')?.free, 5);
  assert.equal(txs('S1').length, 1);
  assert.equal(txs('S1')[0].reason, 'capture');
});

test('同じキーの付与は二度しない', async () => {
  tbl('links').set(`player#${P}`, { pk: `player#${P}`, sub: 'S1' });
  await haku.grantHaku({ deviceId: P, amount: 20, reason: 'first_yokai', key: 'first#x' });
  const r = await haku.grantHaku({ deviceId: P, amount: 20, reason: 'first_yokai', key: 'first#x' });
  assert.deepEqual(r, { granted: false, why: 'duplicate' });
  assert.equal(wallet('S1')?.free, 20);
});

test('1日の上限を超える付与は止める（上限ちょうどまでは通す）', async () => {
  tbl('links').set(`player#${P}`, { pk: `player#${P}`, sub: 'S1' });
  const now = Date.UTC(2026, 11, 11, 3);
  for (let k = 0; k < 20; k++) {
    const r = await haku.grantHaku({ deviceId: P, amount: 5, dailyCap: 100, reason: 'capture', key: `c${k}`, nowMs: now });
    assert.equal(r.granted, true, `${k} 回目`);
  }
  const over = await haku.grantHaku({ deviceId: P, amount: 5, dailyCap: 100, reason: 'capture', key: 'c20', nowMs: now });
  assert.deepEqual(over, { granted: false, why: 'daily_cap' });
  assert.equal(wallet('S1')?.free, 100);
  // 日本時間で翌日になれば、また付く
  const next = await haku.grantHaku({ deviceId: P, amount: 5, dailyCap: 100, reason: 'capture', key: 'c21', nowMs: now + 86400_000 });
  assert.equal(next.granted, true);
});

test('連携していない記録には溜めておき、上限 1000 を超える分は止める', async () => {
  const r = await haku.grantHaku({ deviceId: P, amount: 600, reason: 'quest', key: 'q1' });
  assert.deepEqual(r, { granted: true, amount: 600, to: 'pending' });
  assert.equal(tbl('profile').get(P)?.haku_pending, 600);
  const over = await haku.grantHaku({ deviceId: P, amount: 500, reason: 'quest', key: 'q2' });
  assert.deepEqual(over, { granted: false, why: 'pending_cap' });
  // 止めた付与の冪等キーは残らない（あとで連携してから同じ依頼…ということは無いが、記録は書かれない）
  assert.equal(tbl('haku').has('grant#q2|-'), false);
});

test('連携のとき、溜めた魄を財布へ移す（二度目は 0）', async () => {
  await haku.grantHaku({ deviceId: P, amount: 25, reason: 'capture', key: 'p1' });
  assert.equal(await haku.movePendingHaku(P, 'S2'), 25);
  assert.equal(wallet('S2')?.free, 25);
  assert.equal(tbl('profile').get(P)?.haku_pending, 0);
  assert.equal(txs('S2')[0].reason, 'link_pending');
  assert.equal(await haku.movePendingHaku(P, 'S2'), 0);
});

test('デバッグモードの操作と 0 魄は付けない', async () => {
  assert.deepEqual(await haku.grantHaku({ deviceId: P, amount: 5, reason: 'capture', key: 'd', debug: true }), { granted: false, why: 'debug' });
  assert.deepEqual(await haku.grantHaku({ deviceId: P, amount: 0, reason: 'capture', key: 'z' }), { granted: false, why: 'zero' });
  assert.equal(tbl('haku').size, 0);
});

test('依頼の魄は定義の値、無ければ経験値から 50〜300', () => {
  assert.equal(haku.questHaku({ exp: 30 }), 50);
  assert.equal(haku.questHaku({ exp: 120 }), 120);
  assert.equal(haku.questHaku({ exp: 900 }), 300);
  assert.equal(haku.questHaku({ exp: 30, haku: 80 }), 80);
});

test('日付は日本時間で区切る', () => {
  assert.equal(haku.jstDate(Date.UTC(2026, 11, 10, 15, 30)), '2026-12-11');
  assert.equal(haku.jstDate(Date.UTC(2026, 11, 10, 14, 59)), '2026-12-10');
});
