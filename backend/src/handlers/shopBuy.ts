/**
 * POST /shop/buy { itemId, buyId }   品を魄で買う（Cognito 認証。docs/shop.md §6-2）
 *
 * 200 { ok, item_id, price, count, balance }／402 魄が足りない／409 もう持てない／404 売っていない品
 * buyId は画面が品を買うたびに作る ID（通信のやり直しで二重に買わないため）。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../lib/dynamodb';
import { HAKU_TABLE } from '../lib/haku';
import { buyItem } from '../lib/shop';
import { itemsOnSale } from '../config/shopItems';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });
const BUY_ID = /^[A-Za-z0-9-]{8,64}$/;

export const handler: APIGatewayProxyHandler = async (event) => {
  const sub = event.requestContext.authorizer?.claims?.sub as string | undefined;
  if (!sub) return res(401, { error: 'UNAUTHORIZED' });
  let body: { itemId?: string; buyId?: string };
  try { body = JSON.parse(event.body ?? '{}'); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { itemId, buyId } = body;
  if (typeof itemId !== 'string' || typeof buyId !== 'string' || !BUY_ID.test(buyId)) return res(400, { error: 'itemId and buyId required' });
  if (!itemsOnSale().some((x) => x.id === itemId)) return res(404, { error: 'NOT_ON_SALE' });

  const r = await buyItem({ sub, itemId, buyId });
  if (!r.ok) {
    if (r.why === 'insufficient') return res(402, { error: 'INSUFFICIENT_HAKU', balance: r.balance ?? 0 });
    if (r.why === 'max_hold') return res(409, { error: 'MAX_HOLD' });
    if (r.why === 'unknown_item') return res(404, { error: 'NOT_ON_SALE' });
    return res(500, { error: 'BUY_FAILED' });
  }
  const w = await ddb.send(new GetCommand({ TableName: HAKU_TABLE, Key: { pk: `sub#${sub}`, sk: 'wallet' } }));
  const balance = Number(w.Item?.paid ?? 0) + Number(w.Item?.free ?? 0);
  return res(200, { ok: true, item_id: r.item.id, name: r.item.name, price: r.price, count: r.count, balance, duplicate: !!r.duplicate });
};
