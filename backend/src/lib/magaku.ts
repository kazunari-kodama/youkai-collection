/**
 * 禍工（まがく）の読み書き。
 *  - youkai-magaku       : 県ごとの禍工のいまの姿（pref × 1行）。gen は出現の回数（復活するたびに +1）
 *  - youkai-magaku-hits  : 1体（pref#gen）ごとの、端末の削った量
 *
 * 出現・復活は読むときに済ませる（定期実行は使わない）。同時に読まれても gen の条件付き書き込みで1回だけ進む。
 */
import { PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from './dynamodb';
import { distanceMeters } from './distance';
import { MAGAKU, MAGAKU_PREFS, MAGAKU_TYPES, MAGAKU_TYPE_BY_ID, type MagakuDebuff, type PrefDef } from '../config/magaku';

export const MAGAKU_TABLE = process.env.MAGAKU_TABLE!;
export const MAGAKU_HITS_TABLE = process.env.MAGAKU_HITS_TABLE!;

export interface MagakuState {
  pref:        string;
  gen:         number;
  type_id:     string;
  place:       string;
  lat:         number;
  lon:         number;
  hp:          number;
  max_hp:      number;
  spawned_at:  string;
  defeated_at?: string;
  respawn_at?:  string;
  last_hit_by?: string;
}

const isCondFail = (e: unknown) => (e as { name?: string }).name === 'ConditionalCheckFailedException';

/** 日本時間の日付（YYYY-MM-DD） */
export function jstDay(d = new Date()): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 中心から最大 r m 以内に散らす（面積で一様） */
export function jitter(lat: number, lon: number, r: number, rand: () => number = Math.random): { lat: number; lon: number } {
  const d = r * Math.sqrt(rand());
  const t = rand() * 2 * Math.PI;
  const dLat = (d * Math.cos(t)) / 111_320;
  const dLon = (d * Math.sin(t)) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return { lat: Number((lat + dLat).toFixed(6)), lon: Number((lon + dLon).toFixed(6)) };
}

/** 新しく現れる禍工の姿を決める。前と同じ禍工は避ける */
export function rollSpawn(pref: PrefDef, prevType: string | undefined, rand: () => number = Math.random) {
  const pool = MAGAKU_TYPES.filter((t) => t.id !== prevType);
  const type = pool[Math.floor(rand() * pool.length)];
  const point = pref.points[Math.floor(rand() * pref.points.length)];
  return { type_id: type.id, place: point.name, ...jitter(point.lat, point.lon, MAGAKU.JITTER_M, rand) };
}

/** いま退治できる状態か */
export const isActive = (s: MagakuState) => !s.defeated_at && s.hp > 0;

let cache: { at: number; states: MagakuState[] } | null = null;
const CACHE_MS = 20_000;

/** 全県の禍工を読む。まだ出ていない県・復活の時刻を過ぎた県は、ここで出現させる */
export async function loadMagaku(opts: { fresh?: boolean } = {}): Promise<MagakuState[]> {
  if (!opts.fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.states;
  const items: MagakuState[] = [];
  let key: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(new ScanCommand({ TableName: MAGAKU_TABLE, ExclusiveStartKey: key }));
    items.push(...((r.Items ?? []) as MagakuState[]));
    key = r.LastEvaluatedKey;
  } while (key);

  const byPref = new Map(items.map((s) => [s.pref, s]));
  let raced = false;
  const now = new Date();
  const nowIso = now.toISOString();
  for (const pref of MAGAKU_PREFS) {
    const cur = byPref.get(pref.code);
    if (cur && !(cur.defeated_at && cur.respawn_at && cur.respawn_at <= nowIso)) continue;
    const next: MagakuState = {
      pref: pref.code, gen: (cur?.gen ?? 0) + 1, ...rollSpawn(pref, cur?.type_id),
      hp: MAGAKU.MAX_HP, max_hp: MAGAKU.MAX_HP, spawned_at: nowIso,
    };
    try {
      await ddb.send(new PutCommand({
        TableName: MAGAKU_TABLE,
        Item: next,
        ConditionExpression: cur ? 'gen = :g' : 'attribute_not_exists(pref)',
        ...(cur ? { ExpressionAttributeValues: { ':g': cur.gen } } : {}),
      }));
      byPref.set(pref.code, next);
    } catch (e) {
      if (!isCondFail(e)) throw e;
      raced = true; // ほかの呼び出しが先に出現させた
    }
  }
  if (raced) {
    // 先に出現させた側の姿を読み直す（読み込み中の出現と重なったとき）
    const r = await ddb.send(new ScanCommand({ TableName: MAGAKU_TABLE }));
    for (const s of (r.Items ?? []) as MagakuState[]) byPref.set(s.pref, s);
  }
  const states = MAGAKU_PREFS.map((p) => byPref.get(p.code)).filter((s): s is MagakuState => !!s);
  cache = { at: Date.now(), states };
  return states;
}

/** 状態が変わったとき（一撃・退治）にキャッシュを差し替える */
export function patchCache(s: MagakuState): void {
  if (!cache) return;
  cache.states = cache.states.map((x) => (x.pref === s.pref ? s : x));
}

/** その地点を穢している禍工（範囲が重なれば一番近いもの） */
export function zoneAt(states: MagakuState[], lat: number, lon: number): { state: MagakuState; distance: number } | null {
  let best: { state: MagakuState; distance: number } | null = null;
  for (const s of states) {
    if (!isActive(s)) continue;
    const d = distanceMeters(lat, lon, s.lat, s.lon);
    if (d <= MAGAKU.RADIUS_M && (!best || d < best.distance)) best = { state: s, distance: d };
  }
  return best;
}

export function debuffOf(s: MagakuState): MagakuDebuff {
  return MAGAKU_TYPE_BY_ID[s.type_id]?.debuff ?? 'regen';
}

/**
 * 位置を受け取ったときに、穢れの効果をプロフィールに書く（範囲外なら消す）。
 * 術力の計算（lib/jutsuriyoku.ts）は位置を知らないので、ここに書いた値を見る。
 */
export async function recordMagakuZone(deviceId: string, lat: number, lon: number): Promise<{ state: MagakuState; distance: number } | null> {
  const zone = zoneAt(await loadMagaku(), lat, lon);
  if (zone) {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'SET magaku_debuff = :d, magaku_pref = :p, magaku_until = :u',
      ExpressionAttributeValues: {
        ':d': debuffOf(zone.state), ':p': zone.state.pref,
        ':u': new Date(Date.now() + MAGAKU.DEBUFF_TTL_MS).toISOString(),
      },
    }));
  } else {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'REMOVE magaku_debuff, magaku_pref, magaku_until',
      ConditionExpression: 'attribute_exists(magaku_debuff)',
    })).catch((e) => { if (!isCondFail(e)) throw e; });
  }
  return zone;
}

/** プロフィールに書かれた穢れの効果のうち、いま効いているもの */
export function activeDebuff(profile: { magaku_debuff?: string; magaku_until?: string }, now = Date.now()): MagakuDebuff | null {
  if (!profile.magaku_debuff || !profile.magaku_until) return null;
  if (Date.parse(profile.magaku_until) <= now) return null;
  return profile.magaku_debuff as MagakuDebuff;
}

/** 1日の回数を1つ使う。使い切っていれば false */
export async function reserveDailyHit(deviceId: string, today: string): Promise<{ ok: boolean; used: number }> {
  try {
    const r = await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'ADD magaku_day_hits :one',
      ConditionExpression: 'magaku_day = :d AND magaku_day_hits < :max',
      ExpressionAttributeValues: { ':one': 1, ':d': today, ':max': MAGAKU.DAILY_HITS },
      ReturnValues: 'ALL_NEW',
    }));
    return { ok: true, used: Number(r.Attributes?.magaku_day_hits ?? 1) };
  } catch (e) {
    if (!isCondFail(e)) throw e;
  }
  try {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'SET magaku_day = :d, magaku_day_hits = :one',
      ConditionExpression: 'attribute_not_exists(magaku_day) OR magaku_day <> :d',
      ExpressionAttributeValues: { ':one': 1, ':d': today },
    }));
    return { ok: true, used: 1 };
  } catch (e) {
    if (!isCondFail(e)) throw e;
    return { ok: false, used: MAGAKU.DAILY_HITS };
  }
}

/** 一撃が通らなかったときに、使った回数と術力を戻す */
export async function refundHit(deviceId: string, jutsu: number): Promise<void> {
  await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    UpdateExpression: 'ADD magaku_day_hits :m, jutsuriyoku :j',
    ExpressionAttributeValues: { ':m': -1, ':j': jutsu },
  }));
}
