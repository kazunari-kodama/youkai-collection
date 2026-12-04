/**
 * クエストの進み具合の読み書き（youkai-quest-progress テーブル）。
 * キーは deviceId（HASH）× quest_id（RANGE）。
 */
import { QueryCommand, UpdateCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../dynamodb';
import { QUEST_BY_ID, type Faction, type QuestEvent } from '../../config/quests';
import { progressDeltas, type PlayerSnapshot, type QuestRecord } from './logic';
import { EVENTS } from '../../config/events';
import { loadEventProgress, loadPasses } from '../events/store';
import type { EventProgress } from '../events/logic';

export const QUEST_PROGRESS_TABLE = process.env.QUEST_PROGRESS_TABLE!;

export async function loadQuestRecords(deviceId: string): Promise<Map<string, QuestRecord>> {
  const res = await ddb.send(new QueryCommand({
    TableName: QUEST_PROGRESS_TABLE,
    KeyConditionExpression: 'deviceId = :d',
    ExpressionAttributeValues: { ':d': deviceId },
  }));
  const map = new Map<string, QuestRecord>();
  for (const it of (res.Items ?? []) as QuestRecord[]) map.set(it.quest_id, it);
  return map;
}

export async function loadPlayerSnapshot(deviceId: string): Promise<PlayerSnapshot & { exp: number; title?: string; titles: string[] }> {
  const [res, passes] = await Promise.all([
    ddb.send(new GetCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      ProjectionExpression: '#r, exp, faction, title, titles, job',
      ExpressionAttributeNames: { '#r': 'rank' },
    })),
    loadPasses(deviceId),
  ]);
  const it = res.Item ?? {};

  // 解放済みの催しだけ、限定妖怪の収集と立ち寄りを読む
  const events: Record<string, EventProgress> = {};
  await Promise.all(EVENTS.filter((def) => passes.has(def.id)).map(async (def) => {
    events[def.id] = await loadEventProgress(deviceId, def, passes.get(def.id));
  }));

  return {
    rank:    (it.rank as string | undefined) ?? 'C',
    exp:     (it.exp as number | undefined) ?? 0,
    faction: ((it.faction as Faction | undefined) ?? 'exorcist'),
    title:   it.title as string | undefined,
    titles:  it.titles ? [...(it.titles as Set<string>)] : [],
    job:     it.job as string | undefined,
    events,
  };
}

/**
 * 封印・契約などの出来事を、受注中の依頼の進み具合に反映する。
 * 失敗しても本体の処理（封印・契約）は成功のままにしたいので、呼び出し側で catch する。
 */
export async function recordQuestEvent(deviceId: string, ev: QuestEvent): Promise<string[]> {
  const records = await loadQuestRecords(deviceId);
  const active = [...records.values()].filter((r) => r.status === 'active');
  if (active.length === 0) return [];

  const deltas = progressDeltas(QUEST_BY_ID, active, ev);
  for (const d of deltas) {
    await ddb.send(new UpdateCommand({
      TableName: QUEST_PROGRESS_TABLE,
      Key: { deviceId, quest_id: d.quest_id },
      UpdateExpression: 'SET progress.#o = if_not_exists(progress.#o, :zero) + :one',
      ConditionExpression: '#s = :active',
      ExpressionAttributeNames: { '#o': d.objective_id, '#s': 'status' },
      ExpressionAttributeValues: { ':zero': 0, ':one': 1, ':active': 'active' },
    })).catch((e) => {
      if ((e as { name?: string }).name !== 'ConditionalCheckFailedException') throw e;
    });
  }
  return [...new Set(deltas.map((d) => d.quest_id))];
}
