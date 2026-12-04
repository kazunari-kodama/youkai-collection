/**
 * 催し（期間・場所の決まったオリジナル物語）の定義。
 *
 * 催しは、既存のスタンプラリー（kodama_db の rally_key）の上に乗る。
 *  - 限定妖怪 … kodama_db に rally_key = 催しの rallyKey で登録する（座標は各店・各所）
 *  - 結びの妖怪 … finaleYokaiId。ほかの限定妖怪をすべて集めると、会場のどこでも現れる
 *  - 立ち寄り所 … spots。妖怪はいないが、そこに立つと物語が進む場所
 *  - 有料の催しは、解放（Stripe 決済、または引換コード）した端末だけが遊べる
 * 依頼（物語）は config/quests.ts に kind: 'event' で置く。
 */

export interface EventSpot {
  id:      string;
  name:    string;
  /** 一言の説明（地図のポップアップに出す） */
  note?:   string;
  lat:     number;
  lon:     number;
  /** 立ち寄りと認める距離（m）。雪道や建物の中を考えて、妖怪（20m）より広く取る */
  radius:  number;
  /** 立ち寄ったときにフロントで再生する場面 ID */
  scene?:  string;
}

export interface EventDef {
  id:        string;
  title:     string;
  subtitle?: string;
  /** 会場の名前（「松之山温泉」など） */
  place:     string;
  rallyKey:  string;
  /** 有料なら、解放した端末だけが遊べる */
  paid:      boolean;
  /** 画面に出す値段。Stripe の価格（SSM の価格 ID）と必ず揃える */
  priceLabel?: string;
  /** この時刻から催しの案内を出し、解放（購入）を受け付ける */
  visibleFrom: string;
  /** 限定妖怪・立ち寄り所が反応する期間（この間しか集められない） */
  startsAt:  string;
  endsAt:    string;
  /** 会場の範囲。結びの妖怪は、この円の中ならどこでも現れる */
  area:      { lat: number; lon: number; radiusM: number };
  finaleYokaiId?: string;
  spots:     EventSpot[];
  /** 解放したときに再生する場面 */
  openScene?: string;
  /** 期間外でも遊べるテスト用端末の deviceId（SSM の StringList） */
  testersParam?: string;
}

// 座標はすべて仮置き。現地の打合せで店舗と順路が決まったら差し替える（docs/events.md）
const MATSUNOYAMA = { lat: 37.1012, lon: 138.6132 };

export const EVENTS: EventDef[] = [
  {
    id: 'yukionna2027',
    title: '鏡ヶ池の雪女',
    subtitle: '雪呼びの姫と眷属たち',
    place: '松之山温泉',
    rallyKey: 'yukionna2027',
    paid: true,
    priceLabel: '500円',
    // 1月中に公開し、3月末まで松之山温泉で期間開催する（雪女まつり当日 2/13 はその山場）
    visibleFrom: '2027-01-15T00:00:00+09:00',
    startsAt:    '2027-01-15T00:00:00+09:00',
    endsAt:      '2027-04-01T00:00:00+09:00',
    area: { ...MATSUNOYAMA, radiusM: 3000 },
    finaleYokaiId: 'yukionna2027_hime',
    spots: [
      {
        id: 'kagami_no_yu',
        name: '凌雲閣「鏡の湯」',
        note: '姫の道行きの出発地。源泉の名は鏡ヶ池にちなむ',
        lat: 37.0965, lon: 138.6050, radius: 80,
        scene: 'yuki_spot_kagami_no_yu',
      },
      {
        id: 'onsengai',
        name: '松之山温泉 湯の街',
        note: '眷属たちが散らばった温泉街',
        lat: MATSUNOYAMA.lat, lon: MATSUNOYAMA.lon, radius: 120,
        scene: 'yuki_spot_onsengai',
      },
    ],
    openScene: 'yuki_open',
    testersParam: '/youkai-collection/events/testers',
  },
];

export const EVENT_BY_ID: Record<string, EventDef> = Object.fromEntries(EVENTS.map((e) => [e.id, e]));
export const EVENT_BY_RALLY: Record<string, EventDef> = Object.fromEntries(EVENTS.map((e) => [e.rallyKey, e]));

/** 限定妖怪の ID（kodama_db に、この ID と rally_key で登録する） */
export const YUKIONNA_YOKAI = {
  yukitaro:  'yukionna2027_yukitaro',
  tsurara:   'yukionna2027_tsurara',
  yukimushi: 'yukionna2027_yukimushi',
  hime:      'yukionna2027_hime',
} as const;

export type EventPhase = 'hidden' | 'upcoming' | 'open' | 'ended';

/** いまが催しのどの段階か */
export function eventPhase(def: EventDef, now: Date = new Date()): EventPhase {
  const t = now.getTime();
  if (t < Date.parse(def.visibleFrom)) return 'hidden';
  if (t < Date.parse(def.startsAt)) return 'upcoming';
  if (t < Date.parse(def.endsAt)) return 'open';
  return 'ended';
}
