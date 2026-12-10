/**
 * POST /shop/rebirth { deviceId }   輪廻の数珠を1つ使い、記録を消して生まれ変わる（Cognito 認証。docs/shop.md §2-6）
 *
 * 記録はログインしたアカウントに連携済みでなければならない（他人の記録を消させないため）。
 * 数珠を先に減らし、記録の消去に失敗したら数珠を戻す。
 * 200 { ok, deleted }／402 数珠を持っていない／409 記録がこのアカウントに連携されていない
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { isValidDeviceId } from '../lib/deviceId';
import { ownerSubOf } from '../lib/haku';
import { consumeItem, refundItem } from '../lib/shop';
import { resetPlayerRecords } from '../lib/playerReset';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });
export const REBIRTH_ITEM = 'rinne_juzu';

export const handler: APIGatewayProxyHandler = async (event) => {
  const sub = event.requestContext.authorizer?.claims?.sub as string | undefined;
  if (!sub) return res(401, { error: 'UNAUTHORIZED' });
  let body: { deviceId?: string };
  try { body = JSON.parse(event.body ?? '{}'); } catch { return res(400, { error: 'Invalid JSON' }); }
  if (!isValidDeviceId(body.deviceId)) return res(400, { error: 'deviceId required' });
  const deviceId = body.deviceId;

  const owner = await ownerSubOf(deviceId);
  if (owner !== sub) return res(409, { error: owner ? 'NOT_OWNER' : 'NOT_LINKED' });

  if (!(await consumeItem(sub, REBIRTH_ITEM, deviceId))) return res(402, { error: 'NO_ITEM' });
  try {
    const deleted = await resetPlayerRecords(deviceId);
    console.info('SHOP_REBIRTH', JSON.stringify({ sub, player_id: deviceId, deleted }));
    return res(200, { ok: true, deleted });
  } catch (e) {
    console.error('rebirth reset failed; refunding item', deviceId, e);
    await refundItem(sub, REBIRTH_ITEM).catch((e2) => console.error('refund failed', sub, e2));
    return res(500, { error: 'RESET_FAILED' });
  }
};
