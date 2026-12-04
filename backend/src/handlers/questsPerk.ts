/**
 * POST /quests/perk { deviceId, quest_id }  現地の特典を「使用済み」にする。
 * 店の人に券を見せ、その場で押してもらう。報告済みの依頼で、特典があり、まだ使っていないときだけ通る。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { QUEST_BY_ID } from '../config/quests';
import { QUEST_PROGRESS_TABLE } from '../lib/quests/store';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; quest_id?: string };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId, quest_id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const def = quest_id ? QUEST_BY_ID[quest_id] : undefined;
  if (!def?.rewards.perk) return res(404, { error: 'NO_PERK' });

  const now = new Date().toISOString();
  try {
    await ddb.send(new UpdateCommand({
      TableName: QUEST_PROGRESS_TABLE,
      Key: { deviceId, quest_id: def.id },
      UpdateExpression: 'SET perk_used_at = :now',
      ConditionExpression: '#s = :done AND attribute_not_exists(perk_used_at)',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':done': 'done', ':now': now },
    }));
  } catch (e) {
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return res(409, { error: 'NOT_AVAILABLE' });
    throw e;
  }
  return res(200, { ok: true, quest_id: def.id, perk_used_at: now });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
