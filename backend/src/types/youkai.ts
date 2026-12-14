/** kodama_db の1アイテム */
export interface YokaiDBItem {
  yokai_id: string;
  name: string;
  kana: string;
  latitude: number;
  longitude: number;
  notes?: string;
  appearance?: string;
  images?: string[];
  image_types?: string[];
  image_captions?: string[];
  regions?: string[];
  region_detail?: string;
  category_tags?: string[];
  keywords?: string[];
  rally_key?: string;
  night_only?: boolean;
  require_qr?: boolean;
  youryoku?: number;   // 1-5（省略時は1扱い）
  prefecture?: string; // 都道府県名（scripts/add-prefecture.mjs が付与）
  /** 計算配置の出現率に使うレア度。省略時は common 扱い（config/spawn.ts） */
  rarity?: 'common' | 'uncommon' | 'rare' | 'legendary';
  /** イラストのクレジット（作者名/ハンドル）。外部イラストレーターの作品のみ */
  illustrator?: string;
  /** 絵の出どころ。'ai' は生成AIの絵（画面とイラストに「AI生成」を表示する） */
  art_source?: 'ai';
  /** 雑妖（翡翠の人魂からだけ出る小物の妖）。座標を持たず、地図の固定配置には出さない */
  zatsuyo?: boolean;
  category?: string;
  /** 封印・契約が成ったときに妖怪が言う一言（払い手=seal・招き手=bond）。無ければフロントの汎用の台詞 */
  lines?: { seal?: string; bond?: string };
}

/** GET /youkai レスポンスの1件 */
export interface YokaiListItem {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** マーカー用サムネ（長辺144px webp、平均5KB）。scripts/generate-thumbs.mjs が生成 */
  thumb_url: string;
  /** フル解像度。詳細画面と、サムネ未生成時のフォールバック用 */
  camera_url: string;
  night_only?: boolean;
  require_qr?: boolean;
  /** 雑妖は lat/lon が null。地図には置かず、図鑑の「雑妖」の欄に並べる */
  zatsuyo?: boolean;
  prefecture?: string;
  kana?: string;
  youryoku?: number;
}

/** GET /youkai/{id} レスポンス */
export interface YokaiDetail {
  id: string;
  name: string;
  kana: string;
  lat: number;
  lon: number;
  notes: string;
  appearance: string;
  camera_url: string;
  images: Array<{ url: string; type: string; caption: string }>;
  regions: string[];
  region_detail: string;
  category_tags: string[];
  keywords: string[];
  rally_key?: string;
  require_qr?: boolean;
  illustrator?: string;
  art_source?: 'ai';
  zatsuyo?: boolean;
  lines?: { seal?: string; bond?: string };
  youryoku?: number;
}

/** youkai-captures テーブルの1レコード */
export interface CaptureDBItem {
  deviceId: string;
  youkaiId: string;
  capturedAt: string;
  userLat: number;
  userLon: number;
  actionType: 'seal' | 'release' | 'bond' | 'in_progress';
  faction: 'exorcist' | 'supernatural';
  rally_key?: string;
  seal_progress?: number;   // 封印試行回数（in_progressのとき使用）
  seal_required?: number;   // 封印に必要な試行回数
}
