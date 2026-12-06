/**
 * 紙切れ（地図に散らばる学術データ）の設定と、見せる中身の切り出し。
 *
 * その場所まで行かなくても、術力を使ってタップで開ける。
 * 見せるのは名前・場所・カテゴリ・書き出し（最初の一文）まで。原文と出典は学術モードで読む。
 */
import { placeOf, splitNotes, type CoreLite } from './errands';

export const SCRAPS_TABLE = process.env.SCRAPS_TABLE!;

/** 1枚開くのに使う術力 */
export const SCRAP_COST = 10;
/** 初めて開いたときの経験値と、紙切れで1日に得られる経験値の上限（日本時間） */
export const SCRAP_EXP = 1;
export const SCRAP_DAILY_EXP_CAP = 20;
/** 1回の読み込みで返す紙切れの数の上限 */
export const SCRAPS_PER_VIEW = 200;
/** 書き出しの長さ（字） */
const TEASER_LEN = 80;

export interface ScrapView {
  id: string;
  name: string;
  place: string;
  category?: string;
  teaser: string;
}

export function toScrapView(c: CoreLite): ScrapView {
  const { category, summary } = splitNotes(c.notes);
  const first = summary.split(/(?<=。)/)[0] ?? '';
  const teaser = first.length > TEASER_LEN ? `${first.slice(0, TEASER_LEN)}…` : first;
  return {
    id: c.yokai_id,
    name: c.name,
    place: placeOf(c.raw_content),
    ...(category ? { category } : {}),
    teaser: summary.length > first.length && !teaser.endsWith('…') ? `${teaser}…` : teaser,
  };
}
