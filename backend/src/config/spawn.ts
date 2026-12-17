/**
 * 計算配置（computed spawns）の調整値。
 *
 * 出現の「数」と「座標」は秘密の値とマス・時間枠だけで決まる。
 * ここの値のうち GEOHASH_PRECISION / WINDOW_SECONDS / COUNT_THRESHOLDS / CELL_EDGE_MARGIN を
 * 変えると全国の出現が入れ替わる（秘密の値を変えたときと同じ）。
 * 重みや倍率は抽選される妖怪だけが変わる。
 */

export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary';

export const SPAWN_CONFIG = {
  /** マスの粒度。7桁 ≒ 150m 四方 */
  GEOHASH_PRECISION: 7,
  /** 時間枠の長さ（秒） */
  WINDOW_SECONDS: 3600,
  /** 時間枠の終了後、捕獲を受け付ける猶予（秒） */
  CAPTURE_GRACE_SECONDS: 120,

  /** 1マスの体数: r < [0] → 0体, r < [1] → 1体, それ以外 → 2体（0体25% / 1体50% / 2体25%） */
  COUNT_THRESHOLDS: [0.25, 0.75] as const,
  /** マス外周のうち出現させない幅（マス一辺に対する割合） */
  CELL_EDGE_MARGIN: 0.1,

  /**
   * レア度ごとの抽選の重み。0 は計算配置に出さない。
   * 計算配置は「経験値を稼ぐための雑魚妖怪」の位置づけ。抽選対象は雑妖（kodama_db の zatsuyo = true）だけで、
   * 固定配置の妖怪は出さない（lib/spawn/pool.ts）。雑妖は common で登録している。
   * 将来 uncommon 以上を混ぜるときは重みを入れる（当初案: 60 / 28 / 12 / 0）。
   */
  RARITY_WEIGHTS: {
    common: 60,
    uncommon: 0,
    rare: 0,
    legendary: 0,
  } satisfies Record<Rarity, number>,
  /** 計算配置の捕獲は荒魂・結界などの補正に関係なく1回で成立させる */
  SINGLE_ATTEMPT: true,
  /** 図鑑に既に在る妖怪を計算配置で捕まえたときの経験値（術力は消費しない） */
  REENCOUNTER_EXP: 10,
  /** rarity 項目が無い妖怪の扱い */
  DEFAULT_RARITY: 'common' as Rarity,
  /** マスの都道府県が妖怪の地域情報に含まれるときの重み倍率 */
  REGION_MATCH_MULTIPLIER: 5,

  /** 妖怪一覧のキャッシュ時間（ミリ秒） */
  POOL_CACHE_MS: 10 * 60 * 1000,

  /** 捕獲時に許す位置精度（m）。これを超えると LOW_ACCURACY */
  MAX_ACCURACY_M: 50,
  /** 前回位置からの移動速度の上限（km/h）。超えると SPEED_ANOMALY */
  MAX_SPEED_KMH: 250,
  /** 速度判定で差し引く GPS の揺らぎ（m）。静止中の飛びで誤判定しないため */
  SPEED_GPS_TOLERANCE_M: 100,

  /** 捕獲記録（ユーザー × spawn_id）の保持期間（秒）。二重取り防止には時間枠+猶予あれば足りる */
  CAPTURE_RECORD_TTL_SECONDS: 7 * 24 * 3600,

  /** SSM Parameter Store の秘密の値 */
  SECRET_PARAM: '/youkai/spawn-secret',
} as const;

/**
 * 計算配置の人魂を通路（歩ける道）へ寄せる設定（lib/spawn/roads.ts / roadTiles.ts）。
 *
 * マスの中の乱数の点から、いちばん近い歩ける道の上の点へ動かす。
 * 道の形は OpenStreetMap（Overpass API）から geohash 6桁（約1.2km×0.6km）の区画ごとに取り、
 * DynamoDB（youkai-road-tiles）に TILE_TTL_DAYS のあいだ置いておく。
 * 道が取れない・近くに道が無いときは、乱数の点のまま出す（山の中などでも人魂が消えないように）。
 */
export const ROAD_SNAP_CONFIG = {
  /** 道の区画の粒度（geohash 桁数）。7桁のマスはその親の6桁の区画の道に寄せる */
  TILE_PRECISION: 6,
  /** この距離（m）より遠い道には寄せない（乱数の点のまま） */
  MAX_SNAP_M: 60,
  /** 大きな車道は、この距離（m）を足して比べる。歩道・路地・生活道路を優先するため */
  MAJOR_ROAD_PENALTY_M: 25,
  /** 区画を取るときに外側へ広げる幅（m）。区画の端のマスが隣の区画の道にも寄れるように */
  TILE_MARGIN_M: 120,
  /** 区画の道を DynamoDB に置いておく日数 */
  TILE_TTL_DAYS: 30,
  /** 区画データの上限（バイト）。DynamoDB の1行 400KB に収める */
  TILE_MAX_BYTES: 350_000,
  /** Overpass の待ち時間（ミリ秒）。/spawns の Lambda 時間内に収める */
  OVERPASS_TIMEOUT_MS: 5000,
  /** Overpass に失敗したら、この時間（ミリ秒）は同じ区画を取りに行かない（Lambda インスタンス内） */
  FAILURE_BACKOFF_MS: 60_000,
  OVERPASS_URL: 'https://overpass-api.de/api/interpreter',
  /** Overpass の利用規約に従い、アプリ名を名乗る（個人情報は入れない） */
  USER_AGENT: 'youkai-collection/1.0 (spawn road snapping)',
} as const;
