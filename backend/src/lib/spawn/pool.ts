/**
 * 計算配置の抽選対象と、/spawns で一緒に返す固定配置を DynamoDB から読み、
 * Lambda のインスタンス内で POOL_CACHE_MS の間キャッシュする。
 *
 * 抽選対象は雑妖（kodama_db の zatsuyo = true）だけ。
 *   以前は固定配置の迷霊（core∩kodama の妖力1）から抽選していたが、翡翠の人魂を封じると
 *   遠い土地に固定配置された妖怪まで封印済みになってしまうため、座標を持たない雑妖に分けた。
 *   雑妖は scripts/register-zatsuyo.mjs で登録する。
 */
import { SPAWN_CONFIG, type Rarity } from '../../config/spawn';
import { scanAll, YOUKAI_TABLE } from '../dynamodb';
import type { YokaiDBItem } from '../../types/youkai';
import { buildTable, type SpawnCandidate, type TableFor, type WeightedEntry } from './engine';
import { prefectureOfGeohash, prefecturesOf } from './region';

const RARITIES: readonly Rarity[] = ['common', 'uncommon', 'rare', 'legendary'];

export interface SpawnPool {
  candidates: SpawnCandidate[];
  /** 固定配置（GET /youkai と同じ集合: rally_key を持たず、座標のあるもの） */
  fixed: YokaiDBItem[];
  tableFor: TableFor;
}

let cached: { pool: SpawnPool; loadedAt: number } | null = null;
let inflight: Promise<SpawnPool> | null = null;

export function toRarity(...values: unknown[]): Rarity {
  for (const v of values) if (typeof v === 'string' && (RARITIES as readonly string[]).includes(v)) return v as Rarity;
  return SPAWN_CONFIG.DEFAULT_RARITY;
}

/** DB の行から抽選対象を作る（I/O なし。テスト用に分けている）。雑妖だけを拾う */
export function buildCandidates(kodamaItems: YokaiDBItem[]): SpawnCandidate[] {
  const out: SpawnCandidate[] = [];
  for (const k of kodamaItems) {
    if (!k.zatsuyo || k.rally_key) continue;
    const rarity = toRarity(k.rarity);
    if ((SPAWN_CONFIG.RARITY_WEIGHTS[rarity] ?? 0) <= 0) continue;
    out.push({
      yokai_id: k.yokai_id,
      rarity,
      prefectures: prefecturesOf(k.prefecture, k.regions ?? []),
    });
  }
  return out;
}

/** 都道府県ごとに抽選表を作ってキャッシュする TableFor を返す */
export function makeTableFor(candidates: SpawnCandidate[]): TableFor {
  const tables = new Map<string, WeightedEntry[]>();
  return (geohash, hourWindow) => {
    const prefecture = prefectureOfGeohash(geohash);
    // 現状の補正は都道府県だけに依存する。時間帯・天気で変わる補正を足したらキーにも含めること
    const key = prefecture ?? '';
    let t = tables.get(key);
    if (!t) {
      t = buildTable(candidates, { prefecture, hourWindow });
      tables.set(key, t);
    }
    return t;
  };
}

async function load(): Promise<SpawnPool> {
  const kodamaItems = await scanAll<YokaiDBItem>({
    TableName: YOUKAI_TABLE,
    ProjectionExpression: 'yokai_id, #n, latitude, longitude, images, night_only, require_qr, rally_key, prefecture, regions, rarity, youryoku, zatsuyo',
    ExpressionAttributeNames: { '#n': 'name' },
  });
  const candidates = buildCandidates(kodamaItems);
  if (!candidates.length) console.warn('[spawnPool] 抽選対象（雑妖）が0件です');
  return {
    candidates,
    fixed: kodamaItems.filter((k) => !k.rally_key && !k.zatsuyo
      && typeof k.latitude === 'number' && typeof k.longitude === 'number'),
    tableFor: makeTableFor(candidates),
  };
}

export async function getSpawnPool(nowMs = Date.now()): Promise<SpawnPool> {
  if (cached && nowMs - cached.loadedAt < SPAWN_CONFIG.POOL_CACHE_MS) return cached.pool;
  if (!inflight) {
    inflight = load()
      .then((pool) => { cached = { pool, loadedAt: Date.now() }; return pool; })
      .finally(() => { inflight = null; });
  }
  try {
    return await inflight;
  } catch (e) {
    // 再読込に失敗しても、古い一覧があればそれで出現を続ける
    if (cached) { console.error('[spawnPool] reload failed, using stale pool', e); return cached.pool; }
    throw e;
  }
}

