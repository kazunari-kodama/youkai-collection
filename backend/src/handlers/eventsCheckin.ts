/**
 * POST /events/checkin { deviceId, event_id, spot_id, lat, lng }  催しの立ち寄り所に立ったことを記録する。
 * 位置はサーバーで確かめる。初めての立ち寄りなら、フロントはその場所の場面を再生する。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { isValidDeviceId } from '../lib/deviceId';
import { EVENT_BY_ID } from '../config/events';
import { checkSpot, isPlayable } from '../lib/events/logic';
import { addVisited, getPass, playsAnytime } from '../lib/events/store';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; event_id?: string; spot_id?: string; lat?: number; lng?: number };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }

  const { deviceId, lat, lng } = body;
  if (!isValidDeviceId(deviceId) || typeof lat !== 'number' || typeof lng !== 'number') {
    return res(400, { error: 'Missing fields' });
  }
  const def = body.event_id ? EVENT_BY_ID[body.event_id] : undefined;
  const spot = def?.spots.find((s) => s.id === body.spot_id);
  if (!def || !spot) return res(404, { error: 'Unknown spot' });

  const pass = await getPass(deviceId, def.id);
  if (!pass) return res(402, { error: 'PASS_REQUIRED' });
  if (!isPlayable(def, await playsAnytime(def, deviceId, pass))) return res(403, { error: 'EVENT_CLOSED' });

  const near = checkSpot(spot, lat, lng);
  if (!near.ok) return res(403, { error: 'Too far', distance: near.distance });

  const first = await addVisited(deviceId, def.id, spot.id);
  return res(200, { ok: true, first, spot_id: spot.id, scene: spot.scene ?? null });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
