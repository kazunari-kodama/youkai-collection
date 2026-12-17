/**
 * POST /magaku/attack { deviceId, pref, lat, lng, faction?, job? }
 * 禍工（まがく）に退治の一撃を入れる。穢れの範囲（半径35km）の中ならどこからでも。
 *  - 術力 ATTACK_COST を使う（穢れ cost の中では 1.5 倍）。1人1日 DAILY_HITS 回まで
 *  - 禍工の NEAR_M 以内なら NEAR_DAMAGE、それより遠ければ 1 だけ穢れ値を削る
 *  - 穢れ値が 0 になった一撃がとどめ。関わった全員に経験値、とどめと一番多く削った人に称号
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { distanceMeters } from '../lib/distance';
import { guarded } from '../lib/ownerGuard';
import { deductJutsu } from '../lib/jutsuriyoku';
import { computeRank } from '../lib/rank';
import { RANK_ORDER } from '../types/skill';
import { MAGAKU } from '../config/magaku';
import {
  MAGAKU_HITS_TABLE, MAGAKU_TABLE, isActive, jstDay, loadMagaku, patchCache, recordMagakuZone, refundHit,
  reserveDailyHit, type MagakuState,
} from '../lib/magaku';
import { toView } from './magakuList';
import { applyGogyoExp, gogyoBonus } from '../config/gogyo';
import { MAGAKU_GOGYO } from '../config/gogyoYokai';
import { grantHaku, magakuHaku } from '../lib/haku';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });
const isCondFail = (e: unknown) => (e as { name?: string }).name === 'ConditionalCheckFailedException';

/** 経験値（と称号）を足し、ランクを計算し直す。ランクは下げない */
async function grant(deviceId: string, exp: number, titles: string[] = []): Promise<{ rank?: string; rankUp: boolean }> {
  const upd = await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    UpdateExpression: `ADD exp :g${titles.length ? ', titles :ts' : ''}`,
    ExpressionAttributeValues: { ':g': exp, ...(titles.length ? { ':ts': new Set(titles) } : {}) },
    ReturnValues: 'ALL_NEW',
  }));
  const oldRank = (upd.Attributes?.rank as string | undefined) ?? 'C';
  const byExp = computeRank(Number(upd.Attributes?.exp ?? 0));
  const rank = (RANK_ORDER[byExp] ?? 0) > (RANK_ORDER[oldRank] ?? 0) ? byExp : oldRank;
  if (rank === oldRank) return { rank, rankUp: false };
  await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    UpdateExpression: 'SET #r = :r', ExpressionAttributeNames: { '#r': 'rank' }, ExpressionAttributeValues: { ':r': rank },
  }));
  return { rank, rankUp: true };
}

/** 退治されたあと：関わった全員に経験値と魄（削った分に応じて）、とどめと一番多く削った人に称号 */
async function settle(s: MagakuState, lastHitBy: string, debug: boolean): Promise<{ contributors: number; top: string | null; myHaku?: number }> {
  const hits: { deviceId: string; damage: number }[] = [];
  let key: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(new QueryCommand({
      TableName: MAGAKU_HITS_TABLE,
      KeyConditionExpression: 'boss = :b',
      ExpressionAttributeValues: { ':b': `${s.pref}#${s.gen}` },
      ExclusiveStartKey: key,
    }));
    hits.push(...((r.Items ?? []) as { deviceId: string; damage: number }[]));
    key = r.LastEvaluatedKey;
  } while (key);
  const top = hits.reduce<{ deviceId: string; damage: number } | null>((a, h) => (!a || h.damage > a.damage ? h : a), null);
  await Promise.all(hits.map((h) => {
    const titles = [
      ...(h.deviceId === lastHitBy ? [MAGAKU.TITLE_LAST_HIT] : []),
      ...(top && h.deviceId === top.deviceId ? [MAGAKU.TITLE_TOP] : []),
    ];
    return grant(h.deviceId, MAGAKU.DEFEAT_EXP, titles).catch((e) => console.error('settle grant failed', h.deviceId, e));
  }));
  // 魄（docs/haku.md §4-1）。デバッグの一撃でとどめを刺したときは配らない
  let myHaku: number | undefined;
  if (!debug) {
    await Promise.all(hits.map(async (h) => {
      const r = await grantHaku({
        deviceId: h.deviceId, amount: magakuHaku(Number(h.damage) || 0), reason: 'magaku',
        key: `magaku#${s.pref}#${s.gen}#${h.deviceId}`, detail: { pref: s.pref, gen: s.gen, damage: Number(h.damage) || 0 },
      });
      if (h.deviceId === lastHitBy && r.granted) myHaku = r.amount;
    }));
  }
  return { contributors: hits.length, top: top?.deviceId ?? null, myHaku };
}

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; pref?: string; lat?: number; lng?: number; faction?: string; job?: string; debug?: boolean };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId, pref, lat, lng } = body;
  if (!isValidDeviceId(deviceId) || typeof pref !== 'string' || typeof lat !== 'number' || typeof lng !== 'number') {
    return res(400, { error: 'Missing fields' });
  }

  const s = (await loadMagaku({ fresh: true })).find((x) => x.pref === pref);
  if (!s) return res(404, { error: 'NOT_FOUND' });
  if (!isActive(s)) return res(409, { error: 'DEFEATED', magaku: toView(s) });
  const distance = distanceMeters(lat, lng, s.lat, s.lon);
  if (distance > MAGAKU.RADIUS_M) return res(403, { error: 'OUT_OF_RANGE', distance: Math.round(distance) });

  // 穢れの効果を先に書いておく（術力の消費 1.5 倍がこの一撃から効く）
  await recordMagakuZone(deviceId, lat, lng).catch((e) => console.error('magaku zone failed', e));

  const today = jstDay();
  const slot = await reserveDailyHit(deviceId, today);
  if (!slot.ok) return res(429, { error: 'DAILY_LIMIT', daily_hits: MAGAKU.DAILY_HITS });

  const j = await deductJutsu(deviceId, MAGAKU.ATTACK_COST, body.debug === true);
  if (!j.ok) {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'ADD magaku_day_hits :m', ExpressionAttributeValues: { ':m': -1 },
    }));
    return res(402, { error: 'NOT_ENOUGH_JUTSU', current: j.current, max: j.max });
  }
  const spent = j.curse_triggered ? 0 : MAGAKU.ATTACK_COST;

  const near = distance <= MAGAKU.NEAR_M;
  const damage = near ? MAGAKU.NEAR_DAMAGE : 1;
  const now = new Date().toISOString();

  let after: MagakuState;
  try {
    const r = await ddb.send(new UpdateCommand({
      TableName: MAGAKU_TABLE, Key: { pref },
      UpdateExpression: 'ADD hp :neg SET last_hit_at = :now',
      ConditionExpression: 'gen = :g AND hp > :zero AND attribute_not_exists(defeated_at)',
      ExpressionAttributeValues: { ':neg': -damage, ':now': now, ':g': s.gen, ':zero': 0 },
      ReturnValues: 'ALL_NEW',
    }));
    after = r.Attributes as MagakuState;
  } catch (e) {
    if (!isCondFail(e)) throw e;
    // 一足先に、ほかの人がとどめを刺した
    await refundHit(deviceId, spent);
    const latest = (await loadMagaku({ fresh: true })).find((x) => x.pref === pref);
    return res(409, { error: 'DEFEATED', magaku: latest ? toView(latest) : null });
  }

  // この端末の削った量
  await ddb.send(new UpdateCommand({
    TableName: MAGAKU_HITS_TABLE, Key: { boss: `${pref}#${s.gen}`, deviceId },
    UpdateExpression: 'ADD damage :d, hits :one SET last_at = :now, faction = :f',
    ExpressionAttributeValues: { ':d': damage, ':one': 1, ':now': now, ':f': body.faction === 'supernatural' ? 'supernatural' : 'exorcist' },
  }));

  // とどめ：穢れ値が 0 以下になった一撃。退治の時刻と復活の時刻を書く（1回だけ）
  let defeated = false;
  let settled: { contributors: number; top: string | null; myHaku?: number } | null = null;
  if (after.hp <= 0) {
    const respawnAt = new Date(Date.now() + MAGAKU.RESPAWN_DAYS * 86_400_000).toISOString();
    try {
      const r = await ddb.send(new UpdateCommand({
        TableName: MAGAKU_TABLE, Key: { pref },
        UpdateExpression: 'SET defeated_at = :now, respawn_at = :r, last_hit_by = :d',
        ConditionExpression: 'gen = :g AND attribute_not_exists(defeated_at)',
        ExpressionAttributeValues: { ':now': now, ':r': respawnAt, ':d': deviceId, ':g': s.gen },
        ReturnValues: 'ALL_NEW',
      }));
      after = r.Attributes as MagakuState;
      defeated = true;
    } catch (e) {
      if (!isCondFail(e)) throw e;
    }
  }
  patchCache(after);

  // 魂の気が禍工の気に勝つ（または禍工の気に生まれる）なら、一撃の経験値を上乗せ
  const prof = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    ProjectionExpression: 'gogyo, #j', ExpressionAttributeNames: { '#j': 'job' },
  })).catch(() => null);
  const gb = gogyoBonus(prof?.Item?.gogyo, MAGAKU_GOGYO[s.type_id], prof?.Item?.job as string | undefined);
  const hitExp = applyGogyoExp(damage * MAGAKU.EXP_PER_DAMAGE, gb);
  const mine = await grant(deviceId, hitExp);
  if (defeated) settled = await settle(after, deviceId, body.debug === true);

  return res(200, {
    ok: true, damage, near, distance: Math.round(distance),
    magaku: toView(after),
    defeated,
    ...(settled ? { contributors: settled.contributors, top: settled.top === deviceId, last_hit: true } : {}),
    ...(settled?.myHaku ? { haku_gained: settled.myHaku } : {}),
    jutsu: { current: j.current, max: j.max }, ...(j.curse_triggered ? { curse_triggered: true } : {}),
    hits_today: slot.used, daily_hits: MAGAKU.DAILY_HITS,
    exp_gained: hitExp + (defeated ? MAGAKU.DEFEAT_EXP : 0), gogyo_bonus: gb ?? undefined,
    rank: mine.rank, rank_up: mine.rankUp,
  });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
