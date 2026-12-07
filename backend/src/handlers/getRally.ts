import type { APIGatewayProxyHandler } from 'aws-lambda';
import { YOUKAI_TABLE, IMAGES_BASE_URL, toCameraUrl, toThumbUrl, scanAll } from '../lib/dynamodb';
import type { YokaiDBItem } from '../types/youkai';
import { isValidDeviceId } from '../lib/deviceId';
import { EVENT_BY_RALLY } from '../config/events';
import { finaleUnlocked } from '../lib/events/logic';
import { getPass, loadCollected } from '../lib/events/store';
import { guarded } from '../lib/ownerGuard';
import { memo } from '../lib/memo';

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
};

/**
 * GET /rally?key=&deviceId=  ラリーの妖怪一覧。
 * 催し（config/events.ts）のラリーは、解放した端末にだけ返す。
 * 結びの妖怪は、ほかの限定妖怪をすべて集めるまで一覧に出さない（集めたら座標なしで返し、フロントが現在地の近くに出す）。
 */
const _handler: APIGatewayProxyHandler = async (event) => {
  const key = event.queryStringParameters?.key;
  const deviceId = event.queryStringParameters?.deviceId;
  if (!key) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'key required' }) };
  }

  const def = EVENT_BY_RALLY[key];
  if (def?.paid && !(isValidDeviceId(deviceId) && await getPass(deviceId, def.id))) {
    return { statusCode: 402, headers: HEADERS, body: JSON.stringify({ error: 'PASS_REQUIRED', event_id: def.id }) };
  }

  // ラリーの妖怪は全員同じなので1分だけ使い回す（端末ごとの絞り込みはこのあと）
  const scanned = await memo(`rally:${key}`, 60_000, () => scanAll<YokaiDBItem>({
    TableName: YOUKAI_TABLE,
    FilterExpression: 'rally_key = :k',
    ExpressionAttributeValues: { ':k': key },
    ProjectionExpression: 'yokai_id, #n, latitude, longitude, images, image_types, rally_key, #rq',
    ExpressionAttributeNames: { '#n': 'name', '#rq': 'require_qr' },
  }));

  if (!scanned.length) {
    return { statusCode: 404, headers: HEADERS, body: JSON.stringify({ error: 'Invalid rally key' }) };
  }

  let items = scanned;
  let finalePending = false;
  if (def?.finaleYokaiId && isValidDeviceId(deviceId)) {
    const collected = await loadCollected(deviceId, def);
    const unlocked = finaleUnlocked(def, scanned.map((i) => i.yokai_id), collected);
    if (!unlocked) {
      items = scanned.filter((i) => i.yokai_id !== def.finaleYokaiId);
      finalePending = scanned.some((i) => i.yokai_id === def.finaleYokaiId);
    }
  }

  const yokai = items.map((item) => {
    const finale = item.yokai_id === def?.finaleYokaiId;
    return {
      id: item.yokai_id,
      name: item.name,
      lat: finale ? null : item.latitude,
      lon: finale ? null : item.longitude,
      thumb_url: toThumbUrl(item.images, IMAGES_BASE_URL),
      camera_url: toCameraUrl(item.images, IMAGES_BASE_URL),
      rally_key: item.rally_key,
      ...(item.require_qr ? { require_qr: true } : {}),
      ...(finale ? { finale: true } : {}),
    };
  });

  return {
    statusCode: 200,
    headers: HEADERS,
    body: JSON.stringify({
      key, yokai,
      ...(def ? { event: { id: def.id, title: def.title, finale_pending: finalePending } } : {}),
    }),
  };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
