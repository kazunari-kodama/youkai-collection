/**
 * GET /magaku?deviceId=[&lat=&lng=]
 * 全県の禍工（まがく）と、この端末の今日の退治の回数を返す。
 * lat/lng があれば、その地点の穢れをプロフィールに書き、zone として返す。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { DEBUFF_LABEL, MAGAKU, MAGAKU_PREF_BY_CODE, MAGAKU_TYPE_BY_ID } from '../config/magaku';
import { debuffOf, isActive, jstDay, loadMagaku, recordMagakuZone, type MagakuState } from '../lib/magaku';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

export function toView(s: MagakuState) {
  const t = MAGAKU_TYPE_BY_ID[s.type_id];
  const d = debuffOf(s);
  return {
    pref: s.pref, pref_name: MAGAKU_PREF_BY_CODE[s.pref]?.name ?? '', gen: s.gen,
    type_id: s.type_id, name: t?.name ?? '禍工', kana: t?.kana ?? '', theme: t?.theme ?? '', lore: t?.lore ?? '',
    debuff: d, debuff_label: DEBUFF_LABEL[d],
    place: s.place, lat: s.lat, lon: s.lon,
    hp: Math.max(0, s.hp), max_hp: s.max_hp,
    active: isActive(s), defeated_at: s.defeated_at ?? null, respawn_at: s.respawn_at ?? null,
  };
}

const _handler: APIGatewayProxyHandler = async (event) => {
  const q = event.queryStringParameters ?? {};
  const deviceId = q.deviceId;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const lat = Number(q.lat);
  const lng = Number(q.lng);
  const hasPos = q.lat != null && q.lng != null && Number.isFinite(lat) && Number.isFinite(lng);

  const [states, prof, zone] = await Promise.all([
    loadMagaku(),
    ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'magaku_day, magaku_day_hits' })),
    hasPos ? recordMagakuZone(deviceId, lat, lng) : Promise.resolve(null),
  ]);
  const usedToday = prof.Item?.magaku_day === jstDay() ? Number(prof.Item?.magaku_day_hits ?? 0) : 0;

  return res(200, {
    magaku: states.map(toView),
    zone: zone ? { pref: zone.state.pref, distance: Math.round(zone.distance) } : null,
    rules: {
      radius_m: MAGAKU.RADIUS_M, cost: MAGAKU.ATTACK_COST, daily_hits: MAGAKU.DAILY_HITS,
      near_m: MAGAKU.NEAR_M, near_damage: MAGAKU.NEAR_DAMAGE, respawn_days: MAGAKU.RESPAWN_DAYS,
    },
    hits_today: usedToday,
  });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
