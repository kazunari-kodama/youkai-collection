/**
 * POST /debug/jutsu-refill { deviceId }   術力を最大まで回復する（管理者のデバッグ用）
 *
 * Cognito 認証が必須で、yc_admin グループの人だけが使える。画面のデバッグモード（yc_admin だけに出る）で
 * 術力の霊玉を押したときに呼ばれる。連携した記録なら持ち主のログインも必要（ownerGuard）。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { maxJutsu } from '../lib/jutsuriyoku';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  const groups = String(event.requestContext.authorizer?.claims?.['cognito:groups'] ?? '');
  if (!/(^|[,\s\[])yc_admin([,\s\]]|$)/.test(groups)) return res(403, { error: 'ADMIN_ONLY' });

  let body: { deviceId?: string };
  try { body = JSON.parse(event.body ?? '{}'); } catch { return res(400, { error: 'Invalid JSON' }); }
  if (!isValidDeviceId(body.deviceId)) return res(400, { error: 'deviceId required' });
  const deviceId = body.deviceId;

  const prof = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    ProjectionExpression: '#r, distance_walked_m', ExpressionAttributeNames: { '#r': 'rank' },
  }));
  const max = maxJutsu((prof.Item?.rank as string | undefined) ?? 'C');
  const dist = (prof.Item?.distance_walked_m as number | undefined) ?? 0;
  await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    UpdateExpression: 'SET jutsuriyoku = :v, jutsu_updated_at = :now, distance_at_last_jutsu_update = :d',
    ExpressionAttributeValues: { ':v': max, ':now': new Date().toISOString(), ':d': dist },
  }));
  return res(200, { ok: true, jutsuriyoku: max, jutsuriyoku_max: max });
};

export const handler = guarded(_handler);
