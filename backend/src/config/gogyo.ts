/**
 * 魂の気（五行）。設計は docs/gogyo.md
 *   相生（生む）：木 → 火 → 土 → 金 → 水 → 木
 *   相剋（勝つ）：木 → 土 → 水 → 火 → 金 → 木
 * 相性で効かせるのは経験値だけ（封印・契約に要る回数は変えない）。
 */
export type Gogyo = 'wood' | 'fire' | 'earth' | 'metal' | 'water';

export const GOGYO_LIST: readonly Gogyo[] = ['wood', 'fire', 'earth', 'metal', 'water'];

export function isGogyo(v: unknown): v is Gogyo {
  return typeof v === 'string' && (GOGYO_LIST as readonly string[]).includes(v);
}

/** a が生むもの */
const GENERATES: Record<Gogyo, Gogyo> = { wood: 'fire', fire: 'earth', earth: 'metal', metal: 'water', water: 'wood' };
/** a が勝つもの */
const OVERCOMES: Record<Gogyo, Gogyo> = { wood: 'earth', earth: 'water', water: 'fire', fire: 'metal', metal: 'wood' };

export const GOGYO_EXP = {
  /** 自分の気が妖の気に勝つ（相剋）とき */
  KOKU_PCT: 20,
  /** 妖の気が自分の気を生む（相生）とき */
  SHO_PCT: 10,
  /** 陰陽師は、どちらの上乗せも大きい */
  ONMYOJI_EXTRA_PCT: 10,
} as const;

/** 魂の気を問い直す品（還り札）の枚数。プロフィールの項目名 */
export const REBIRTH_CHARM_ATTR = 'rebirth_charms';

export type GogyoRelation = 'koku' | 'sho';

export interface GogyoBonus {
  relation: GogyoRelation;
  pct: number;
}

/** 自分の気と妖の気から、経験値の上乗せを決める。相性がなければ null */
export function gogyoBonus(player: unknown, yokai: unknown, job?: string): GogyoBonus | null {
  if (!isGogyo(player) || !isGogyo(yokai)) return null;
  const extra = job === 'onmyoji' ? GOGYO_EXP.ONMYOJI_EXTRA_PCT : 0;
  if (OVERCOMES[player] === yokai) return { relation: 'koku', pct: GOGYO_EXP.KOKU_PCT + extra };
  if (GENERATES[yokai] === player) return { relation: 'sho', pct: GOGYO_EXP.SHO_PCT + extra };
  return null;
}

/** 経験値に上乗せを掛ける（端数は切り上げ。少ない経験値でも1は増えるように） */
export function applyGogyoExp(base: number, bonus: GogyoBonus | null): number {
  if (!bonus || base <= 0) return base;
  return base + Math.ceil(base * bonus.pct / 100);
}
