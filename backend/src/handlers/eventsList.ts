/**
 * GET /events?deviceId=  いま案内している催しと、この端末の解放・進み具合を返す。
 * 案内前（visibleFrom より前）の催しは、テスト端末と、共用コードの anytime で解放した端末にだけ見せる。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { isValidDeviceId } from '../lib/deviceId';
import { EVENTS, eventPhase } from '../config/events';
import { finaleUnlocked, formatCode, isPlayable, isPurchasable } from '../lib/events/logic';
import { loadEventProgress, loadEventYokaiIds, loadPasses, playsAnytime } from '../lib/events/store';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

const _handler: APIGatewayProxyHandler = async (event) => {
  const deviceId = event.queryStringParameters?.deviceId;
  if (!isValidDeviceId(deviceId)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'deviceId required' }) };
  }

  const passes = await loadPasses(deviceId);
  const now = new Date();
  const out = [];
  for (const def of EVENTS) {
    const pass = passes.get(def.id);
    const tester = await playsAnytime(def, deviceId, pass);
    const phase = eventPhase(def, now);
    if (phase === 'hidden' && !tester) continue;

    const prog = await loadEventProgress(deviceId, def, pass);
    const ids = pass ? await loadEventYokaiIds(def) : [];
    out.push({
      id: def.id,
      title: def.title,
      subtitle: def.subtitle ?? null,
      place: def.place,
      rally_key: def.rallyKey,
      paid: def.paid,
      price_label: def.priceYen ? `${def.priceYen.toLocaleString('ja-JP')}円` : null,
      phase,
      starts_at: def.startsAt,
      ends_at: def.endsAt,
      tester,
      owned: !!pass,
      purchasable: !pass && isPurchasable(def, tester, now),
      playable: isPlayable(def, tester, now),
      code: pass?.code ? formatCode(pass.code) : null,
      open_scene: def.openScene ?? null,
      area: def.area,
      spots: def.spots.map((s) => ({
        id: s.id, name: s.name, note: s.note ?? null, lat: s.lat, lon: s.lon, radius: s.radius,
        visited: prog.visited.includes(s.id),
      })),
      progress: {
        collected: prog.collected.filter((id) => id !== def.finaleYokaiId).length,
        total: prog.total,
        finale_unlocked: pass ? finaleUnlocked(def, ids, prog.collected) : false,
        complete: !!def.finaleYokaiId && prog.collected.includes(def.finaleYokaiId),
      },
    });
  }
  return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ events: out }) };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
