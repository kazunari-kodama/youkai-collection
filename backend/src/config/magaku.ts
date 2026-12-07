/**
 * 第三勢力「禍工（まがく）」の定義。
 *
 * 禍工は妖怪ではない。人が捨て、壊し、気にも留めなかったものが、語られなくなった土地に
 * 溜まって形をとった「人の悪意の写し」。祓い手（人の良心）も招き手（自然の抗い）も、
 * 同じ相手として退治する（封印も契約もしない）。
 *
 *  - 各都道府県の栄えた場所に1体ずつ現れ、半径 RADIUS_M の範囲を穢す（範囲内の全員に悪影響）
 *  - 全員で共有の穢れ値（MAX_HP）を削る。1回の退治で術力 ATTACK_COST、1人1日 DAILY_HITS 回まで
 *  - 禍工の NEAR_M 以内での一撃は NEAR_DAMAGE、範囲内のどこからでも 1
 *  - 退治から RESPAWN_DAYS 日後、同じ県の別の場所に別の禍工として戻ってくる
 * しくみは lib/magaku.ts、API は handlers/magaku*.ts。
 */

/** 穢れの効果
 *  - regen  : 術力の回復が半分
 *  - cost   : 術に使う術力が 1.5 倍
 *  - trials : 封印・契約に要る回数 +1
 */
export type MagakuDebuff = 'regen' | 'cost' | 'trials';

export const DEBUFF_LABEL: Record<MagakuDebuff, string> = {
  regen:  '術力の回復が半分になる',
  cost:   '術に使う術力が1.5倍になる',
  trials: '封印・契約に要る回数が1増える',
};

export interface MagakuType {
  id:     string;
  name:   string;
  kana:   string;
  /** 映しているもの（一言） */
  theme:  string;
  /** 由来（説明文） */
  lore:   string;
  debuff: MagakuDebuff;
}

export const MAGAKU_TYPES: MagakuType[] = [
  {
    id: 'dongara', name: '呑殻', kana: 'どんがら', theme: '海を埋める使い捨ての殻', debuff: 'regen',
    lore: '捨てられた容器や袋を呑みこみ、呑みこむほど膨れる。腹の中では、砕けた粒が絶えず擦れ合う音がする。通ったあとの水際には、もう貝も蟹も寄りつかない。',
  },
  {
    id: 'susu_usobuki', name: '煤嘯', kana: 'すすうそぶき', theme: '空を濁す煤と排気', debuff: 'regen',
    lore: '車の列と煙突の吐いた息が、谷あいに溜まって形をとった。うそぶくたびに黒い霞が広がり、近くにいる者の息を浅くする。',
  },
  {
    id: 'oridoro', name: '澱泥', kana: 'おりどろ', theme: '川底に沈む濁り', debuff: 'regen',
    lore: '流され続けた排水が、川の底で澱となって固まった。虹色の膜をまとい、触れた水を鈍色に変える。かつて棲んでいた河童の名を、もう誰も覚えていない。',
  },
  {
    id: 'karimukuro', name: '刈骸', kana: 'かりむくろ', theme: '削られた山と森の骸', debuff: 'trials',
    lore: '切り倒された木の根と、山を削った刃が絡み合って立ち上がった。歩くたびに土地の縫い目を踏み抜き、そこにいた妖の足場を崩していく。',
  },
  {
    id: 'fuyatou', name: '不夜灯', kana: 'ふやとう', theme: '夜を奪う消えない灯', debuff: 'trials',
    lore: '眠らない街の灯が寄り集まった、首の長い灯籠のような影。照らされた場所からは闇が消え、闇に棲むものたちは行き場を失う。',
  },
  {
    id: 'mubougun', name: '無貌群', kana: 'むぼうぐん', theme: '顔のない無関心の群れ', debuff: 'trials',
    lore: 'うつむいたまま歩き過ぎる人影が、いつのまにか一つの群れになった。顔はない。誰かが倒れても、群れは止まらない。',
  },
  {
    id: 'enjoumushi', name: '炎上蟲', kana: 'えんじょうむし', theme: '画面から湧く悪意', debuff: 'cost',
    lore: '光る画面の隙間から湧き出す、羽音の群れ。誰かを嘲る言葉を餌に増え、群れが通った場所では、小さな火種がいつまでも燻り続ける。',
  },
  {
    id: 'sensute', name: '千捨', kana: 'せんすて', theme: '使い捨てられた物の山', debuff: 'cost',
    lore: '一度も大事にされなかった服や道具が、積もり積もって動き出した。付喪神になるほど長く使われた物は、一つも混じっていない。',
  },
  {
    id: 'shakushin', name: '灼蜃', kana: 'しゃくしん', theme: '焼けた舗道の陽炎', debuff: 'cost',
    lore: '照り返す舗道と吐き出された熱が、陽炎の中に像を結んだ。蜃のように幻を見せ、近づく者の力をじりじりと奪う。',
  },
  {
    id: 'suikinbiru', name: '吸金蛭', kana: 'すいきんびる', theme: '奪い続ける強欲', debuff: 'cost',
    lore: '誰かから奪うことしか考えなかった欲が、ぬめる蛭の姿になった。吸っても吸っても満たされず、吸われた者は少しずつ色を失う。',
  },
];

export const MAGAKU_TYPE_BY_ID: Record<string, MagakuType> = Object.fromEntries(MAGAKU_TYPES.map((t) => [t.id, t]));

/** 各都道府県の、禍工が現れる栄えた場所（県庁所在地の中心街など）。複数あれば出現のたびにどれかを選ぶ */
export interface PrefPoint { name: string; lat: number; lon: number }
export interface PrefDef { code: string; name: string; points: PrefPoint[] }

export const MAGAKU_PREFS: PrefDef[] = [
  { code: '01', name: '北海道', points: [{ name: '札幌駅', lat: 43.0687, lon: 141.3508 }, { name: 'すすきの', lat: 43.0556, lon: 141.3530 }] },
  { code: '02', name: '青森県', points: [{ name: '青森市の中心街', lat: 40.8170, lon: 140.7450 }] },
  { code: '03', name: '岩手県', points: [{ name: '盛岡駅', lat: 39.7016, lon: 141.1367 }] },
  { code: '04', name: '宮城県', points: [{ name: '仙台駅', lat: 38.2601, lon: 140.8822 }, { name: '一番町', lat: 38.2610, lon: 140.8700 }] },
  { code: '05', name: '秋田県', points: [{ name: '秋田駅', lat: 39.7170, lon: 140.1296 }] },
  { code: '06', name: '山形県', points: [{ name: '山形駅', lat: 38.2485, lon: 140.3280 }] },
  { code: '07', name: '福島県', points: [{ name: '郡山駅', lat: 37.3984, lon: 140.3887 }, { name: '福島駅', lat: 37.7544, lon: 140.4593 }] },
  { code: '08', name: '茨城県', points: [{ name: '水戸駅', lat: 36.3708, lon: 140.4763 }, { name: 'つくば駅', lat: 36.0828, lon: 140.1116 }] },
  { code: '09', name: '栃木県', points: [{ name: '宇都宮駅', lat: 36.5594, lon: 139.8985 }] },
  { code: '10', name: '群馬県', points: [{ name: '高崎駅', lat: 36.3228, lon: 139.0127 }, { name: '前橋駅', lat: 36.3833, lon: 139.0733 }] },
  { code: '11', name: '埼玉県', points: [{ name: '大宮駅', lat: 35.9064, lon: 139.6237 }, { name: '浦和駅', lat: 35.8584, lon: 139.6572 }] },
  { code: '12', name: '千葉県', points: [{ name: '千葉駅', lat: 35.6130, lon: 140.1135 }, { name: '船橋駅', lat: 35.7017, lon: 139.9853 }] },
  { code: '13', name: '東京都', points: [{ name: '新宿', lat: 35.6896, lon: 139.7006 }, { name: '渋谷', lat: 35.6580, lon: 139.7016 }, { name: '池袋', lat: 35.7295, lon: 139.7109 }, { name: '秋葉原', lat: 35.6984, lon: 139.7731 }] },
  { code: '14', name: '神奈川県', points: [{ name: '横浜駅', lat: 35.4658, lon: 139.6223 }, { name: '川崎駅', lat: 35.5313, lon: 139.6968 }] },
  { code: '15', name: '新潟県', points: [{ name: '新潟駅', lat: 37.9122, lon: 139.0619 }] },
  { code: '16', name: '富山県', points: [{ name: '富山駅', lat: 36.7013, lon: 137.2133 }] },
  { code: '17', name: '石川県', points: [{ name: '金沢 香林坊', lat: 36.5613, lon: 136.6562 }] },
  { code: '18', name: '福井県', points: [{ name: '福井駅', lat: 36.0619, lon: 136.2233 }] },
  { code: '19', name: '山梨県', points: [{ name: '甲府駅', lat: 35.6670, lon: 138.5689 }] },
  { code: '20', name: '長野県', points: [{ name: '長野駅', lat: 36.6431, lon: 138.1886 }, { name: '松本駅', lat: 36.2311, lon: 137.9645 }] },
  { code: '21', name: '岐阜県', points: [{ name: '岐阜駅', lat: 35.4091, lon: 136.7565 }] },
  { code: '22', name: '静岡県', points: [{ name: '静岡駅', lat: 34.9760, lon: 138.3880 }, { name: '浜松駅', lat: 34.7038, lon: 137.7350 }] },
  { code: '23', name: '愛知県', points: [{ name: '名古屋駅', lat: 35.1709, lon: 136.8815 }, { name: '栄', lat: 35.1700, lon: 136.9086 }] },
  { code: '24', name: '三重県', points: [{ name: '四日市', lat: 34.9658, lon: 136.6180 }, { name: '津', lat: 34.7330, lon: 136.4950 }] },
  { code: '25', name: '滋賀県', points: [{ name: '草津駅', lat: 35.0225, lon: 135.9606 }] },
  { code: '26', name: '京都府', points: [{ name: '京都駅', lat: 34.9858, lon: 135.7588 }, { name: '四条河原町', lat: 35.0037, lon: 135.7690 }] },
  { code: '27', name: '大阪府', points: [{ name: '梅田', lat: 34.7025, lon: 135.4959 }, { name: '難波', lat: 34.6659, lon: 135.5013 }, { name: '天王寺', lat: 34.6465, lon: 135.5133 }] },
  { code: '28', name: '兵庫県', points: [{ name: '三宮', lat: 34.6990, lon: 135.1930 }, { name: '姫路駅', lat: 34.8266, lon: 134.6905 }] },
  { code: '29', name: '奈良県', points: [{ name: '奈良駅', lat: 34.6851, lon: 135.8050 }] },
  { code: '30', name: '和歌山県', points: [{ name: '和歌山駅', lat: 34.2323, lon: 135.1910 }] },
  { code: '31', name: '鳥取県', points: [{ name: '鳥取駅', lat: 35.4939, lon: 134.2257 }] },
  { code: '32', name: '島根県', points: [{ name: '松江駅', lat: 35.4620, lon: 133.0660 }] },
  { code: '33', name: '岡山県', points: [{ name: '岡山駅', lat: 34.6664, lon: 133.9177 }] },
  { code: '34', name: '広島県', points: [{ name: '広島 八丁堀', lat: 34.3940, lon: 132.4600 }, { name: '広島駅', lat: 34.3976, lon: 132.4754 }] },
  { code: '35', name: '山口県', points: [{ name: '山口駅', lat: 34.1717, lon: 131.4807 }] },
  { code: '36', name: '徳島県', points: [{ name: '徳島駅', lat: 34.0745, lon: 134.5513 }] },
  { code: '37', name: '香川県', points: [{ name: '高松 瓦町', lat: 34.3367, lon: 134.0545 }] },
  { code: '38', name: '愛媛県', points: [{ name: '松山 大街道', lat: 33.8417, lon: 132.7710 }] },
  { code: '39', name: '高知県', points: [{ name: '高知駅', lat: 33.5672, lon: 133.5435 }] },
  { code: '40', name: '福岡県', points: [{ name: '博多駅', lat: 33.5897, lon: 130.4207 }, { name: '天神', lat: 33.5916, lon: 130.3989 }, { name: '小倉駅', lat: 33.8868, lon: 130.8826 }] },
  { code: '41', name: '佐賀県', points: [{ name: '佐賀駅', lat: 33.2644, lon: 130.2972 }] },
  { code: '42', name: '長崎県', points: [{ name: '長崎 浜町', lat: 32.7440, lon: 129.8790 }] },
  { code: '43', name: '熊本県', points: [{ name: '熊本 下通', lat: 32.8017, lon: 130.7115 }] },
  { code: '44', name: '大分県', points: [{ name: '大分駅', lat: 33.2300, lon: 131.6066 }] },
  { code: '45', name: '宮崎県', points: [{ name: '宮崎駅', lat: 31.9159, lon: 131.4320 }] },
  { code: '46', name: '鹿児島県', points: [{ name: '鹿児島 天文館', lat: 31.5880, lon: 130.5500 }] },
  { code: '47', name: '沖縄県', points: [{ name: '那覇 国際通り', lat: 26.2160, lon: 127.6920 }] },
];

export const MAGAKU_PREF_BY_CODE: Record<string, PrefDef> = Object.fromEntries(MAGAKU_PREFS.map((p) => [p.code, p]));

export const MAGAKU = {
  /** 共有の穢れ値 */
  MAX_HP: 100,
  /** 穢れの範囲（m） */
  RADIUS_M: 35_000,
  /** 1回の退治に使う術力 */
  ATTACK_COST: 20,
  /** 1人1日（日本時間）の退治の回数 */
  DAILY_HITS: 5,
  /** 禍工のそばと認める距離（m）と、そこでの一撃 */
  NEAR_M: 1_000,
  NEAR_DAMAGE: 3,
  /** 退治から復活までの日数 */
  RESPAWN_DAYS: 7,
  /** 出現地点を中心から散らす距離（m） */
  JITTER_M: 1_200,
  /** 一撃で得る経験値（削った量 × この値） */
  EXP_PER_DAMAGE: 2,
  /** 退治されたとき、関わった全員が得る経験値 */
  DEFEAT_EXP: 20,
  /** とどめを刺した人・一番多く削った人の称号 */
  TITLE_LAST_HIT: '禍断ち',
  TITLE_TOP: '穢れ払いの要',
  /** 位置を最後に確かめてから、穢れの効果が続く時間（ms）。範囲を出たら、次に位置を送ったときに消える */
  DEBUFF_TTL_MS: 30 * 60_000,
} as const;
