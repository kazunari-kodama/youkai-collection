/**
 * 封印・契約の試し間隔（docs/shop.md §6-1 急ぎ札）。
 * 手で札を投げて途中まで進んだ妖怪（actionType: in_progress）は、記録の next_try_at まで次を試せない。
 * next_try_at は手の封印・契約だけが書く（式神・召喚術など術での進行は間隔を作らない）。
 */
import { TRY_INTERVAL_MIN } from '../types/skill';

/** 次に試せる時刻（ISO）。間隔なしなら undefined */
export function nextTryAt(youryoku: number, nowMs = Date.now()): string | undefined {
  const min = TRY_INTERVAL_MIN[youryoku] ?? 0;
  return min > 0 ? new Date(nowMs + min * 60_000).toISOString() : undefined;
}

/** あと何ミリ秒待つか。待たなくてよければ 0 */
export function tryWaitMs(
  existing: { actionType?: unknown; next_try_at?: unknown } | undefined,
  nowMs = Date.now(),
): number {
  if (!existing || existing.actionType !== 'in_progress' || typeof existing.next_try_at !== 'string') return 0;
  const t = Date.parse(existing.next_try_at);
  return Number.isFinite(t) ? Math.max(0, t - nowMs) : 0;
}
