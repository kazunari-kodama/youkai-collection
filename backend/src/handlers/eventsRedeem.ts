/**
 * POST /events/redeem { deviceId, code }  引換コードで催しを解放する。
 * 受付で売るコード（冊子・チケットに印字）、決済のときに出す復元コード、何台でも使える共用コード（試遊など）を受け付ける。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { isValidDeviceId } from '../lib/deviceId';
import { isPurchasable, normalizeCode } from '../lib/events/logic';
import { deviceIsTester, redeemCode } from '../lib/events/store';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const STATUS = { NOT_FOUND: 404, CLOSED: 403, TRANSFER_LIMIT: 409, RETRY: 409, USED_UP: 409, EXPIRED: 410 } as const;

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; code?: string };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }

  const { deviceId } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const code = normalizeCode(body.code);
  if (!code) return res(404, { error: 'NOT_FOUND' });

  const r = await redeemCode(deviceId, code, async (def, anytime) => isPurchasable(def, anytime || await deviceIsTester(def, deviceId)));
  if (!r.ok) return res(STATUS[r.error], { error: r.error });
  return res(200, { ok: true, event_id: r.eventId, transferred: r.transferred });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
