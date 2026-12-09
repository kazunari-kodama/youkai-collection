/**
 * PUT /player/gogyo — 魂の気（五行）を決める。docs/gogyo.md
 *   - はじめて決めるときは無料
 *   - 決め直すときは「還り札」（rebirth_charms）を1枚使う。無ければ 402
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { isGogyo, REBIRTH_CHARM_ATTR } from '../config/gogyo';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });
const isCondFail = (e: unknown) => (e as { name?: string }).name === 'ConditionalCheckFailedException';

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; gogyo?: string };
  try { body = JSON.parse(event.body ?? ''); }
  catch { return res(400, { error: 'Invalid JSON' }); }

  const { deviceId, gogyo } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'Missing fields' });
  if (!isGogyo(gogyo)) return res(400, { error: 'Invalid gogyo' });
  const now = new Date().toISOString();

  // はじめて決める
  try {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      UpdateExpression: 'SET gogyo = :g, gogyo_at = :now, updated_at = :now',
      ConditionExpression: 'attribute_not_exists(gogyo)',
      ExpressionAttributeValues: { ':g': gogyo, ':now': now },
    }));
    return res(200, { ok: true, gogyo, first: true });
  } catch (e) {
    if (!isCondFail(e)) throw e;
  }

  // 決め直す（還り札を1枚使う）
  try {
    const r = await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      UpdateExpression: 'SET gogyo = :g, gogyo_at = :now, updated_at = :now ADD #c :minus',
      ConditionExpression: '#c >= :one',
      ExpressionAttributeNames: { '#c': REBIRTH_CHARM_ATTR },
      ExpressionAttributeValues: { ':g': gogyo, ':now': now, ':minus': -1, ':one': 1 },
      ReturnValues: 'ALL_NEW',
    }));
    return res(200, { ok: true, gogyo, first: false, rebirth_charms: Number(r.Attributes?.[REBIRTH_CHARM_ATTR] ?? 0) });
  } catch (e) {
    if (isCondFail(e)) return res(402, { error: 'NO_CHARM' });
    throw e;
  }
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
