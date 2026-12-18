/**
 * 計算配置の人魂を通路へ寄せるための、道の区画（geohash 6桁）の取得と保存。
 *
 * 引く順: Lambda インスタンスのメモリ → DynamoDB（youkai-road-tiles）→ Overpass API。
 * Overpass から取った区画は DynamoDB に置き、以後は全インスタンスで同じ道の形を使う
 * （/spawns と POST /capture が同じ点を計算するため）。
 *
 * 失敗しても例外は投げない。道が無い区画は「寄せない」（乱数の点のまま）として扱う。
 * ROAD_TILES_TABLE が無い環境（テストなど）では何もしない。
 */
import { BatchGetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { ROAD_SNAP_CONFIG } from '../../config/spawn';
import { ddb } from '../dynamodb';
import {
  decodeTile, encodeTile, expandedTileBBox, overpassQuery, parseOverpass, snapToRoad,
  splitIntoTiles, tileOf, unionBBox, type RoadTile,
} from './roads';
import type { PlacePoint } from './engine';

const TABLE = process.env.ROAD_TILES_TABLE;
const MEMORY_MS = 6 * 3600 * 1000;

const memory = new Map<string, { tile: RoadTile; at: number }>();
const failedAt = new Map<string, number>();

/** テストから Overpass の取得を差し替える */
let fetchImpl: typeof fetch = (...a) => fetch(...a);
export function _setFetchForTest(f: typeof fetch) { fetchImpl = f; }

/**
 * マス（7桁）の一覧に要る区画を集めて返す。取れなかった区画は入らない。
 * allowFetch = false なら Overpass には行かない。
 */
export async function loadRoadTiles(cells: string[], { allowFetch = true } = {}): Promise<Map<string, RoadTile>> {
  const out = new Map<string, RoadTile>();
  if (!TABLE) return out;
  const now = Date.now();
  const tiles = [...new Set(cells.map(tileOf))];

  let missing: string[] = [];
  for (const t of tiles) {
    const m = memory.get(t);
    if (m && now - m.at < MEMORY_MS) out.set(t, m.tile);
    else missing.push(t);
  }
  if (!missing.length) return out;

  // DynamoDB
  try {
    const res = await ddb.send(new BatchGetCommand({
      RequestItems: { [TABLE]: { Keys: missing.map((tile) => ({ tile })) } },
    }));
    for (const it of res.Responses?.[TABLE] ?? []) {
      try {
        const tile = decodeTile(it.data as Uint8Array);
        out.set(it.tile as string, tile);
        memory.set(it.tile as string, { tile, at: now });
      } catch (e) {
        console.warn('[roadTiles] broken tile', it.tile, e);
      }
    }
  } catch (e) {
    console.warn('[roadTiles] ddb read failed', e);
  }
  missing = missing.filter((t) => !out.has(t));
  if (!missing.length || !allowFetch) return out;

  // Overpass（直前に失敗した区画はしばらく取りに行かない）
  missing = missing.filter((t) => now - (failedAt.get(t) ?? 0) >= ROAD_SNAP_CONFIG.FAILURE_BACKOFF_MS);
  if (!missing.length) return out;
  try {
    const fetched = await fetchFromOverpass(missing);
    await Promise.all([...fetched].map(async ([t, tile]) => {
      // 保存した形と同じ値で寄せるため、詰めて戻したものを使う
      const data = encodeTile(tile);
      const stored = decodeTile(data);
      out.set(t, stored);
      memory.set(t, { tile: stored, at: now });
      if (data.byteLength > ROAD_SNAP_CONFIG.TILE_MAX_BYTES) {
        console.warn(`[roadTiles] tile ${t} too large (${data.byteLength}B), memory only`);
        return;
      }
      await ddb.send(new PutCommand({
        TableName: TABLE,
        Item: {
          tile: t, data, ways: tile.ways.length,
          fetched_at: new Date(now).toISOString(),
          ttl: Math.floor(now / 1000) + ROAD_SNAP_CONFIG.TILE_TTL_DAYS * 86400,
        },
        // 別のリクエストが先に置いた区画は上書きしない（寄せる先が途中で変わらないように）
        ConditionExpression: 'attribute_not_exists(tile)',
      })).catch((e) => {
        if (e?.name !== 'ConditionalCheckFailedException') console.warn('[roadTiles] ddb write failed', t, e);
      });
    }));
  } catch (e) {
    for (const t of missing) failedAt.set(t, now);
    console.warn('[roadTiles] overpass failed', missing, e);
  }
  return out;
}

async function fetchFromOverpass(tiles: string[]): Promise<Map<string, RoadTile>> {
  const box = unionBBox(tiles.map((t) => expandedTileBBox(t)));
  const timeoutSec = Math.ceil(ROAD_SNAP_CONFIG.OVERPASS_TIMEOUT_MS / 1000);
  const res = await fetchImpl(ROAD_SNAP_CONFIG.OVERPASS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': ROAD_SNAP_CONFIG.USER_AGENT,
    },
    body: `data=${encodeURIComponent(overpassQuery(box, timeoutSec))}`,
    signal: AbortSignal.timeout(ROAD_SNAP_CONFIG.OVERPASS_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`overpass HTTP ${res.status}`);
  const json = await res.json() as { remark?: string };
  // 時間切れなどは 200 で remark を返し、要素が欠ける。欠けた形を保存しないよう失敗扱いにする
  if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark)) {
    throw new Error(`overpass remark: ${json.remark}`);
  }
  return splitIntoTiles(parseOverpass(json), tiles);
}

/** 読み込んだ区画で寄せる関数を作る（engine の computeSlot / computeCell に渡す） */
export function makePlacer(tiles: Map<string, RoadTile>): PlacePoint {
  return (p, geohash) => {
    const s = snapToRoad(p, tiles.get(tileOf(geohash)));
    return { lat: s.lat, lng: s.lng };
  };
}
