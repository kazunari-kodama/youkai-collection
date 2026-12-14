/**
 * 今日のおつとめの記録（youkai-quest-progress の quest_id = `daily#<日付>` の行）。
 * 判定は ./daily.ts。
 */
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../dynamodb';
import { QUEST_PROGRESS_TABLE } from './store';
import { jstDate } from '../haku';
import { computeRank, rankAtLeast } from '../rank';
import { dailyIncrement, pickDailyTasks, progressAttr, type DailyEvent, type DailyRecord } from './daily';

/** 記録を残す日数（過ぎたら DynamoDB の TTL で消える） */
const DAILY_TTL_DAYS = 8;

export const dailyKey = (date: string) => `daily#${date}`;

export async function loadDaily(deviceId: string, date: string): Promise<DailyRecord | undefined> {
  const r = await ddb.send(new GetCommand({ TableName: QUEST_PROGRESS_TABLE, Key: { deviceId, quest_id: dailyKey(date) } }));
  return r.Item as DailyRecord | undefined;
}

/**
 * 出来事を今日のおつとめに数える。この出来事で果たしたおつとめの ID を返す。
 * 失敗しても本体の処理（封印・歩行・使い）は成功のままにしたいので、呼び出し側で catch する。
 */
export async function recordDailyEvent(deviceId: string, ev: DailyEvent, nowMs = Date.now()): Promise<string[]> {
  const date = jstDate(nowMs);
  const incs = pickDailyTasks(deviceId, date)
    .map((t) => ({ t, n: dailyIncrement(t, ev) }))
    .filter((x) => x.n > 0);
  if (incs.length === 0) return [];

  const names: Record<string, string> = {};
  const values: Record<string, unknown> = { ':ttl': Math.floor(nowMs / 1000) + DAILY_TTL_DAYS * 86400 };
  const adds = incs.map(({ t, n }, i) => {
    names[`#p${i}`] = progressAttr(t.id);
    values[`:n${i}`] = n;
    return `#p${i} :n${i}`;
  });
  const r = await ddb.send(new UpdateCommand({
    TableName: QUEST_PROGRESS_TABLE,
    Key: { deviceId, quest_id: dailyKey(date) },
    UpdateExpression: `ADD ${adds.join(', ')} SET #ttl = :ttl, kind = :k`,
    ExpressionAttributeNames: { ...names, '#ttl': 'ttl' },
    ExpressionAttributeValues: { ...values, ':k': 'daily' },
    ReturnValues: 'UPDATED_NEW',
  }));
  const after = r.Attributes ?? {};
  return incs
    .filter(({ t, n }) => {
      const now = Number(after[progressAttr(t.id)] ?? 0);
      return now >= t.count && now - n < t.count;
    })
    .map(({ t }) => t.id);
}

/** 受け取り済みに印を付ける。すでに受け取っていたら false */
export async function markDailyClaimed(deviceId: string, date: string, taskId: string, nowMs = Date.now()): Promise<boolean> {
  try {
    await ddb.send(new UpdateCommand({
      TableName: QUEST_PROGRESS_TABLE,
      Key: { deviceId, quest_id: dailyKey(date) },
      UpdateExpression: 'ADD claimed :s SET #ttl = :ttl, kind = :k',
      ConditionExpression: 'attribute_not_exists(claimed) OR NOT contains(claimed, :id)',
      ExpressionAttributeNames: { '#ttl': 'ttl' },
      ExpressionAttributeValues: {
        ':s': new Set([taskId]), ':id': taskId, ':k': 'daily',
        ':ttl': Math.floor(nowMs / 1000) + DAILY_TTL_DAYS * 86400,
      },
    }));
    return true;
  } catch (e) {
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return false;
    throw e;
  }
}

/** 経験値を足し、ランクが変わったら書き換える */
export async function addExp(deviceId: string, exp: number, nowMs = Date.now()): Promise<{ exp: number; rank: string; rank_up: boolean }> {
  const upd = await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression: 'SET updated_at = :now ADD exp :gain',
    ExpressionAttributeValues: { ':gain': exp, ':now': new Date(nowMs).toISOString() },
    ReturnValues: 'ALL_NEW',
  }));
  const newExp = (upd.Attributes?.exp as number | undefined) ?? exp;
  const oldRank = (upd.Attributes?.rank as string | undefined) ?? 'C';
  const newRank = computeRank(newExp);
  // 上がるときだけ書き換える（SS など経験値で決まらない位を下げない）
  if (!rankAtLeast(oldRank, newRank)) {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      UpdateExpression: 'SET #r = :r',
      ExpressionAttributeNames: { '#r': 'rank' },
      ExpressionAttributeValues: { ':r': newRank },
    }));
    return { exp: newExp, rank: newRank, rank_up: true };
  }
  return { exp: newExp, rank: oldRank, rank_up: false };
}
