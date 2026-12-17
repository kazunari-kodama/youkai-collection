import { test } from 'node:test';
import assert from 'node:assert/strict';
import ngeohash from 'ngeohash';
import {
  decodeTile, encodeTile, expandedTileBBox, overpassQuery, parseOverpass, snapToRoad,
  splitIntoTiles, tileOf, type RoadTile,
} from '../src/lib/spawn/roads';
import { makePlacer } from '../src/lib/spawn/roadTiles';
import { computeCell, computeSlot } from '../src/lib/spawn/engine';
import { makeTableFor } from '../src/lib/spawn/pool';
import { validateComputedCapture } from '../src/lib/spawn/validate';
import { distanceMeters } from '../src/lib/distance';
import { ROAD_SNAP_CONFIG } from '../src/config/spawn';

const LAT = 37.4948, LNG = 139.9298; // 会津若松あたり
const M_LAT = 1 / 111_320;
const M_LNG = 1 / (111_320 * Math.cos(LAT * Math.PI / 180));

/** 原点から東西に伸びる道（南北 offsetM の位置） */
const eastWest = (offsetM: number, major = false) => ({
  major,
  pts: [LAT + offsetM * M_LAT, LNG - 200 * M_LNG, LAT + offsetM * M_LAT, LNG + 200 * M_LNG],
});

test('いちばん近い道の上へ寄せる', () => {
  const tile: RoadTile = { ways: [eastWest(30), eastWest(-12)] };
  const s = snapToRoad({ lat: LAT, lng: LNG }, tile);
  assert.ok(s.snapped);
  assert.ok(Math.abs(distanceMeters(LAT, LNG, s.lat, s.lng) - 12) < 0.5);
  assert.ok(s.lat < LAT);
});

test('大きな車道より、少し遠い路地を選ぶ', () => {
  const tile: RoadTile = { ways: [eastWest(5, true), eastWest(-20)] };
  const s = snapToRoad({ lat: LAT, lng: LNG }, tile);
  assert.ok(Math.abs(distanceMeters(LAT, LNG, s.lat, s.lng) - 20) < 0.5);
  // 路地がずっと遠ければ大きな車道へ
  const s2 = snapToRoad({ lat: LAT, lng: LNG }, { ways: [eastWest(5, true), eastWest(-50)] });
  assert.ok(Math.abs(distanceMeters(LAT, LNG, s2.lat, s2.lng) - 5) < 0.5);
});

test('近くに道が無ければ元の点のまま', () => {
  const p = { lat: LAT, lng: LNG };
  assert.deepEqual(snapToRoad(p, { ways: [eastWest(ROAD_SNAP_CONFIG.MAX_SNAP_M + 5)] }), { ...p, snapped: false });
  assert.deepEqual(snapToRoad(p, { ways: [] }), { ...p, snapped: false });
  assert.deepEqual(snapToRoad(p, undefined), { ...p, snapped: false });
});

test('線分の端より外へは寄せない（道の端点に寄る）', () => {
  const tile: RoadTile = { ways: [{ major: false, pts: [LAT, LNG + 10 * M_LNG, LAT, LNG + 40 * M_LNG] }] };
  const s = snapToRoad({ lat: LAT, lng: LNG }, tile);
  assert.ok(Math.abs(distanceMeters(LAT, LNG, s.lat, s.lng) - 10) < 0.5);
});

const OVERPASS_JSON = {
  elements: [
    { type: 'way', id: 30, tags: { highway: 'footway' }, geometry: [{ lat: LAT + 0.00011234567, lon: LNG - 0.001 }, { lat: LAT + 0.0001, lon: LNG + 0.001 }] },
    { type: 'way', id: 10, tags: { highway: 'secondary' }, geometry: [{ lat: LAT - 0.0003, lon: LNG - 0.001 }, { lat: LAT - 0.0003, lon: LNG + 0.001 }] },
    { type: 'way', id: 20, tags: { highway: 'path' }, geometry: [{ lat: LAT, lon: LNG }] }, // 点1つは捨てる
    { type: 'node', id: 5 },
  ],
};

test('Overpass の結果を id 順・1e-6 度に丸めて読む', () => {
  const ways = parseOverpass(OVERPASS_JSON);
  assert.equal(ways.length, 2);
  assert.equal(ways[0].major, true);
  assert.equal(ways[1].major, false);
  assert.equal(ways[1].pts[0], Math.round((LAT + 0.00011234567) * 1e6) / 1e6);
  assert.throws(() => parseOverpass({}));
});

test('詰めて戻しても値も寄せ先も変わらない', () => {
  const tile: RoadTile = { ways: parseOverpass(OVERPASS_JSON).map(({ major, pts }) => ({ major, pts })) };
  const back = decodeTile(encodeTile(tile));
  assert.deepEqual(back, tile);
  for (let i = 0; i < 50; i++) {
    const p = { lat: LAT + (i - 25) * 2 * M_LAT, lng: LNG + (i % 7) * 10 * M_LNG };
    assert.deepEqual(snapToRoad(p, back), snapToRoad(p, tile));
  }
});

test('区画に分けると、広げた範囲にかかる道だけが入る', () => {
  const t = ngeohash.encode(LAT, LNG, ROAD_SNAP_CONFIG.TILE_PRECISION);
  const [minLat, minLng, maxLat, maxLng] = ngeohash.decode_bbox(t);
  const inside = { major: false, pts: [minLat + 0.001, minLng + 0.001, minLat + 0.002, minLng + 0.002], bbox: [minLat + 0.001, minLng + 0.001, minLat + 0.002, minLng + 0.002] as [number, number, number, number] };
  const nearEdge = { major: false, pts: [maxLat + 50 * M_LAT, minLng, maxLat + 50 * M_LAT, maxLng], bbox: [maxLat + 50 * M_LAT, minLng, maxLat + 50 * M_LAT, maxLng] as [number, number, number, number] };
  const far = { major: false, pts: [maxLat + 0.01, minLng, maxLat + 0.01, maxLng], bbox: [maxLat + 0.01, minLng, maxLat + 0.01, maxLng] as [number, number, number, number] };
  const tiles = splitIntoTiles([inside, nearEdge, far], [t]);
  assert.equal(tiles.get(t)!.ways.length, 2);
  const box = expandedTileBBox(t);
  assert.ok(box[0] < minLat && box[2] > maxLat);
});

test('問い合わせに高速道路・私道・地下を入れない', () => {
  const qy = overpassQuery([37, 139, 37.01, 139.01], 5);
  assert.ok(!/motorway|trunk/.test(qy));
  assert.match(qy, /"access"!~"\^\(private\|no\)\$"/);
  assert.match(qy, /"level"!~"\^-"/);
  assert.match(qy, /out geom/);
});

// ---- 計算配置とのつながり ---------------------------------------------------

const SECRET = 'road-test-secret-0123456789abcdef01234567';
const HW = 494213;
const tableFor = makeTableFor([{ yokai_id: 'zatsu-a', rarity: 'common', prefectures: [] }]);

/** 出現のあるマスと、そのマスを東西に貫く道（乱数の点から南へ 25m） */
function spawnWithRoad() {
  for (let i = 0; ; i++) {
    const gh = ngeohash.encode(LAT + i * 0.0015, LNG, 7);
    const [s] = computeCell(SECRET, gh, HW, tableFor);
    if (!s) continue;
    const road = {
      major: false,
      pts: [s.rawLat - 25 * M_LAT, s.rawLng - 300 * M_LNG, s.rawLat - 25 * M_LAT, s.rawLng + 300 * M_LNG].map((v) => Math.round(v * 1e6) / 1e6),
    };
    return { gh, raw: s, tiles: new Map([[tileOf(gh), { ways: [road] }]]) };
  }
}

test('道の区画があれば人魂は道の上に出て、寄せる前の点も残る', () => {
  const { gh, raw, tiles } = spawnWithRoad();
  const place = makePlacer(tiles);
  const s = computeSlot(SECRET, gh, HW, raw.slot, tableFor, place)!;
  assert.equal(s.rawLat, raw.rawLat);
  assert.ok(Math.abs(distanceMeters(s.rawLat, s.rawLng, s.lat, s.lng) - 25) < 0.5);
  // 同じ区画なら何度計算しても同じ点
  assert.deepEqual(computeSlot(SECRET, gh, HW, raw.slot, tableFor, makePlacer(tiles)), s);
  // 区画が無ければ乱数の点のまま（従来どおり）
  const none = computeSlot(SECRET, gh, HW, raw.slot, tableFor, makePlacer(new Map()))!;
  assert.equal(none.lat, none.rawLat);
});

test('捕獲は道の上の点でも、寄せる前の点でも 20m 以内なら通る', () => {
  const { raw, tiles } = spawnWithRoad();
  const place = makePlacer(tiles);
  const now = HW * 3600 + 1800;
  const s = computeSlot(SECRET, raw.geohash, HW, raw.slot, tableFor, place)!;
  const at = (lat: number, lng: number) =>
    validateComputedCapture(SECRET, { spawnId: s.spawn_id, lat, lng, accuracy: 10 }, tableFor, now, place);
  assert.ok(at(s.lat, s.lng).ok);
  assert.ok(at(s.rawLat, s.rawLng).ok);
  // 道から北へ 50m（寄せる前の点からも 25m）は遠い
  const r = at(s.lat + 50 * M_LAT, s.lng);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.code, 'TOO_FAR');
});
