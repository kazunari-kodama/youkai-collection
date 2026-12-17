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
  /**
   * 持ち主。account（既定）= アカウント（youkai-shop-owned）、record = ゲームの記録（プレイヤー記録の record_attr）。
   * 還り札は依頼の報酬でも記録に入るので、買った分も同じ置き場に足す。
   */
  holder?: 'account' | 'record';
  record_attr?: string;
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
  {
    id: 'kaeri_fuda',
    name: '還り札',
    kana: 'かえりふだ',
    desc: '魂の気（五行）を問い直せる札。五つの問いにもう一度答えて、気を決め直す。経験値の相性が変わるだけで、強さは変わらない。',
    category: 'consumable',
    game: 'collection',
    price: 200,
    max_hold: 3,
    holder: 'record',
    record_attr: 'rebirth_charms',
  },
  {
    id: 'isogi_fuda',
    name: '急ぎ札',
    kana: 'いそぎふだ',
    desc: '札を投げたあと、妖怪の気が鎮まるのを待たずに次の札を投げられる。封印・契約の途中で待っている妖怪に一枚使う。使うとなくなる。',
    category: 'consumable',
    game: 'collection',
    price: 30,
    max_hold: 10,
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
