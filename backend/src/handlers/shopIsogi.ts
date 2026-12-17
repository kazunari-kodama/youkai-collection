/**
 * POST /shop/isogi { deviceId, youkaiId }   急ぎ札を1つ使い、その妖怪の試し間隔を消す（Cognito 認証。docs/shop.md §2-7）
 *
 * 記録はログインしたアカウントに連携済みでなければならない（他人の記録に使わせないため）。
 * 待ちがない妖怪には使わせない（札が無駄にならないように）。
 * 札を先に減らし、間隔を消せなかったら札を戻す。
 * 200 { ok, youkaiId }／402 札を持っていない／409 連携されていない・待っていない
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, CAPTURES_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { ownerSubOf } from '../lib/haku';
import { consumeItem, refundItem } from '../lib/shop';
import { tryWaitMs } from '../lib/tryCooldown';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });
export const ISOGI_ITEM = 'isogi_fuda';

export const handler: APIGatewayProxyHandler = async (event) => {
  const sub = event.requestContext.authorizer?.claims?.sub as string | undefined;
  if (!sub) return res(401, { error: 'UNAUTHORIZED' });
  let body: { deviceId?: string; youkaiId?: string };
  try { body = JSON.parse(event.body ?? '{}'); } catch { return res(400, { error: 'Invalid JSON' }); }
  if (!isValidDeviceId(body.deviceId)) return res(400, { error: 'deviceId required' });
  const youkaiId = typeof body.youkaiId === 'string' ? body.youkaiId : '';
  if (!youkaiId || youkaiId.length > 128) return res(400, { error: 'youkaiId required' });
  const deviceId = body.deviceId;

  const owner = await ownerSubOf(deviceId);
  if (owner !== sub) return res(409, { error: owner ? 'NOT_OWNER' : 'NOT_LINKED' });

  const cur = await ddb.send(new GetCommand({ TableName: CAPTURES_TABLE, Key: { deviceId, youkaiId } }));
  if (tryWaitMs(cur.Item) <= 0) return res(409, { error: 'NOT_WAITING' });

  if (!(await consumeItem(sub, ISOGI_ITEM, deviceId))) return res(402, { error: 'NO_ITEM' });
  try {
    await ddb.send(new UpdateCommand({
      TableName: CAPTURES_TABLE, Key: { deviceId, youkaiId },
      UpdateExpression: 'REMOVE next_try_at',
      ConditionExpression: 'actionType = :p AND attribute_exists(next_try_at)',
      ExpressionAttributeValues: { ':p': 'in_progress' },
    }));
  } catch (e) {
    await refundItem(sub, ISOGI_ITEM).catch((e2) => console.error('isogi refund failed', sub, e2));
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return res(409, { error: 'NOT_WAITING' });
    console.error('isogi clear failed', deviceId, youkaiId, e);
    return res(500, { error: 'CLEAR_FAILED' });
  }
  console.info('SHOP_ISOGI', JSON.stringify({ sub, player_id: deviceId, youkaiId }));
  return res(200, { ok: true, youkaiId });
};
