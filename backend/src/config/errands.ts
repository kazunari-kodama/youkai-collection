/**
 * 使い（家にいる間に進む依頼）の設定。
 *
 * 図鑑の妖怪を1体選び、使いを出す。数時間後に帰ってきて、経験値と「うわさ話」を持ち帰る。
 * 招き手は契った妖怪本人が出かけ、祓い手は封じた妖怪の札を手がかりに、
 * 式神（陰陽師）・護符（祈祷師）・神使（神子）がその妖怪の故郷を巡る。
 * 使いに出している間も、妖怪は地図や図鑑のスキルでふつうに使える（陣営で不公平にならないように）。
 */

export interface ErrandDuration {
  hours: number;
  /** 持ち帰る経験値 */
  exp: number;
  /** 未だ会っていない妖怪の手がかりを持ち帰る確率（0〜1） */
  hintChance: number;
}

export const ERRAND_DURATIONS: Record<number, ErrandDuration> = {
  3:  { hours: 3,  exp: 8,  hintChance: 0.3 },
  6:  { hours: 6,  exp: 14, hintChance: 0.6 },
  12: { hours: 12, exp: 24, hintChance: 1.0 },
};

/** 同時に出せる使いの数（ランクで増える） */
export const ERRAND_SLOTS: Record<string, number> = { C: 1, B: 1, A: 2, S: 3, SS: 3 };

export function errandSlots(rank: string): number {
  return ERRAND_SLOTS[rank] ?? 1;
}

/**
 * 使いで1日に得られる経験値の上限（日本時間の日付で数える）。
 * 歩いて封印・契約するほうが早く育つように、低めにしておく。
 */
export const ERRAND_DAILY_EXP_CAP = 40;

/** うわさ話を探す範囲（km）。近くに無ければ広げる */
export const RUMOR_RADII_KM = [40, 120, 400];

/** 手がかりにする「まだ会っていない妖怪」を探す範囲（km、うわさの伝承地から） */
export const HINT_RADIUS_KM = 30;
