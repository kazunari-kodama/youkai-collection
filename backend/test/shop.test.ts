/**
 * 妖怪屋の売り買い（lib/shop.ts）を、DynamoDB をメモリ上のフェイクに差し替えて確かめる。
 * 魄の引き落とし（無償から先）・上限・二重購入・足りないとき・数珠を使う／戻す。
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.HAKU_TABLE = 'haku';
process.env.SHOP_OWNED_TABLE = 'shop';
process.env.PLAYER_PROFILE_TABLE = 'profile';

const tables = new Map<string, Map<string, Record<string, any>>>();
const tbl = (n: string) => { if (!tables.has(n)) tables.set(n, new Map()); return tables.get(n)!; };
const keyOf = (k: Record<string, any>) => (k.deviceId ? k.deviceId : `${k.pk}|${k.sk}`);

/** このテストで使う形の条件だけを評価する（OR／AND・比較・attribute_not_exists） */
function condOk(cur: Record<string, any> | undefined, expr: string | undefined, names: Record<string, string> = {}, vals: Record<string, any> = {}) {
  if (!expr) return true;
  const n = (s: string) => names[s] ?? s;
  const atom = (part: string) => {
    part = part.trim();
    let m = part.match(/^attribute_not_exists\((\S+)\)$/);
    if (m) return !cur || cur[n(m[1])] === undefined;
    m = part.match(/^(\S+) (>=|<=|<|=) (\S+)$/);
    if (!m) throw new Error(`unsupported condition ${part}`);
    const v = cur?.[n(m[1])];
    if (v === undefined) return false;
    const r = vals[m[3]];
    return m[2] === '>=' ? v >= r : m[2] === '<=' ? v <= r : m[2] === '<' ? v < r : v === r;
  };
  return expr.split(' OR ').some((or) => or.split(' AND ').every(atom));
}
function applyUpdate(cur: Record<string, any>, expr: string, names: Record<string, string> = {}, vals: Record<string, any> = {}) {
  const n = (s: string) => names[s] ?? s;
  for (const clause of expr.split(/(?=\b(?:ADD|SET)\b)/)) {
    const [, op, rest] = clause.trim().match(/^(ADD|SET) (.*)$/)!;
    for (const a of rest.split(/,(?![^(]*\))/)) {
      if (op === 'ADD') { const [k, v] = a.trim().split(' '); cur[n(k)] = (cur[n(k)] ?? 0) + vals[v]; continue; }
      const [k, rhs] = a.split('=').map((x) => x.trim());
      let m = rhs.match(/^(\S+) - (\S+)$/);
      if (m) { const base = cur[n(m[1])]; if (base === undefined) throw new Error('missing attribute'); cur[n(k)] = base - vals[m[2]]; continue; }
      m = rhs.match(/^if_not_exists\((\S+), (\S+)\)$/);
      if (m) { cur[n(k)] = cur[n(m[1])] ?? vals[m[2]]; continue; }
      cur[n(k)] = vals[rhs];
    }
  }
}
function cancel(codes: string[]) {
  const e = new Error('cancel') as Error & { CancellationReasons: { Code: string }[] };
  e.name = 'TransactionCanceledException';
  e.CancellationReasons = codes.map((Code) => ({ Code }));
  return e;
}
function update(op: any) {
  const t = tbl(op.TableName); const k = keyOf(op.Key);
  const cur = { ...(t.get(k) ?? op.Key) };
  applyUpdate(cur, op.UpdateExpression, op.ExpressionAttributeNames, op.ExpressionAttributeValues);
  t.set(k, cur);
}
async function fakeSend(cmd: { constructor: { name: string }; input: Record<string, any> }) {
  const i = cmd.input;
  switch (cmd.constructor.name) {
    case 'GetCommand': return { Item: tbl(i.TableName).get(keyOf(i.Key)) };
    case 'UpdateCommand': update(i); return {};
    case 'QueryCommand': {
      const p = i.ExpressionAttributeValues[':p']; const pre = i.ExpressionAttributeValues[':i'];
      return { Items: [...tbl(i.TableName).values()].filter((x) => x.pk === p && String(x.sk).startsWith(pre)) };
    }
    case 'TransactWriteCommand': {
      const codes = i.TransactItems.map((t: any) => {
        const op = t.Put ?? t.Update;
        const cur = tbl(op.TableName).get(keyOf(t.Put ? op.Item : op.Key));
        return condOk(cur, op.ConditionExpression, op.ExpressionAttributeNames, op.ExpressionAttributeValues) ? 'None' : 'ConditionalCheckFailed';
      });
      if (codes.includes('ConditionalCheckFailed')) throw cancel(codes);
      for (const t of i.TransactItems) {
        if (t.Put) tbl(t.Put.TableName).set(keyOf(t.Put.Item), { ...t.Put.Item });
        if (t.Update) update(t.Update);
      }
      return {};
    }
  }
  throw new Error(`unexpected ${cmd.constructor.name}`);
}

let shop: typeof import('../src/lib/shop');
before(async () => {
  const db = await import('../src/lib/dynamodb');
  (db.ddb as unknown as { send: unknown }).send = fakeSend;
  shop = await import('../src/lib/shop');
});
beforeEach(() => tables.clear());

const setWallet = (sub: string, free: number, paid?: number) =>
  tbl('haku').set(`sub#${sub}|wallet`, { pk: `sub#${sub}`, sk: 'wallet', free, ...(paid === undefined ? {} : { paid }) });
const wallet = (sub: string) => tbl('haku').get(`sub#${sub}|wallet`);
const count = (sub: string, id = 'rinne_juzu') => tbl('shop').get(`sub#${sub}|item#${id}`)?.count;
const spends = (sub: string) => [...tbl('haku').values()].filter((x) => x.pk === `sub#${sub}` && x.kind === 'spend');

test('無償の魄だけで買える（有償の残高が無くても）', async () => {
  setWallet('S', 620);
  const r = await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000001' });
  assert.equal(r.ok, true);
  assert.equal(wallet('S')?.free, 120);
  assert.equal(count('S'), 1);
  assert.equal(spends('S').length, 1);
  assert.equal(spends('S')[0].free_delta, -500);
  assert.equal(spends('S')[0].paid_delta, -0);
});

test('無償の魄から先に使い、足りない分を有償から引く', async () => {
  setWallet('S', 200, 1000);
  const r = await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000002' });
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.free_used, 200); assert.equal(r.paid_used, 300); }
  assert.equal(wallet('S')?.free, 0);
  assert.equal(wallet('S')?.paid, 700);
});

test('魄が足りなければ買えず、何も変わらない', async () => {
  setWallet('S', 499);
  const r = await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000003' });
  assert.deepEqual(r, { ok: false, why: 'insufficient', balance: 499 });
  assert.equal(wallet('S')?.free, 499);
  assert.equal(count('S'), undefined);
  // 財布がまだ無い人も「足りない」
  assert.deepEqual(await shop.buyItem({ sub: 'N', itemId: 'rinne_juzu', buyId: 'b-00000004' }), { ok: false, why: 'insufficient', balance: 0 });
});

test('輪廻の数珠は1つまで。2つ目は買えず、魄も減らない', async () => {
  setWallet('S', 2000);
  assert.equal((await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000005' })).ok, true);
  const r = await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000006' });
  assert.deepEqual(r, { ok: false, why: 'max_hold' });
  assert.equal(wallet('S')?.free, 1500);
});

test('同じ購入IDの二度目は、魄を引かずに一度目の結果を返す', async () => {
  setWallet('S', 2000);
  await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000007' });
  const r = await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000007' });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.duplicate, true);
  assert.equal(wallet('S')?.free, 1500);
  assert.equal(spends('S').length, 1);
});

test('売っていない品は買えない', async () => {
  setWallet('S', 2000);
  assert.deepEqual(await shop.buyItem({ sub: 'S', itemId: 'nope', buyId: 'b-00000008' }), { ok: false, why: 'unknown_item' });
});

test('数珠を使うと減り、持っていなければ使えない。戻すこともできる', async () => {
  setWallet('S', 600);
  await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000009' });
  assert.deepEqual(await shop.ownedItems('S'), [{ item_id: 'rinne_juzu', count: 1, acquired_at: tbl('shop').get('sub#S|item#rinne_juzu')?.acquired_at }]);
  assert.equal(await shop.consumeItem('S', 'rinne_juzu', 'P1'), true);
  assert.equal(count('S'), 0);
  assert.deepEqual(await shop.ownedItems('S'), []);
  assert.equal(await shop.consumeItem('S', 'rinne_juzu', 'P1'), false);
  assert.equal(await shop.consumeItem('X', 'rinne_juzu', 'P1'), false);
  await shop.refundItem('S', 'rinne_juzu');
  assert.equal(count('S'), 1);
  // 使ったあとは、また買える
  await shop.consumeItem('S', 'rinne_juzu', 'P1');
  setWallet('S', 600);
  assert.equal((await shop.buyItem({ sub: 'S', itemId: 'rinne_juzu', buyId: 'b-00000010' })).ok, true);
});

const D = '22222222-2222-4222-8222-222222222222';

test('還り札は記録（rebirth_charms）に足し、3枚まで。依頼でもらった分も数える', async () => {
  setWallet('S', 2000);
  tbl('profile').set(D, { deviceId: D, rebirth_charms: 1, gogyo: 'wood' });
  const r = await shop.buyItem({ sub: 'S', itemId: 'kaeri_fuda', buyId: 'c-00000001', deviceId: D });
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.count, 2);
  assert.equal(tbl('profile').get(D)?.rebirth_charms, 2);
  assert.equal(tbl('profile').get(D)?.gogyo, 'wood');
  assert.equal(wallet('S')?.free, 1800);
  assert.equal((await shop.buyItem({ sub: 'S', itemId: 'kaeri_fuda', buyId: 'c-00000002', deviceId: D })).ok, true);
  assert.deepEqual(await shop.buyItem({ sub: 'S', itemId: 'kaeri_fuda', buyId: 'c-00000003', deviceId: D }), { ok: false, why: 'max_hold' });
  assert.equal(wallet('S')?.free, 1600);
  assert.equal(spends('S')[0].player_id, D);
  // 持ち物には、記録を渡したときだけ還り札が出る
  assert.deepEqual((await shop.ownedItems('S', D)).map((x) => [x.item_id, x.count]), [['kaeri_fuda', 3]]);
  assert.deepEqual(await shop.ownedItems('S'), []);
});

test('還り札は記録が無いと買えない', async () => {
  setWallet('S', 2000);
  assert.deepEqual(await shop.buyItem({ sub: 'S', itemId: 'kaeri_fuda', buyId: 'c-00000004' }), { ok: false, why: 'error' });
  assert.equal(wallet('S')?.free, 2000);
});
