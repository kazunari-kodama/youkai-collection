/**
 * クエストの判定（純粋関数）。DynamoDB に触らないのでテストしやすい。
 */
import {
  ACTIVE_LIMIT, GRADE_LABEL, GRADE_RANK, QUEST_BY_ID,
  type Faction, type QuestDef, type QuestEvent, type QuestObjective,
} from '../../config/quests';
import { rankAtLeast } from '../rank';
import type { EventProgress } from '../events/logic';

/** youkai-quest-progress の1レコード */
export interface QuestRecord {
  deviceId:      string;
  quest_id:      string;
  status:        'active' | 'done';
  progress:      Record<string, number>;
  accepted_at:   string;
  reported_at?:  string;
  /** 現地の特典を使った日時（使用済みにしたとき） */
  perk_used_at?: string;
}

export interface PlayerSnapshot {
  rank:     string;
  faction:  Faction;
  /** ロール（プロフィールの job）。未設定ならロールの章は出さない */
  job?:     string;
  /** 催しごとの進み具合（解放していない催しは owned: false か、キー自体が無い） */
  events?:  Record<string, EventProgress>;
}

/** 依頼帳に載せるか。ロールの章はそのロールのプレイヤーに、催しの物語は解放した端末にだけ見せる */
export function isVisible(def: QuestDef, player: PlayerSnapshot): boolean {
  if (def.requires?.job && def.requires.job !== player.job) return false;
  if (def.requires?.event && !player.events?.[def.requires.event]?.owned) return false;
  return true;
}

/** 同時受注数に数える依頼か（催しの物語は、その場で進めたいので数えない） */
function countsTowardLimit(def: QuestDef | undefined): boolean {
  return def?.kind !== 'event';
}

export type QuestState = 'locked' | 'available' | 'active' | 'ready' | 'done';

export interface LockReason {
  code: 'RANK' | 'PREREQ' | 'FACTION' | 'JOB' | 'EVENT' | 'ACTIVE_LIMIT';
  message: string;
}

export function activeLimit(rank: string): number {
  return ACTIVE_LIMIT[rank] ?? ACTIVE_LIMIT.C;
}

export function objectiveMatches(obj: QuestObjective, ev: QuestEvent): boolean {
  if (obj.type !== ev.type) return false;
  const f = obj.filter ?? {};
  if (f.computed !== undefined && f.computed !== ev.computed) return false;
  if (f.minYouryoku !== undefined && ev.youryoku < f.minYouryoku) return false;
  return true;
}

/**
 * 目標の現在値。capture は受注後の記録、collect / visit は催しの記録から数える
 * （collect / visit は受注前に済ませた分も数えるので、歩く順番を問わない）。
 */
export function objectiveCurrent(
  def: QuestDef, o: QuestObjective, rec: QuestRecord | undefined, player: PlayerSnapshot,
): number {
  if (o.type === 'capture') return rec?.progress?.[o.id] ?? 0;
  const ev = def.requires?.event ? player.events?.[def.requires.event] : undefined;
  if (!ev?.owned) return 0;
  if (o.type === 'collect') {
    const have = new Set(ev.collected);
    return (o.filter?.yokaiIds ?? []).filter((id) => have.has(id)).length;
  }
  if (o.type === 'visit') return o.filter?.spotId && ev.visited.includes(o.filter.spotId) ? 1 : 0;
  return 0;
}

export function isComplete(def: QuestDef, rec: QuestRecord | undefined, player: PlayerSnapshot): boolean {
  if (!rec) return false;
  return def.objectives.every((o) => objectiveCurrent(def, o, rec, player) >= o.count);
}

/**
 * 1件の依頼が、いまのプレイヤーにとってどういう状態かを判定する。
 * locked のときは、受けられない理由をすべて返す（画面にそのまま出す）。
 */
export function evaluateQuest(
  def: QuestDef,
  player: PlayerSnapshot,
  records: Map<string, QuestRecord>,
): { state: QuestState; reasons: LockReason[] } {
  const rec = records.get(def.id);
  if (rec?.status === 'done') return { state: 'done', reasons: [] };
  if (rec?.status === 'active') return { state: isComplete(def, rec, player) ? 'ready' : 'active', reasons: [] };

  const reasons: LockReason[] = [];
  const needRank = GRADE_RANK[def.grade];
  if (!rankAtLeast(player.rank, needRank)) {
    reasons.push({ code: 'RANK', message: `ランク${needRank}以上で受注できる（難度${GRADE_LABEL[def.grade]}）` });
  }
  if (def.requires?.faction && def.requires.faction !== player.faction) {
    reasons.push({ code: 'FACTION', message: def.requires.faction === 'exorcist' ? '祓い手のみ' : '招き手のみ' });
  }
  if (def.requires?.job && def.requires.job !== player.job) {
    reasons.push({ code: 'JOB', message: 'ほかのロールの章' });
  }
  if (def.requires?.event && !player.events?.[def.requires.event]?.owned) {
    reasons.push({ code: 'EVENT', message: '催しを解放すると受注できる' });
  }
  for (const q of def.requires?.quests ?? []) {
    if (records.get(q)?.status !== 'done') {
      const title = QUEST_BY_ID[q]?.title;
      reasons.push({ code: 'PREREQ', message: title ? `「${title}」を終えると受注できる` : '前の依頼を終えると受注できる' });
    }
  }
  const activeCount = countActive(records);
  if (reasons.length === 0 && countsTowardLimit(def) && activeCount >= activeLimit(player.rank)) {
    reasons.push({ code: 'ACTIVE_LIMIT', message: `同時に受けられるのは${activeLimit(player.rank)}件まで` });
  }
  return { state: reasons.length ? 'locked' : 'available', reasons };
}

/** 同時受注数に数える、受注中の依頼の数 */
export function countActive(records: Map<string, QuestRecord>): number {
  return [...records.values()].filter((r) => r.status === 'active' && countsTowardLimit(QUEST_BY_ID[r.quest_id])).length;
}

/** 出来事を受けて、進行中の依頼ごとに「どの目標を何進めるか」を返す（上限を超えては進めない） */
export function progressDeltas(
  defs: Record<string, QuestDef>,
  active: QuestRecord[],
  ev: QuestEvent,
): Array<{ quest_id: string; objective_id: string }> {
  const out: Array<{ quest_id: string; objective_id: string }> = [];
  for (const rec of active) {
    const def = defs[rec.quest_id];
    if (!def || rec.status !== 'active') continue;
    for (const o of def.objectives) {
      if (o.type !== 'capture' || (rec.progress?.[o.id] ?? 0) >= o.count) continue;
      if (objectiveMatches(o, ev)) out.push({ quest_id: rec.quest_id, objective_id: o.id });
    }
  }
  return out;
}

/** 画面に返す形に整える */
export function toQuestView(def: QuestDef, player: PlayerSnapshot, records: Map<string, QuestRecord>) {
  const { state, reasons } = evaluateQuest(def, player, records);
  const rec = records.get(def.id);
  return {
    id: def.id,
    kind: def.kind,
    grade: def.grade,
    grade_label: GRADE_LABEL[def.grade],
    required_rank: GRADE_RANK[def.grade],
    title: def.title,
    chapter: def.chapter ?? null,
    event: def.requires?.event ?? null,
    summary: def.summary,
    objectives: def.objectives.map((o) => ({
      id: o.id,
      label: o.label[player.faction],
      count: o.count,
      current: Math.min(o.count, objectiveCurrent(def, o, rec, player)),
    })),
    rewards: def.rewards,
    scenes: def.scenes ?? {},
    state,
    lock_reasons: reasons.map((r) => r.message),
  };
}
