import type { APIGatewayProxyHandler } from 'aws-lambda';
import { addWalkedDistance } from '../lib/jutsuriyoku';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; meters?: number };
  try { body = JSON.parse(event.body ?? '{}'); }
  catch { return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { deviceId, meters } = body;
  if (!isValidDeviceId(deviceId) || !meters || meters <= 0) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing fields' }) };
  }

  await addWalkedDistance(deviceId, Math.min(meters, 500));
  return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ success: true }) };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
