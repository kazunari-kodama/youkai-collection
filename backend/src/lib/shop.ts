/**
 * 妖怪屋の売り買い（docs/shop.md §4・§6）。
 *
 * 持ち物はテーブル youkai-shop-owned（pk + sk）に置く:
 *   pk=sub#<sub>   sk=item#<item_id>      count（消費品の数／見た目の品は 1）, acquired_at, updated_at
 *   pk=sub#<sub>   sk=use#<ISO時刻>#<乱数>  消費品を使った記録（item_id, player_id）
 *   pk=buy#<購入ID> sk=-                   同じ購入を二度しないための記録（sub, item_id, price, at）
 *
 * 記録に持つ品（holder: 'record'。還り札）は、プレイヤー記録の record_attr に足す（docs/shop.md §4-2）。
 *
 * 買うときは、魄の引き落とし（無償の魄から先に使う）・取引の記録・品の付与・購入IDの記録を
 * 1つのトランザクションで書く。途中で止まっても、魄だけ減ることはない。
 */
import crypto from 'node:crypto';
import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from './dynamodb';
import { HAKU_TABLE } from './haku';
import { shopItem, SHOP_ITEMS, type ShopItem } from '../config/shopItems';

export const SHOP_OWNED_TABLE = process.env.SHOP_OWNED_TABLE ?? '';

export type BuyResult =
  | { ok: true; item: ShopItem; price: number; paid_used: number; free_used: number; count: number; duplicate?: boolean }
  | { ok: false; why: 'unknown_item' | 'insufficient' | 'max_hold' | 'error'; balance?: number };

const isoNow = (ms: number) => new Date(ms).toISOString();
const rand = () => crypto.randomBytes(4).toString('hex');

async function readWallet(sub: string): Promise<{ paid: number; free: number }> {
  const r = await ddb.send(new GetCommand({ TableName: HAKU_TABLE, Key: { pk: `sub#${sub}`, sk: 'wallet' } }));
  return { paid: Number(r.Item?.paid ?? 0), free: Number(r.Item?.free ?? 0) };
}

async function readCount(sub: string, item: ShopItem, deviceId?: string): Promise<number> {
  if (item.holder === 'record') {
    if (!deviceId || !item.record_attr) return 0;
    const r = await ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      ProjectionExpression: '#a', ExpressionAttributeNames: { '#a': item.record_attr } }));
    return Number(r.Item?.[item.record_attr] ?? 0);
  }
  const r = await ddb.send(new GetCommand({ TableName: SHOP_OWNED_TABLE, Key: { pk: `sub#${sub}`, sk: `item#${item.id}` } }));
  return Number(r.Item?.count ?? 0);
}

/** 品を渡す行（持ち主ごとの置き場に1つ足す。上限を超えるなら条件で止まる） */
function grantRow(sub: string, item: ShopItem, maxHold: number, at: string, deviceId?: string) {
  if (item.holder === 'record') {
    return { Update: {
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'ADD #c :one SET updated_at = :now',
      ConditionExpression: 'attribute_not_exists(#c) OR #c < :max',
      ExpressionAttributeNames: { '#c': item.record_attr! },
      ExpressionAttributeValues: { ':one': 1, ':now': at, ':max': maxHold },
    } };
  }
  return { Update: {
    TableName: SHOP_OWNED_TABLE, Key: { pk: `sub#${sub}`, sk: `item#${item.id}` },
    UpdateExpression: 'ADD #c :one SET updated_at = :now, acquired_at = if_not_exists(acquired_at, :now)',
    ConditionExpression: 'attribute_not_exists(#c) OR #c < :max',
    ExpressionAttributeNames: { '#c': 'count' },
    ExpressionAttributeValues: { ':one': 1, ':now': at, ':max': maxHold },
  } };
}

/**
 * 品を魄で買う。buyId は画面が作る購入ID（同じ ID の二度目は、一度目の結果を返すだけ）。
 * 記録に持つ品は deviceId が要る（その記録がこのアカウントのものかは、呼び出し側で確かめる）。
 */
export async function buyItem(input: { sub: string; itemId: string; buyId: string; deviceId?: string; nowMs?: number }): Promise<BuyResult> {
  const item = shopItem(input.itemId);
  if (!item) return { ok: false, why: 'unknown_item' };
  if (item.holder === 'record' && (!input.deviceId || !item.record_attr)) return { ok: false, why: 'error' };
  const { deviceId } = input;
  const nowMs = input.nowMs ?? Date.now();
  const { sub } = input;
  const maxHold = item.category === 'consumable' ? (item.max_hold ?? 99) : 1;

  // 残高を読んでから引くので、そのあいだに残高が動いたら一度だけ読み直す
  for (let attempt = 0; attempt < 2; attempt++) {
    const dup = await ddb.send(new GetCommand({ TableName: SHOP_OWNED_TABLE, Key: { pk: `buy#${input.buyId}`, sk: '-' } }));
    if (dup.Item) {
      if (dup.Item.sub !== sub || dup.Item.item_id !== item.id) return { ok: false, why: 'error' };
      return { ok: true, item, price: Number(dup.Item.price), paid_used: Number(dup.Item.paid_used ?? 0),
        free_used: Number(dup.Item.free_used ?? 0), count: await readCount(sub, item, deviceId), duplicate: true };
    }
    const w = await readWallet(sub);
    if (w.paid + w.free < item.price) return { ok: false, why: 'insufficient', balance: w.paid + w.free };
    if (await readCount(sub, item, deviceId) >= maxHold) return { ok: false, why: 'max_hold' };
    const freeUsed = Math.min(w.free, item.price);
    const paidUsed = item.price - freeUsed;

    // 引く方の残高だけを式に入れる（まだ無い属性を引き算すると失敗するため）
    const sets: string[] = ['updated_at = :now'];
    const conds: string[] = [];
    const names: Record<string, string> = {};
    const vals: Record<string, unknown> = { ':now': isoNow(nowMs) };
    if (freeUsed > 0) { names['#f'] = 'free'; vals[':f'] = freeUsed; sets.push('#f = #f - :f'); conds.push('#f >= :f'); }
    if (paidUsed > 0) { names['#p'] = 'paid'; vals[':p'] = paidUsed; sets.push('#p = #p - :p'); conds.push('#p >= :p'); }

    const at = isoNow(nowMs);
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: [
        { Put: {
          TableName: SHOP_OWNED_TABLE,
          Item: { pk: `buy#${input.buyId}`, sk: '-', sub, item_id: item.id, price: item.price, paid_used: paidUsed, free_used: freeUsed, at },
          ConditionExpression: 'attribute_not_exists(pk)',
        } },
        { Update: {
          TableName: HAKU_TABLE, Key: { pk: `sub#${sub}`, sk: 'wallet' },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: conds.join(' AND '),
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: vals,
        } },
        grantRow(sub, item, maxHold, at, deviceId),
        { Put: {
          TableName: HAKU_TABLE,
          Item: { pk: `sub#${sub}`, sk: `tx#${at}#${rand()}`, at, kind: 'spend', paid_delta: -paidUsed, free_delta: -freeUsed,
            source: 'collection', reason: 'shop', item_id: item.id, buy_id: input.buyId, ...(deviceId ? { player_id: deviceId } : {}) },
        } },
      ] }));
      console.info('SHOP_BUY', JSON.stringify({ sub, item_id: item.id, price: item.price, paid_used: paidUsed, free_used: freeUsed, buy_id: input.buyId }));
      return { ok: true, item, price: item.price, paid_used: paidUsed, free_used: freeUsed, count: await readCount(sub, item, deviceId) };
    } catch (e) {
      const err = e as { name?: string; CancellationReasons?: { Code?: string }[] };
      if (err.name !== 'TransactionCanceledException') { console.error('shop buy failed', e); return { ok: false, why: 'error' }; }
      const c = (err.CancellationReasons ?? []).map((r) => r?.Code);
      if (c[2] === 'ConditionalCheckFailed') return { ok: false, why: 'max_hold' };
      // 購入IDの重複（同時に二度押した）・残高の変化は、読み直してもう一度
      if (c[0] === 'ConditionalCheckFailed' || c[1] === 'ConditionalCheckFailed') continue;
      console.error('shop buy cancelled', c);
      return { ok: false, why: 'error' };
    }
  }
  const w = await readWallet(sub);
  return { ok: false, why: 'insufficient', balance: w.paid + w.free };
}

/** 消費品を1つ使う。持っていなければ false */
export async function consumeItem(sub: string, itemId: string, playerId: string, nowMs = Date.now()): Promise<boolean> {
  const at = isoNow(nowMs);
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: [
      { Update: {
        TableName: SHOP_OWNED_TABLE, Key: { pk: `sub#${sub}`, sk: `item#${itemId}` },
        UpdateExpression: 'ADD #c :m SET updated_at = :now',
        ConditionExpression: '#c >= :one',
        ExpressionAttributeNames: { '#c': 'count' },
        ExpressionAttributeValues: { ':m': -1, ':one': 1, ':now': at },
      } },
      { Put: {
        TableName: SHOP_OWNED_TABLE,
        Item: { pk: `sub#${sub}`, sk: `use#${at}#${rand()}`, at, item_id: itemId, player_id: playerId },
      } },
    ] }));
    return true;
  } catch (e) {
    if ((e as { name?: string }).name === 'TransactionCanceledException') return false;
    throw e;
  }
}

/** 使った品を戻す（使ったあとの処理が失敗したとき） */
export async function refundItem(sub: string, itemId: string, nowMs = Date.now()): Promise<void> {
  await ddb.send(new UpdateCommand({
    TableName: SHOP_OWNED_TABLE, Key: { pk: `sub#${sub}`, sk: `item#${itemId}` },
    UpdateExpression: 'ADD #c :one SET updated_at = :now',
    ExpressionAttributeNames: { '#c': 'count' },
    ExpressionAttributeValues: { ':one': 1, ':now': isoNow(nowMs) },
  }));
}

/** 持ち物（数が 0 の品は除く）。deviceId を渡すと、その記録に持つ品（還り札）も足す */
export async function ownedItems(sub: string, deviceId?: string): Promise<{ item_id: string; count: number; acquired_at?: string }[]> {
  const r = await ddb.send(new QueryCommand({
    TableName: SHOP_OWNED_TABLE,
    KeyConditionExpression: 'pk = :p AND begins_with(sk, :i)',
    ExpressionAttributeValues: { ':p': `sub#${sub}`, ':i': 'item#' },
  }));
  const own = (r.Items ?? [])
    .map((x) => ({ item_id: String(x.sk).slice(5), count: Number(x.count ?? 0), acquired_at: x.acquired_at as string | undefined }));
  if (deviceId) {
    for (const it of SHOP_ITEMS.filter((x) => x.holder === 'record')) {
      own.push({ item_id: it.id, count: await readCount(sub, it, deviceId), acquired_at: undefined });
    }
  }
  return own.filter((x) => x.count > 0);
}
