import { randomUUID } from 'crypto';
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE, YAMABUSHI_STONES_TABLE } from '../lib/dynamodb';
import { deductJutsu } from '../lib/jutsuriyoku';
import { JUTSU_COST } from '../types/skill';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { withSkillRank } from '../lib/skillRank';
import { isValidCoord } from '../lib/distance';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

interface PlaceStoneRequest {
  deviceId: string;
  userLat:  number;
  userLon:  number;
  message?: string;
}

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: PlaceStoneRequest;
  try { body = JSON.parse(event.body ?? ''); }
  catch { return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { deviceId, userLat, userLon, message } = body;
  if (!isValidDeviceId(deviceId) || !isValidCoord(userLat, userLon)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing fields' }) };
  }
  if (message != null && (typeof message !== 'string' || message.length > 50)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Message must be 50 chars or less' }) };
  }

  const profileRes = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    ProjectionExpression: '#j',
    ExpressionAttributeNames: { '#j': 'job' },
  }));
  if (profileRes.Item?.job !== 'yamabushi') {
    return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Yamabushi only' }) };
  }

  const jutsu = await deductJutsu(deviceId, JUTSU_COST.skill_yamabushi_stone, !!(body as unknown as { debug?: boolean }).debug);
  if (!jutsu.ok) {
    return { statusCode: 402, headers: HEADERS, body: JSON.stringify({
      error: 'Insufficient jutsuriyoku', current: jutsu.current, required: JUTSU_COST.skill_yamabushi_stone, max: jutsu.max,
    })};
  }

  const stoneId  = randomUUID();
  const placedAt = new Date().toISOString();

  const item: Record<string, unknown> = { deviceId, stone_id: stoneId, lat: userLat, lon: userLon, placed_at: placedAt };
  if (message) item.message = message;

  await ddb.send(new PutCommand({ TableName: YAMABUSHI_STONES_TABLE, Item: item }));

  return {
    statusCode: 200,
    headers: HEADERS,
    body: JSON.stringify({
      success: true, stone_id: stoneId, lat: userLat, lon: userLon,
      jutsuriyoku: jutsu.current, jutsuriyoku_max: jutsu.max,
    }),
  };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(withSkillRank('yamabushi_stone', _handler));
