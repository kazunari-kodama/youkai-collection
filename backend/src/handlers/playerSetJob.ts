import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded, isAdminRequest } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const VALID_JOBS = new Set(['onmyoji', 'kitoshi', 'miko', 'yojutsushi', 'yamabushi', 'jujutsushi']);

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; job?: string; faction?: string };
  try { body = JSON.parse(event.body ?? ''); }
  catch { return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { deviceId, job, faction } = body;
  if (!isValidDeviceId(deviceId) || !job) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing fields' }) };
  }
  if (!VALID_JOBS.has(job)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid job' }) };
  }

  // 職業の選び直しは輪廻の数珠で記録を消してから（POST /shop/rebirth）。管理者のデバッグ切り替えだけは通す
  const cur = await ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: '#job, #faction',
    ExpressionAttributeNames: { '#job': 'job', '#faction': 'faction' } }));
  const curJob = cur.Item?.job as string | undefined;
  if (curJob && curJob !== job && !(await isAdminRequest(event))) {
    return { statusCode: 409, headers: HEADERS, body: JSON.stringify({ error: 'JOB_LOCKED', job: curJob, faction: cur.Item?.faction }) };
  }

  const resolvedFaction = faction ?? (['onmyoji', 'kitoshi', 'miko'].includes(job) ? 'exorcist' : 'supernatural');

  await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression: 'SET #job = :j, #faction = :f, updated_at = :now',
    ExpressionAttributeNames: { '#job': 'job', '#faction': 'faction' },
    ExpressionAttributeValues: {
      ':j':   job,
      ':f':   resolvedFaction,
      ':now': new Date().toISOString(),
    },
  }));

  return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true }) };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
