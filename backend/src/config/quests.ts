/**
 * クエスト（依頼）の定義。依頼はすべて妖怪屋の店主・朱野 番から受ける。
 *
 * 難度（grade）は壱〜伍の5段階で、受けるにはプレイヤーのランクが
 * 難度に対応するランク以上でなければならない（壱=C, 弐=B, 参=A, 肆=S, 伍=SS）。
 * ランクが上がるほど、難しい依頼を受けられるようになる。
 */

export type Faction = 'exorcist' | 'supernatural';
export type QuestKind = 'tutorial' | 'main' | 'sub';
export type Grade = 1 | 2 | 3 | 4 | 5;

/** 進み具合を数える出来事。いまは封印・契約のみ */
export interface QuestEvent {
  type:     'capture';
  /** 計算配置（近くに湧く翡翠の人魂）かどうか */
  computed: boolean;
  youryoku: number;
  action:   'seal' | 'bond';
}

export interface QuestObjective {
  id:     string;
  type:   'capture';
  count:  number;
  /** 陣営で言い回しを変える（祓い手=封印、招き手=契約） */
  label:  Record<Faction, string>;
  filter?: {
    computed?:    boolean;
    minYouryoku?: number;
  };
}

export interface QuestDef {
  id:       string;
  kind:     QuestKind;
  grade:    Grade;
  title:    string;
  summary:  string;
  requires?: {
    quests?:  string[];
    faction?: Faction;
  };
  objectives: QuestObjective[];
  rewards: {
    exp:    number;
    title?: string;
  };
  /** 受注・報告のときにフロントで再生する場面の ID */
  scenes?: {
    accept?: string;
    report?: string;
  };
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
    rewards: { exp: 30, title: '妖怪屋の客' },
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
    rewards: { exp: 50 },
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
    rewards: { exp: 120, title: '綻びを見た者' },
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
    rewards: { exp: 300, title: '要を知る者' },
  },
];

export const QUEST_BY_ID: Record<string, QuestDef> = Object.fromEntries(QUESTS.map((q) => [q.id, q]));
