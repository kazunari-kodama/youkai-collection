/**
 * GET /scraps?deviceId=&minLat=&maxLat=&minLng=&maxLng=
 * 地図に散らばる「紙切れ」（学術モードの伝承データ）の位置を返す。
 * 中身（名前・伝承）は返さない。開いたものだけ opened: true を付ける。
 * 学術モードの値打ちを守るため、開いても見せるのは名前・場所・書き出しまで（scrapsOpen）。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { loadCore } from '../lib/errands';
import { guarded } from '../lib/ownerGuard';
import { SCRAPS_TABLE, SCRAP_COST, SCRAPS_PER_VIEW } from '../lib/scraps';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  const q = event.queryStringParameters ?? {};
  const deviceId = q.deviceId;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const [minLat, maxLat, minLng, maxLng] = [q.minLat, q.maxLat, q.minLng, q.maxLng].map(Number);
  if (![minLat, maxLat, minLng, maxLng].every(Number.isFinite) || minLat > maxLat || minLng > maxLng) {
    return res(400, { error: 'bbox required' });
  }
  // 広すぎる範囲（県をまたぐほど）は返さない。画面側はズームしたときだけ読む
  if (maxLat - minLat > 1.5 || maxLng - minLng > 2) return res(200, { scraps: [], cost: SCRAP_COST, too_wide: true });

  const [core, opened] = await Promise.all([
    loadCore(),
    ddb.send(new QueryCommand({
      TableName: SCRAPS_TABLE,
      KeyConditionExpression: 'deviceId = :d',
      ExpressionAttributeValues: { ':d': deviceId },
      ProjectionExpression: 'core_id',
    })),
  ]);
  const openedIds = new Set((opened.Items ?? []).map((i) => i.core_id as string));
  const scraps = core
    .filter((c) => c.latitude >= minLat && c.latitude <= maxLat && c.longitude >= minLng && c.longitude <= maxLng)
    .slice(0, SCRAPS_PER_VIEW)
    .map((c) => ({ id: c.yokai_id, lat: c.latitude, lon: c.longitude, ...(openedIds.has(c.yokai_id) ? { opened: true } : {}) }));

  return res(200, { scraps, cost: SCRAP_COST });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
