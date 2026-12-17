/**
 * 計算配置の人魂を通路（歩ける道）へ寄せる処理のうち、I/O の無い部分。
 *
 * - Overpass の問い合わせ文を作る
 * - Overpass の結果を区画（geohash 6桁）ごとの道の形に分ける
 * - 道の形を DynamoDB に置ける大きさに詰める／戻す
 * - 乱数の点を、いちばん近い歩ける道の上の点へ寄せる
 *
 * 座標は 1e-6 度（約 0.1m）に丸めて持つ。詰めて戻しても値が変わらないので、
 * /spawns で寄せた点と POST /capture で計算し直した点が必ず一致する。
 * 取得・保存は roadTiles.ts。テストは test/roads.test.ts。
 */
import zlib from 'node:zlib';
import ngeohash from 'ngeohash';
import { ROAD_SNAP_CONFIG } from '../../config/spawn';

const { MAX_SNAP_M, MAJOR_ROAD_PENALTY_M, TILE_MARGIN_M, TILE_PRECISION } = ROAD_SNAP_CONFIG;

const M_PER_DEG_LAT = 111_320;
const Q = 1e6;
const q = (v: number) => Math.round(v * Q) / Q;

export interface RoadWay {
  /** 大きな車道（寄せるときに MAJOR_ROAD_PENALTY_M を足す） */
  major: boolean;
  /** [lat0, lng0, lat1, lng1, ...]（1e-6 度に丸めた値） */
  pts: number[];
}

export interface RoadTile {
  ways: RoadWay[];
}

export type BBox = [minLat: number, minLng: number, maxLat: number, maxLng: number];

// ---- 区画 -----------------------------------------------------------------

/** 7桁のマスが寄せに使う区画（親の geohash） */
export function tileOf(geohash: string): string {
  return geohash.slice(0, TILE_PRECISION);
}

/** 区画の範囲を TILE_MARGIN_M だけ外へ広げたもの */
export function expandedTileBBox(tile: string, marginM: number = TILE_MARGIN_M): BBox {
  const [minLat, minLng, maxLat, maxLng] = ngeohash.decode_bbox(tile);
  const dLat = marginM / M_PER_DEG_LAT;
  const dLng = marginM / (M_PER_DEG_LAT * Math.cos(((minLat + maxLat) / 2) * Math.PI / 180));
  return [minLat - dLat, minLng - dLng, maxLat + dLat, maxLng + dLng];
}

export function unionBBox(boxes: BBox[]): BBox {
  return boxes.reduce<BBox>((u, b) => [
    Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3]),
  ], [90, 180, -90, -180]);
}

// ---- Overpass -------------------------------------------------------------

/**
 * 歩ける道。高速道路・自動車専用道路は入れない。
 * 大きな車道（MAJOR）は入れるが、寄せるときに不利にする。
 */
const WALKABLE = [
  'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link',
  'unclassified', 'residential', 'living_street', 'pedestrian', 'service', 'road',
  'footway', 'path', 'steps', 'track', 'cycleway', 'bridleway',
];
const MAJOR = new Set(['primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link']);

/**
 * 範囲内の歩ける道を、形（geometry）つきで返す問い合わせ。
 * 私道・立入禁止・地下（地下街・地下道）・屋内・面（広場の外周）は除く。
 */
export function overpassQuery(b: BBox, timeoutSec: number): string {
  const bbox = `${b[0].toFixed(6)},${b[1].toFixed(6)},${b[2].toFixed(6)},${b[3].toFixed(6)}`;
  return `[out:json][timeout:${timeoutSec}];`
    + `way["highway"~"^(${WALKABLE.join('|')})$"]`
    + `["access"!~"^(private|no)$"]["foot"!~"^(private|no)$"]`
    + `["area"!="yes"]["indoor"!="yes"]["tunnel"!~"^(yes|culvert)$"]`
    + `["layer"!~"^-"]["level"!~"^-"]`
    + `(${bbox});out geom qt;`;
}

interface OverpassWay {
  type: string;
  id: number;
  tags?: Record<string, string>;
  geometry?: ({ lat: number; lon: number } | null)[];
}

/** Overpass の結果を道の一覧にする（id 順に並べ、毎回同じ順序にする） */
export function parseOverpass(json: unknown): (RoadWay & { bbox: BBox })[] {
  const elements = (json as { elements?: OverpassWay[] })?.elements;
  if (!Array.isArray(elements)) throw new Error('overpass: no elements');
  const out: (RoadWay & { id: number; bbox: BBox })[] = [];
  for (const el of elements) {
    if (el.type !== 'way' || !Array.isArray(el.geometry)) continue;
    const pts: number[] = [];
    let minLat = 90, minLng = 180, maxLat = -90, maxLng = -180;
    for (const g of el.geometry) {
      if (!g || !Number.isFinite(g.lat) || !Number.isFinite(g.lon)) continue;
      const la = q(g.lat), ln = q(g.lon);
      pts.push(la, ln);
      minLat = Math.min(minLat, la); maxLat = Math.max(maxLat, la);
      minLng = Math.min(minLng, ln); maxLng = Math.max(maxLng, ln);
    }
    if (pts.length < 4) continue;
    out.push({ id: el.id, major: MAJOR.has(el.tags?.highway ?? ''), pts, bbox: [minLat, minLng, maxLat, maxLng] });
  }
  out.sort((a, b) => a.id - b.id);
  return out.map(({ major, pts, bbox }) => ({ major, pts, bbox }));
}

const overlaps = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** 道の一覧を区画ごとに分ける。区画の広げた範囲にかかる道をその区画に入れる */
export function splitIntoTiles(ways: (RoadWay & { bbox: BBox })[], tiles: string[]): Map<string, RoadTile> {
  const out = new Map<string, RoadTile>();
  for (const t of tiles) {
    const box = expandedTileBBox(t);
    out.set(t, { ways: ways.filter((w) => overlaps(w.bbox, box)).map(({ major, pts }) => ({ major, pts })) });
  }
  return out;
}

// ---- 保存形式 -------------------------------------------------------------

/** 道の形を詰める: 1e-6 度の整数の差分を JSON にして gzip */
export function encodeTile(tile: RoadTile): Buffer {
  const w = tile.ways.map((way) => {
    const row: number[] = [way.major ? 1 : 0];
    let pLat = 0, pLng = 0;
    for (let i = 0; i < way.pts.length; i += 2) {
      const la = Math.round(way.pts[i] * Q), ln = Math.round(way.pts[i + 1] * Q);
      row.push(la - pLat, ln - pLng);
      pLat = la; pLng = ln;
    }
    return row;
  });
  return zlib.gzipSync(JSON.stringify({ v: 1, w }));
}

export function decodeTile(buf: Uint8Array): RoadTile {
  const { w } = JSON.parse(zlib.gunzipSync(buf).toString('utf8')) as { w: number[][] };
  return {
    ways: w.map((row) => {
      const pts: number[] = [];
      let la = 0, ln = 0;
      for (let i = 1; i + 1 < row.length; i += 2) {
        la += row[i]; ln += row[i + 1];
        pts.push(la / Q, ln / Q);
      }
      return { major: row[0] === 1, pts };
    }),
  };
}

// ---- 寄せる ---------------------------------------------------------------

/**
 * いちばん近い歩ける道の上の点を返す。MAX_SNAP_M 以内に道が無ければ元の点のまま。
 * 大きな車道は距離に MAJOR_ROAD_PENALTY_M を足して比べる（近くに路地や歩道があればそちらへ）。
 */
export function snapToRoad(
  p: { lat: number; lng: number },
  tile: RoadTile | null | undefined,
): { lat: number; lng: number; snapped: boolean } {
  if (!tile?.ways.length) return { ...p, snapped: false };
  // 点のまわりを平面とみなす（数十 m の範囲なので十分）
  const kx = M_PER_DEG_LAT * Math.cos(p.lat * Math.PI / 180);
  const ky = M_PER_DEG_LAT;
  let best: { score: number; lat: number; lng: number } | null = null;

  for (const way of tile.ways) {
    const penalty = way.major ? MAJOR_ROAD_PENALTY_M : 0;
    for (let i = 0; i + 3 < way.pts.length; i += 2) {
      const ax = (way.pts[i + 1] - p.lng) * kx, ay = (way.pts[i] - p.lat) * ky;
      const bx = (way.pts[i + 3] - p.lng) * kx, by = (way.pts[i + 2] - p.lat) * ky;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
      const cx = ax + dx * t, cy = ay + dy * t;
      const d = Math.hypot(cx, cy);
      if (d > MAX_SNAP_M) continue;
      const score = d + penalty;
      if (!best || score < best.score) {
        best = { score, lat: p.lat + cy / ky, lng: p.lng + cx / kx };
      }
    }
  }
  if (!best) return { ...p, snapped: false };
  return { lat: q(best.lat), lng: q(best.lng), snapped: true };
}
