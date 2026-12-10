/**
 * 妖怪屋で魄（ハク）を払って買える品（docs/shop.md §6-1）。
 *
 * - price は魄。1 魄 ≒ 1 円。
 * - consumable（使うとなくなる品）は max_hold まで持てる。
 * - 期間限定の品は on_sale_from / on_sale_until（ISO 時刻）で絞る。
 */
export type ShopCategory = 'consumable' | 'equip' | 'avatar' | 'room';

export interface ShopItem {
  id: string;
  name: string;
  /** 読み */
  kana?: string;
  desc: string;
  category: ShopCategory;
  game: 'collection' | 'life' | 'both';
  price: number;
  /** 消費品の持てる上限 */
  max_hold?: number;
  image?: string;
  on_sale_from?: string;
  on_sale_until?: string;
}

export const SHOP_ITEMS: ShopItem[] = [
  {
    id: 'rinne_juzu',
    name: '輪廻の数珠',
    kana: 'りんねのじゅず',
    desc: 'これを繰れば、職業を選び直して生まれ変われる。ただし、これまでの歩み（封印した妖怪・結界・ランク）はすべて消える。使うとなくなる。',
    category: 'consumable',
    game: 'collection',
    price: 500,
    max_hold: 1,
  },
];

export function shopItem(id: string): ShopItem | undefined {
  return SHOP_ITEMS.find((x) => x.id === id);
}

/** いま売っている品 */
export function itemsOnSale(nowMs = Date.now()): ShopItem[] {
  return SHOP_ITEMS.filter((x) =>
    (!x.on_sale_from || Date.parse(x.on_sale_from) <= nowMs) &&
    (!x.on_sale_until || nowMs < Date.parse(x.on_sale_until)));
}
