import type { APIGatewayProxyHandler } from 'aws-lambda';
import { addWalkedDistance } from '../lib/jutsuriyoku';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { recordDailyEvent } from '../lib/quests/dailyStore';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; meters?: number };
  try { body = JSON.parse(event.body ?? '{}'); }
  catch { return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const { deviceId, meters } = body;
  if (!isValidDeviceId(deviceId) || !meters || meters <= 0) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing fields' }) };
  }

  const m = Math.min(meters, 500);
  await addWalkedDistance(deviceId, m);
  // 今日のおつとめ（歩く）。失敗しても歩行の記録は成功のまま
  const dailyDone = await recordDailyEvent(deviceId, { type: 'walk', meters: m })
    .catch((e) => { console.error('daily progress failed', e); return [] as string[]; });
  return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ success: true, ...(dailyDone.length ? { daily_done: dailyDone } : {}) }) };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
