/**
 * クエストの判定（純粋関数）。DynamoDB に触らないのでテストしやすい。
 */
import {
  ACTIVE_LIMIT, GRADE_LABEL, GRADE_RANK, QUEST_BY_ID,
  type Faction, type QuestDef, type QuestEvent, type QuestObjective,
} from '../../config/quests';
import { rankAtLeast } from '../rank';

/** youkai-quest-progress の1レコード */
export interface QuestRecord {
  deviceId:      string;
  quest_id:      string;
  status:        'active' | 'done';
  progress:      Record<string, number>;
  accepted_at:   string;
  reported_at?:  string;
}

export interface PlayerSnapshot {
  rank:     string;
  faction:  Faction;
  /** ロール（プロフィールの job）。未設定ならロールの章は出さない */
  job?:     string;
}

/** 依頼帳に載せるか。ロールの章は、そのロールのプレイヤーにだけ見せる */
export function isVisible(def: QuestDef, player: PlayerSnapshot): boolean {
  return !def.requires?.job || def.requires.job === player.job;
}

export type QuestState = 'locked' | 'available' | 'active' | 'ready' | 'done';

export interface LockReason {
  code: 'RANK' | 'PREREQ' | 'FACTION' | 'JOB' | 'ACTIVE_LIMIT';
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

export function isComplete(def: QuestDef, rec: QuestRecord | undefined): boolean {
  if (!rec) return false;
  return def.objectives.every((o) => (rec.progress?.[o.id] ?? 0) >= o.count);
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
  if (rec?.status === 'active') return { state: isComplete(def, rec) ? 'ready' : 'active', reasons: [] };

  const reasons: LockReason[] = [];
  const needRank = GRADE_RANK[def.grade];
  if (!rankAtLeast(player.rank, needRank)) {
    reasons.push({ code: 'RANK', message: `ランク${needRank}以上で受注できる（難度${GRADE_LABEL[def.grade]}）` });
  }
  if (def.requires?.faction && def.requires.faction !== player.faction) {
    reasons.push({ code: 'FACTION', message: def.requires.faction === 'exorcist' ? '祓い手のみ' : '招き手のみ' });
  }
  if (!isVisible(def, player)) {
    reasons.push({ code: 'JOB', message: 'ほかのロールの章' });
  }
  for (const q of def.requires?.quests ?? []) {
    if (records.get(q)?.status !== 'done') {
      const title = QUEST_BY_ID[q]?.title;
      reasons.push({ code: 'PREREQ', message: title ? `「${title}」を終えると受注できる` : '前の依頼を終えると受注できる' });
    }
  }
  const activeCount = [...records.values()].filter((r) => r.status === 'active').length;
  if (reasons.length === 0 && activeCount >= activeLimit(player.rank)) {
    reasons.push({ code: 'ACTIVE_LIMIT', message: `同時に受けられるのは${activeLimit(player.rank)}件まで` });
  }
  return { state: reasons.length ? 'locked' : 'available', reasons };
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
      if ((rec.progress?.[o.id] ?? 0) >= o.count) continue;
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
    summary: def.summary,
    objectives: def.objectives.map((o) => ({
      id: o.id,
      label: o.label[player.faction],
      count: o.count,
      current: Math.min(o.count, rec?.progress?.[o.id] ?? 0),
    })),
    rewards: def.rewards,
    scenes: def.scenes ?? {},
    state,
    lock_reasons: reasons.map((r) => r.message),
  };
}
