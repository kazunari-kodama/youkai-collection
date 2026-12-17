/**
 * クエスト（依頼）の定義。依頼はすべて妖怪屋の店主・朱野 番から受ける。
 *
 * 難度（grade）は壱〜伍の5段階で、受けるにはプレイヤーのランクが
 * 難度に対応するランク以上でなければならない（壱=C, 弐=B, 参=A, 肆=S, 伍=SS）。
 * ランクが上がるほど、難しい依頼を受けられるようになる。
 */

export type Faction = 'exorcist' | 'supernatural';
export type QuestKind = 'tutorial' | 'main' | 'story' | 'event' | 'sub';
export type Job = 'onmyoji' | 'kitoshi' | 'miko' | 'yojutsushi' | 'yamabushi' | 'jujutsushi';
export type Grade = 1 | 2 | 3 | 4 | 5;

import { YUKIONNA_YOKAI } from './events';

/** 進み具合を数える出来事。いまは封印・契約のみ */
export interface QuestEvent {
  type:     'capture';
  /** 計算配置（近くに湧く翡翠の人魂）かどうか */
  computed: boolean;
  youryoku: number;
  action:   'seal' | 'bond';
}

/**
 * 目標の種類
 *  - capture : 受注してからの封印・契約を数える（出来事で進む）
 *  - collect : 催しの限定妖怪を集めたか（図鑑の記録から数える。受注前に集めた分も数える）
 *  - visit   : 催しの立ち寄り所に立ったか（立ち寄りの記録から数える）
 */
export interface QuestObjective {
  id:     string;
  type:   'capture' | 'collect' | 'visit';
  count:  number;
  /** 陣営で言い回しを変える（祓い手=封印、招き手=契約） */
  label:  Record<Faction, string>;
  filter?: {
    computed?:    boolean;
    minYouryoku?: number;
    /** collect: この限定妖怪を数える */
    yokaiIds?:    string[];
    /** visit: この立ち寄り所 */
    spotId?:      string;
  };
}

export interface QuestDef {
  id:       string;
  kind:     QuestKind;
  grade:    Grade;
  title:    string;
  /** ロールの章の見出し（例：「陰陽の章 一」）。依頼帳の札に出す */
  chapter?: string;
  summary:  string;
  requires?: {
    quests?:  string[];
    faction?: Faction;
    /** ロールの章。ほかのロールの依頼帳には出さない */
    job?:     Job;
    /** 催しの物語。その催しを解放した端末の依頼帳にだけ出す */
    event?:   string;
  };
  objectives: QuestObjective[];
  rewards: {
    exp:    number;
    title?: string;
    /** 物語の品。妖怪屋の「品の棚」に飾られる。絵は frontend/assets/items/<id>.webp */
    item?:  QuestItem;
    /** 現地で使える特典。報告後に「特典の券」として出て、店で見せて使用済みにする（1回限り） */
    perk?:  QuestPerk;
    /** 還り札（魂の気を問い直す消費品）の枚数。docs/gogyo.md */
    charms?: number;
    /** 魄（ハク）。省くと経験値から 50〜300 魄（lib/haku.ts questHaku・docs/haku.md §4-1） */
    haku?: number;
  };
  /** 受注・報告のときにフロントで再生する場面の ID */
  scenes?: {
    accept?: string;
    report?: string;
  };
}

export interface QuestItem {
  id:   string;
  name: string;
  desc: string;
}

export interface QuestPerk {
  title:  string;
  detail: string;
  /** 使える場所 */
  where:  string;
}

export const GRADE_RANK: Record<Grade, string> = { 1: 'C', 2: 'B', 3: 'A', 4: 'S', 5: 'SS' };
export const GRADE_LABEL: Record<Grade, string> = { 1: '壱', 2: '弐', 3: '参', 4: '肆', 5: '伍' };

/** 同時に受けておける依頼の数（ランクが上がるほど増える） */
export const ACTIVE_LIMIT: Record<string, number> = { C: 2, B: 3, A: 4, S: 5, SS: 6 };

const both = (seal: string, bond: string): Record<Faction, string> => ({ exorcist: seal, supernatural: bond });

export const QUESTS: QuestDef[] = [
  {
    id: 'tutorial_first',
    kind: 'tutorial',
    grade: 1,
    title: 'はじめの一体',
    summary: '店の外を漂う翡翠色の人魂。あれは近くに湧いた小さな妖さ。ひとつ、相手をしておいで。',
    objectives: [{
      id: 'capture', type: 'capture', count: 1,
      label: both('翡翠の人魂（近くの妖）を1体、封印する', '翡翠の人魂（近くの妖）を1体、契約する'),
    }],
    rewards: {
      exp: 30,
      title: '妖怪屋の客',
      item: { id: 'hisui_kakera', name: '翡翠の欠片', desc: 'はじめて封じた人魂が残していった、翡翠色の小さな欠片。握ると、ほんのり温かい。' },
    },
    scenes: { accept: 'tutorial_accept', report: 'tutorial_report' },
  },
  {
    id: 'patrol_town',
    kind: 'main',
    grade: 1,
    title: '町の見回り',
    summary: '縫い目のほつれは、たいてい足元から始まる。近所を歩いて、小さな妖を三つ見てきておくれ。',
    requires: { quests: ['tutorial_first'] },
    objectives: [{
      id: 'capture', type: 'capture', count: 3, filter: { computed: true },
      label: both('翡翠の人魂を3体、封印する', '翡翠の人魂を3体、契約する'),
    }],
    rewards: {
      exp: 50,
      item: { id: 'hyoshigi', name: '見回りの拍子木', desc: '夜回りの拍子木。番いわく「綻びは音を嫌う」。打つと、小物の妖がそそくさと逃げていく。' },
    },
  },
  {
    id: 'rumor_fray',
    kind: 'main',
    grade: 2,
    title: '綻びの噂',
    summary: '近ごろ、伝承の残る土地で妙な噂が立っている。名のある妖が騒いでいるらしい。確かめてきておくれ。',
    requires: { quests: ['patrol_town'] },
    objectives: [{
      id: 'capture', type: 'capture', count: 2, filter: { minYouryoku: 2 },
      label: both('妖力2以上の妖を2体、封印する', '妖力2以上の妖を2体、契約する'),
    }],
    rewards: {
      exp: 120,
      title: '綻びを見た者',
      charms: 1,
      item: { id: 'hokorobi_ito', name: '綻びの糸', desc: '世の縫い目から抜け落ちた糸。見るたびに色が変わり、端はほどけて光になっている。' },
    },
  },
  {
    id: 'kaname_first',
    kind: 'main',
    grade: 3,
    title: '要の地へ',
    summary: '縫い目には要（かなめ）がある。そこに棲む格の高い妖に、あんたの腕を見せてやりな。',
    requires: { quests: ['rumor_fray'] },
    objectives: [{
      id: 'capture', type: 'capture', count: 1, filter: { minYouryoku: 3 },
      label: both('妖力3以上の妖を1体、封印する', '妖力3以上の妖を1体、契約する'),
    }],
    rewards: {
      exp: 300,
      title: '要を知る者',
      item: { id: 'kaname_kakera', name: '要石のかけら', desc: '縫い目の要を押さえる石の、ほんのひとかけ。注連縄の切れ端が、まだ結ばれている。' },
    },
  },

  // ---- ロールの章 第一章（はじめの一体を終えると、自分のロールの章だけが開く） ----
  {
    id: 'onmyoji_1',
    kind: 'story',
    grade: 1,
    chapter: '陰陽の章 一',
    title: '式の紙',
    summary: '棚の紙人形が、ひとりでに動いた。百年前の客の忘れ物らしい。式を連れて人魂を封じ、その動きを覚えさせておくれ。',
    requires: { quests: ['tutorial_first'], job: 'onmyoji' },
    objectives: [{
      id: 'capture', type: 'capture', count: 2, filter: { computed: true },
      label: both('式を連れて、翡翠の人魂を2体封印する', '式を連れて、翡翠の人魂を2体契約する'),
    }],
    rewards: {
      exp: 60,
      title: '式を拾った者',
      item: { id: 'shiki_kami', name: '式の紙', desc: '百年前の客が置いていった紙人形。式の動きを覚えたのか、ときどき勝手に寝返りを打つ。' },
    },
    scenes: { accept: 'onmyoji_1_accept', report: 'onmyoji_1_report' },
  },
  {
    id: 'kitoshi_1',
    kind: 'story',
    grade: 1,
    chapter: '祈祷の章 一',
    title: '家鳴りの家',
    summary: '町はずれのタエさんから手紙が来た。夜ごと家が鳴って眠れないそうだ。護符を書いて、家に寄ってくる小物を鎮めておくれ。',
    requires: { quests: ['tutorial_first'], job: 'kitoshi' },
    objectives: [{
      id: 'capture', type: 'capture', count: 2, filter: { computed: true },
      label: both('家のまわりを清める（翡翠の人魂を2体、封印する）', '家のまわりを清める（翡翠の人魂を2体、契約する）'),
    }],
    rewards: {
      exp: 60,
      title: '護符を書いた者',
      item: { id: 'yanari_gofu', name: '家鳴り封じの護符', desc: 'タエさんの家に貼った護符の写し。あの夜から、家はもう鳴らないそうだ。' },
    },
    scenes: { accept: 'kitoshi_1_accept', report: 'kitoshi_1_report' },
  },
  {
    id: 'miko_1',
    kind: 'story',
    grade: 1,
    chapter: '神子の章 一',
    title: '布の下の鏡',
    summary: '店主の帯に下がる、布に包まれた手鏡。その鏡が、あなたにだけ何かを囁く。声の導くままに、迷う灯を鎮めておくれ。',
    requires: { quests: ['tutorial_first'], job: 'miko' },
    objectives: [{
      id: 'capture', type: 'capture', count: 2, filter: { computed: true },
      label: both('声の導く灯（翡翠の人魂）を2体、封印する', '声の導く灯（翡翠の人魂）を2体、契約する'),
    }],
    rewards: {
      exp: 60,
      title: '声を聴いた者',
      item: { id: 'kagami_nuno', name: '鏡包みの端切れ', desc: '番の手鏡を包む古布の端切れ。折り目の奥から、かすかに銀の光が漏れる。' },
    },
    scenes: { accept: 'miko_1_accept', report: 'miko_1_report' },
  },
  {
    id: 'yojutsushi_1',
    kind: 'story',
    grade: 1,
    chapter: '妖術の章 一',
    title: '拗ねた提灯',
    summary: '店の隅で埃をかぶった提灯の付喪神・灯丸。何十年も灯されていないと拗ねている。取引をまとめて、夜の町を見せてやっておくれ。',
    requires: { quests: ['tutorial_first'], job: 'yojutsushi' },
    objectives: [{
      id: 'capture', type: 'capture', count: 2, filter: { computed: true },
      label: both('灯丸を連れて、翡翠の人魂を2体封印する', '灯丸を連れて、翡翠の人魂を2体契約する'),
    }],
    rewards: {
      exp: 60,
      title: '灯丸の相棒',
      item: { id: 'tomoshi_rousoku', name: '灯丸の燃えさし', desc: '何十年ぶりに灯丸へ灯した蝋燭の燃えさし。消してもしばらく、小さな火が残る。' },
    },
    scenes: { accept: 'yojutsushi_1_accept', report: 'yojutsushi_1_report' },
  },
  {
    id: 'yamabushi_1',
    kind: 'story',
    grade: 1,
    chapter: '山伏の章 一',
    title: '草鞋の紐',
    summary: '里開きの環いわく「山伏なら、まず歩け」。いつもと違う道を歩いて、出会った灯と三つ結んでおいで。',
    requires: { quests: ['tutorial_first'], job: 'yamabushi' },
    objectives: [{
      id: 'capture', type: 'capture', count: 3, filter: { computed: true },
      label: both('歩いて出会った翡翠の人魂を3体、封印する', '歩いて出会った翡翠の人魂を3体、契約する'),
    }],
    rewards: {
      exp: 60,
      title: '歩き出した者',
      item: { id: 'waraji_himo', name: '草鞋の紐', desc: 'いつもと違う道を歩いた日の草鞋の紐。環が結んでくれた紙の守りが付いている。' },
    },
    scenes: { accept: 'yamabushi_1_accept', report: 'yamabushi_1_report' },
  },
  {
    id: 'jujutsushi_1',
    kind: 'story',
    grade: 1,
    chapter: '呪術の章 一',
    title: '名を写す',
    summary: '店の奥から出てきた、白紙ばかりの古い帳面。妖に触れると紋が浮かぶという。人魂と結んで、その紋を写し取っておくれ。',
    requires: { quests: ['tutorial_first'], job: 'jujutsushi' },
    objectives: [{
      id: 'capture', type: 'capture', count: 2, filter: { computed: true },
      label: both('翡翠の人魂を2体封印し、紋を写す', '翡翠の人魂を2体契約し、紋を写す'),
    }],
    rewards: {
      exp: 60,
      title: '紋を写した者',
      item: { id: 'mon_utsushi', name: '紋写しの一葉', desc: '白紙の帳面から外れた一枚。妖に触れたとき浮かんだ紋が、まだ淡く光っている。' },
    },
    scenes: { accept: 'jujutsushi_1_accept', report: 'jujutsushi_1_report' },
  },

  // ---- 催し：松之山温泉 雪女まつり 2027「鏡ヶ池の雪女」（解放した端末だけに出る。同時受注数に数えない） ----
  {
    id: 'yuki_1',
    kind: 'event',
    grade: 1,
    chapter: '雪女まつり',
    title: '雪の便り',
    summary: '松之山から便りが届いた。雪は積もったのに、姫が還ってこないそうだ。まずは湯の街を歩いて、様子を見ておいで。',
    requires: { event: 'yukionna2027' },
    objectives: [{
      id: 'visit', type: 'visit', count: 1, filter: { spotId: 'onsengai' },
      label: both('松之山温泉の湯の街に立ち寄る', '松之山温泉の湯の街に立ち寄る'),
    }],
    rewards: {
      exp: 40,
      item: { id: 'yuki_tayori', name: '雪の便り', desc: '松之山から届いた便り。開いても字は見えないのに、読むと雪の匂いがする。' },
    },
    scenes: { accept: 'yuki_1_accept', report: 'yuki_1_report' },
  },
  {
    id: 'yuki_2',
    kind: 'event',
    grade: 1,
    chapter: '雪女まつり',
    title: '先触れ',
    summary: '行列のいちばん前を歩くのは、雪太郎。囲炉裏の匂いのする店に、小さな足跡が続いているそうだ。',
    requires: { quests: ['yuki_1'], event: 'yukionna2027' },
    objectives: [{
      id: 'yukitaro', type: 'collect', count: 1, filter: { yokaiIds: [YUKIONNA_YOKAI.yukitaro] },
      label: both('雪太郎を鎮めて、姫のもとへ送る', '雪太郎と契って、行列に迎える'),
    }],
    rewards: {
      exp: 40,
      item: { id: 'yukitaro_chochin', name: '雪太郎の小提灯', desc: '先触れの雪太郎が提げていた小さな提灯。雪をかぶっても、火は消えない。' },
    },
    scenes: { accept: 'yuki_2_accept', report: 'yuki_2_report' },
  },
  {
    id: 'yuki_3',
    kind: 'event',
    grade: 1,
    chapter: '雪女まつり',
    title: '湯気の献上',
    summary: '湯に触れれば消える、つらら女房。けれど松之山では、湯に入っても溶けない娘だと語られる。湯気の立つ店を訪ねておくれ。',
    requires: { quests: ['yuki_2'], event: 'yukionna2027' },
    objectives: [{
      id: 'tsurara', type: 'collect', count: 1, filter: { yokaiIds: [YUKIONNA_YOKAI.tsurara] },
      label: both('つらら女房を鎮めて、姫のもとへ送る', 'つらら女房と契って、行列に迎える'),
    }],
    rewards: {
      exp: 40,
      item: { id: 'tsurara_kanzashi', name: '氷柱の簪', desc: 'つらら女房が湯気の礼に挿してくれた簪。湯気を当てても溶けない。' },
    },
    scenes: { accept: 'yuki_3_accept', report: 'yuki_3_report' },
  },
  {
    id: 'yuki_4',
    kind: 'event',
    grade: 1,
    chapter: '雪女まつり',
    title: '雪解けの使い',
    summary: '白く小さく、手に取ると溶ける雪虫。姫の季節の終わりを知らせる子らだ。数が多いから、見失わないように。',
    requires: { quests: ['yuki_3'], event: 'yukionna2027' },
    objectives: [{
      id: 'yukimushi', type: 'collect', count: 1, filter: { yokaiIds: [YUKIONNA_YOKAI.yukimushi] },
      label: both('雪虫を鎮めて、姫のもとへ送る', '雪虫と契って、行列に迎える'),
    }],
    rewards: {
      exp: 40,
      item: { id: 'yukimushi_hane', name: '雪虫の羽', desc: '手に取れば溶けるはずの雪虫が、一枚だけ残していった羽。' },
    },
    scenes: { accept: 'yuki_4_accept', report: 'yuki_4_report' },
  },
  {
    id: 'yuki_5',
    kind: 'event',
    grade: 1,
    chapter: '雪女まつり',
    title: '雪呼び',
    summary: '湯の街の眷属がそろったら、手鏡に冬の空を映してごらん。呼ばれねば来ない姫が、きっと還ってくる。',
    requires: { quests: ['yuki_4'], event: 'yukionna2027' },
    objectives: [{
      id: 'hime', type: 'collect', count: 1, filter: { yokaiIds: [YUKIONNA_YOKAI.hime] },
      label: both('眷属をすべてそろえ、雪呼びの姫を迎える', '眷属をすべてそろえ、雪呼びの姫と契る'),
    }],
    rewards: {
      exp: 100,
      haku: 300, // スタンプラリー達成（docs/haku.md §4-1）
      title: '雪呼びの客',
      item: { id: 'beni_suisen', name: '紅水仙', desc: '雪呼びの姫が手鏡に添えた一輪。冬のあいだ、しおれずに咲き続けるという。' },
      perk: { title: '雪呼びの記念品', detail: '松之山温泉のビジターセンターでこの券を見せると、雪女のノベルティと引き換えられます（1回限り・会期中）。', where: '松之山温泉 ビジターセンター' },
    },
    scenes: { accept: 'yuki_5_accept', report: 'yuki_5_report' },
  },
];

export const QUEST_BY_ID: Record<string, QuestDef> = Object.fromEntries(QUESTS.map((q) => [q.id, q]));
