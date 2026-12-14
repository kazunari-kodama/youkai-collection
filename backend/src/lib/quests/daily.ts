/**
 * 今日のおつとめ（デイリークエスト）の定義と判定。純粋関数だけを置く（テスト: test/daily.test.ts）。
 *
 * - 日本時間の日付ごとに、端末ごとに3つ選ぶ（端末IDと日付から決まるので、記録が無くても同じものが出る）
 * - 受注は要らない。出来事（封印・契約、歩いた距離、使い）で勝手に進む
 * - 果たしたものを1つずつ受け取る。3つとも受け取ると皆勤の褒美（DAILY_BONUS）
 * - 記録は youkai-quest-progress の quest_id = `daily#<日付>` の行。数は p_<task_id>、受け取り済みは claimed（文字列の集合）
 *
 * 仕様: docs/quests.md「今日のおつとめ」
 */
import crypto from 'node:crypto';

export type Faction = 'exorcist' | 'supernatural';

export type DailyEvent =
  | { type: 'capture'; computed: boolean; youryoku: number }
  | { type: 'walk'; meters: number }
  | { type: 'errand' };

export interface DailyTask {
  id: string;
  /** 数える出来事 */
  on: DailyEvent['type'];
  /** 達成に要る数（walk はメートル） */
  count: number;
  label: Record<Faction, string>;
  filter?: { computed?: boolean; minYouryoku?: number };
  rewards: { exp: number; haku: number };
}

const both = (seal: string, bond: string): Record<Faction, string> => ({ exorcist: seal, supernatural: bond });
const same = (s: string): Record<Faction, string> => ({ exorcist: s, supernatural: s });

export const DAILY_TASKS: DailyTask[] = [
  { id: 'cap_any3', on: 'capture', count: 3, label: both('妖怪を3体、封印する', '妖怪を3体、契約する'), rewards: { exp: 10, haku: 10 } },
  { id: 'cap_hisui2', on: 'capture', count: 2, filter: { computed: true },
    label: both('翡翠の人魂を2体、封印する', '翡翠の人魂を2体、契約する'), rewards: { exp: 10, haku: 10 } },
  { id: 'cap_strong1', on: 'capture', count: 1, filter: { minYouryoku: 2 },
    label: both('妖力2以上の妖怪を1体、封印する', '妖力2以上の妖怪を1体、契約する'), rewards: { exp: 10, haku: 10 } },
  { id: 'walk_1k', on: 'walk', count: 1000, label: same('地図を開いたまま1km歩く'), rewards: { exp: 10, haku: 10 } },
  { id: 'walk_2k', on: 'walk', count: 2000, label: same('地図を開いたまま2km歩く'), rewards: { exp: 10, haku: 10 } },
  { id: 'errand1', on: 'errand', count: 1, label: same('妖怪を使いに出す'), rewards: { exp: 10, haku: 10 } },
];
export const DAILY_TASK_BY_ID: Record<string, DailyTask> = Object.fromEntries(DAILY_TASKS.map((t) => [t.id, t]));

/** 3つとも受け取ったときの褒美 */
export const DAILY_BONUS = { id: 'bonus', exp: 20, haku: 20 } as const;

/**
 * その日の3つ。枠ごとに候補から1つ選ぶ（封印・契約／歩く・使い／もう一つの封印・契約）。
 * 枠1と枠3が同じものにならないよう、枠3は枠1以外から選ぶ。
 */
const SLOT1 = ['cap_any3', 'cap_hisui2'];
const SLOT2 = ['walk_1k', 'walk_2k', 'errand1'];
const SLOT3 = ['cap_strong1', 'cap_any3', 'cap_hisui2'];

export function pickDailyTasks(deviceId: string, date: string): DailyTask[] {
  const h = crypto.createHash('sha256').update(`daily|${deviceId}|${date}`).digest();
  const a = SLOT1[h[0] % SLOT1.length];
  const b = SLOT2[h[1] % SLOT2.length];
  const rest = SLOT3.filter((id) => id !== a);
  const c = rest[h[2] % rest.length];
  return [a, b, c].map((id) => DAILY_TASK_BY_ID[id]);
}

/** その出来事で、そのおつとめがいくつ進むか（進まなければ 0） */
export function dailyIncrement(task: DailyTask, ev: DailyEvent): number {
  if (task.on !== ev.type) return 0;
  if (ev.type === 'walk') return Math.max(0, Math.round(ev.meters));
  if (ev.type === 'errand') return 1;
  const f = task.filter ?? {};
  if (f.computed !== undefined && f.computed !== ev.computed) return 0;
  if (f.minYouryoku !== undefined && ev.youryoku < f.minYouryoku) return 0;
  return 1;
}

/** 記録の属性名（進み具合） */
export const progressAttr = (taskId: string) => `p_${taskId}`;

export interface DailyRecord {
  [k: string]: unknown;
  claimed?: Set<string> | string[];
}

export interface DailyTaskView {
  id: string;
  label: string;
  count: number;
  current: number;
  /** walk はメートルなので、画面では km で出す */
  unit: 'count' | 'm';
  state: 'active' | 'ready' | 'claimed';
  rewards: { exp: number; haku: number };
}

export interface DailyView {
  date: string;
  tasks: DailyTaskView[];
  bonus: { exp: number; haku: number; state: 'locked' | 'ready' | 'claimed' };
}

function claimedSet(rec: DailyRecord | undefined): Set<string> {
  const c = rec?.claimed;
  if (!c) return new Set();
  return new Set(c instanceof Set ? [...c] : c);
}

export function toDailyView(deviceId: string, date: string, faction: Faction, rec: DailyRecord | undefined): DailyView {
  const claimed = claimedSet(rec);
  const tasks = pickDailyTasks(deviceId, date).map((t): DailyTaskView => {
    const current = Math.min(t.count, Number(rec?.[progressAttr(t.id)] ?? 0));
    const state = claimed.has(t.id) ? 'claimed' : (current >= t.count ? 'ready' : 'active');
    return { id: t.id, label: t.label[faction], count: t.count, current, unit: t.on === 'walk' ? 'm' : 'count', state, rewards: t.rewards };
  });
  const allClaimed = tasks.every((t) => t.state === 'claimed');
  const bonusState = claimed.has(DAILY_BONUS.id) ? 'claimed' : (allClaimed ? 'ready' : 'locked');
  return { date, tasks, bonus: { exp: DAILY_BONUS.exp, haku: DAILY_BONUS.haku, state: bonusState } };
}

/**
 * 受け取れるか。受け取れるなら報酬を、受け取れないなら理由を返す。
 * taskId は今日のおつとめの ID か 'bonus'。
 */
export function checkClaim(view: DailyView, taskId: string):
  | { ok: true; exp: number; haku: number }
  | { ok: false; why: 'unknown' | 'not_complete' | 'already' } {
  if (taskId === DAILY_BONUS.id) {
    if (view.bonus.state === 'claimed') return { ok: false, why: 'already' };
    if (view.bonus.state !== 'ready') return { ok: false, why: 'not_complete' };
    return { ok: true, exp: view.bonus.exp, haku: view.bonus.haku };
  }
  const t = view.tasks.find((x) => x.id === taskId);
  if (!t) return { ok: false, why: 'unknown' };
  if (t.state === 'claimed') return { ok: false, why: 'already' };
  if (t.state !== 'ready') return { ok: false, why: 'not_complete' };
  return { ok: true, exp: t.rewards.exp, haku: t.rewards.haku };
}
