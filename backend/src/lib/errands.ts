/**
 * 使い（errands）の読み書きと、うわさ話づくり。
 *
 * youkai-errands テーブル: deviceId（HASH）× errand_id（RANGE）。
 *   status 'out'     … 出かけている（returns_at を過ぎたら受け取れる）
 *   status 'claimed' … 受け取り済み（result にうわさ話と経験値が入る）
 *
 * うわさ話の材料は学術モードの全国伝承データ（youkai_core、公開済み・創作妖怪を除く）。
 * 使いに出した妖怪の伝承地の近くから、まだ聞いていない話を1つ選ぶ。
 */
import { QueryCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, scanAll, CORE_TABLE, YOUKAI_TABLE, CAPTURES_TABLE, PLAYER_PROFILE_TABLE } from './dynamodb';
import { distanceMeters } from './distance';
import { HINT_RADIUS_KM, RUMOR_RADII_KM } from '../config/errands';

export const ERRANDS_TABLE = process.env.ERRANDS_TABLE!;

export interface RumorHint {
  /** まだ会っていない妖怪（名前は伏せる。画面では影として出す） */
  youkai_id: string;
  lat: number;
  lon: number;
  prefecture?: string;
}

export interface Rumor {
  core_id: string;
  name: string;
  /** 伝承地（raw_content の「場所:」行。無ければ空） */
  place: string;
  /** 伝承の要約（notes の先頭の [カテゴリ] を除いたもの） */
  summary: string;
  category?: string;
  hint?: RumorHint;
}

export interface ErrandRecord {
  deviceId: string;
  errand_id: string;
  youkai_id: string;
  youkai_name: string;
  hours: number;
  started_at: string;
  returns_at: string;
  status: 'out' | 'claimed';
  claimed_at?: string;
  result?: { exp: number; rumor: Rumor | null };
}

export async function loadErrands(deviceId: string): Promise<ErrandRecord[]> {
  const out: ErrandRecord[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(new QueryCommand({
      TableName: ERRANDS_TABLE,
      KeyConditionExpression: 'deviceId = :d',
      ExpressionAttributeValues: { ':d': deviceId },
      ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
    }));
    out.push(...((res.Items ?? []) as ErrandRecord[]));
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  return out;
}

/** 日本時間の日付（YYYY-MM-DD）。1日の経験値の上限を数える単位 */
export function jstDay(d = new Date()): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// 材料の読み込み（Lambda のメモリに1時間とっておく）

export interface CoreLite { yokai_id: string; name: string; latitude: number; longitude: number; notes?: string; raw_content?: string }
interface GameLite { yokai_id: string; latitude: number; longitude: number; prefecture?: string }

const TTL_MS = 3600_000;
let coreCache: { at: number; items: CoreLite[] } | null = null;
let gameCache: { at: number; items: GameLite[] } | null = null;

export async function loadCore(): Promise<CoreLite[]> {
  if (coreCache && Date.now() - coreCache.at < TTL_MS) return coreCache.items;
  const rows = await scanAll<CoreLite & { published?: string; is_original?: boolean }>({
    TableName: CORE_TABLE,
    ProjectionExpression: 'yokai_id, #n, latitude, longitude, notes, raw_content, published, is_original',
    ExpressionAttributeNames: { '#n': 'name' },
  }, 50);
  const items = rows.filter((r) =>
    r.published === 'true' && r.is_original !== true &&
    Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)) && r.name,
  ).map((r) => ({ ...r, latitude: Number(r.latitude), longitude: Number(r.longitude) }));
  coreCache = { at: Date.now(), items };
  return items;
}

async function loadGameYoukai(): Promise<GameLite[]> {
  if (gameCache && Date.now() - gameCache.at < TTL_MS) return gameCache.items;
  const rows = await scanAll<GameLite & { rally_key?: string; zatsuyo?: boolean }>({
    TableName: YOUKAI_TABLE,
    ProjectionExpression: 'yokai_id, latitude, longitude, prefecture, rally_key, zatsuyo',
  });
  const items = rows.filter((r) =>
    !r.rally_key && !r.zatsuyo &&
    Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)),
  ).map((r) => ({ ...r, latitude: Number(r.latitude), longitude: Number(r.longitude) }));
  gameCache = { at: Date.now(), items };
  return items;
}

/** 使いに出す妖怪の名前と、うわさを探す起点（伝承地。座標の無い雑妖などは迎えた場所） */
export async function loadErrandOrigin(deviceId: string, youkaiId: string):
  Promise<{ name: string; lat: number | null; lon: number | null }> {
  const [y, c, p] = await Promise.all([
    ddb.send(new GetCommand({ TableName: YOUKAI_TABLE, Key: { yokai_id: youkaiId }, ProjectionExpression: '#n, latitude, longitude', ExpressionAttributeNames: { '#n': 'name' } })),
    ddb.send(new GetCommand({ TableName: CAPTURES_TABLE, Key: { deviceId, youkaiId }, ProjectionExpression: 'userLat, userLon' })),
    ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'spawn_last_lat, spawn_last_lng' })),
  ]);
  const name = (y.Item?.name as string | undefined) ?? '';
  const num = (v: unknown) => (Number.isFinite(Number(v)) && v !== null && v !== undefined ? Number(v) : null);
  // 伝承地 → 迎えた場所 → 最後に人魂を探した場所（雑妖は座標を持たないので）
  const lat = num(y.Item?.latitude) ?? num(c.Item?.userLat) ?? num(p.Item?.spawn_last_lat);
  const lon = num(y.Item?.longitude) ?? num(c.Item?.userLon) ?? num(p.Item?.spawn_last_lng);
  return { name, lat, lon };
}

// ---------------------------------------------------------------------------
// うわさ話づくり

export function placeOf(raw?: string): string {
  const m = (raw ?? '').match(/場所[:：]\s*([^\n]+)/);
  // 「小山市 (36.31,139.80)」のような座標の書き込みは取り除く
  return m ? m[1].replace(/\s*[（(]\s*-?\d+(\.\d+)?\s*[,，]\s*-?\d+(\.\d+)?\s*[)）]/g, '').trim().slice(0, 60) : '';
}

export function splitNotes(notes?: string): { category?: string; summary: string } {
  const s = (notes ?? '').trim();
  const m = s.match(/^\[([^\]]+)\]\s*/);
  return m ? { category: m[1], summary: s.slice(m[0].length) } : { summary: s };
}

function pick<T>(arr: T[]): T | undefined {
  return arr.length ? arr[Math.floor(Math.random() * arr.length)] : undefined;
}

/**
 * 起点の近くから、まだ聞いていない伝承を1つ選ぶ。近い順に8件までの中から無作為。
 * 近くに無ければ範囲を広げ、それでも無ければ全国から選ぶ。全部聞いていたら null。
 */
export async function makeRumor(
  origin: { lat: number | null; lon: number | null },
  heard: Set<string>,
  capturedIds: Set<string>,
  hintChance: number,
): Promise<Rumor | null> {
  const core = (await loadCore()).filter((c) => !heard.has(c.yokai_id));
  if (!core.length) return null;

  let chosen: CoreLite | undefined;
  if (origin.lat !== null && origin.lon !== null) {
    const withDist = core.map((c) => ({ c, d: distanceMeters(origin.lat!, origin.lon!, c.latitude, c.longitude) / 1000 }))
      .sort((a, b) => a.d - b.d);
    for (const r of RUMOR_RADII_KM) {
      const near = withDist.filter((x) => x.d <= r).slice(0, 8);
      if (near.length) { chosen = pick(near)!.c; break; }
    }
  }
  chosen ??= pick(core)!;

  const { category, summary } = splitNotes(chosen.notes);
  const rumor: Rumor = {
    core_id: chosen.yokai_id,
    name: chosen.name,
    place: placeOf(chosen.raw_content),
    summary: summary.slice(0, 400),
    ...(category ? { category } : {}),
  };

  // まだ会っていない、地図にいる妖怪の手がかり（伝承地の近くから）
  if (Math.random() < hintChance) {
    const game = (await loadGameYoukai())
      .filter((g) => !capturedIds.has(g.yokai_id))
      .map((g) => ({ g, d: distanceMeters(chosen!.latitude, chosen!.longitude, g.latitude, g.longitude) / 1000 }))
      .filter((x) => x.d <= HINT_RADIUS_KM)
      .sort((a, b) => a.d - b.d)
      .slice(0, 5);
    const h = pick(game)?.g;
    if (h) rumor.hint = { youkai_id: h.yokai_id, lat: h.latitude, lon: h.longitude, ...(h.prefecture ? { prefecture: h.prefecture } : {}) };
  }
  return rumor;
}
