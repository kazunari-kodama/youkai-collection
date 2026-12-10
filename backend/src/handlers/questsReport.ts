/**
 * POST /quests/report { deviceId, quest_id }  妖怪屋に戻って依頼の完了を報告し、報酬を受け取る。
 * 目標の達成はサーバーの記録で判定する。報酬の二重取りは status の条件付き更新で防ぐ。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { QUEST_BY_ID } from '../config/quests';
import { isComplete } from '../lib/quests/logic';
import { loadPlayerSnapshot, loadQuestRecords, QUEST_PROGRESS_TABLE } from '../lib/quests/store';
import { computeRank } from '../lib/rank';
import { guarded } from '../lib/ownerGuard';
import { REBIRTH_CHARM_ATTR } from '../config/gogyo';
import { grantHaku, questHaku } from '../lib/haku';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; quest_id?: string; debug?: boolean };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }

  const { deviceId, quest_id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const def = quest_id ? QUEST_BY_ID[quest_id] : undefined;
  if (!def) return res(404, { error: 'Unknown quest' });

  const [player, records] = await Promise.all([loadPlayerSnapshot(deviceId), loadQuestRecords(deviceId)]);
  const rec = records.get(def.id);
  if (!rec) return res(409, { error: 'Not accepted' });
  if (rec.status === 'done') return res(409, { error: 'Already reported' });
  if (!isComplete(def, rec, player)) return res(409, { error: 'Not complete' });

  const now = new Date().toISOString();
  try {
    await ddb.send(new UpdateCommand({
      TableName: QUEST_PROGRESS_TABLE,
      Key: { deviceId, quest_id: def.id },
      UpdateExpression: 'SET #s = :done, reported_at = :now',
      ConditionExpression: '#s = :active',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':done': 'done', ':active': 'active', ':now': now },
    }));
  } catch (e) {
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return res(409, { error: 'Already reported' });
    throw e;
  }

  // 報酬: 経験値と称号
  const { exp, title } = def.rewards;
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = { ':gain': exp, ':now': now };
  let setExpr = 'updated_at = :now';
  if (title) {
    names['#t'] = 'title';
    values[':t'] = title;
    values[':ts'] = new Set([title]);
    setExpr += ', #t = :t';
  }
  // 還り札（魂の気を問い直す品）
  const charms = def.rewards.charms ?? 0;
  if (charms > 0) {
    names['#c'] = REBIRTH_CHARM_ATTR;
    values[':c'] = charms;
  }
  const upd = await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression: `SET ${setExpr} ADD exp :gain${title ? ', titles :ts' : ''}${charms > 0 ? ', #c :c' : ''}`,
    ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
    ExpressionAttributeValues: values,
    ReturnValues: 'ALL_NEW',
  }));

  const newExp  = (upd.Attributes?.exp as number | undefined) ?? exp;
  const oldRank = (upd.Attributes?.rank as string | undefined) ?? 'C';
  const newRank = computeRank(newExp);
  if (newRank !== oldRank) {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      UpdateExpression: 'SET #r = :r',
      ExpressionAttributeNames: { '#r': 'rank' },
      ExpressionAttributeValues: { ':r': newRank },
    }));
  }

  // 魄（報告は status の条件付き更新で1回きりだが、念のため冪等キーでも止める）
  const haku = await grantHaku({
    deviceId, amount: questHaku(def.rewards), reason: 'quest', key: `quest#${deviceId}#${def.id}`,
    detail: { quest_id: def.id }, debug: body.debug,
  });

  return res(200, {
    ok: true,
    quest_id: def.id,
    haku_gained: haku.granted ? haku.amount : undefined,
    exp_gained: exp,
    exp: newExp,
    rank: newRank,
    rank_up: newRank !== oldRank,
    title: title ?? null,
    item: def.rewards.item ?? null,
    perk: def.rewards.perk ?? null,
    charms: charms || undefined,
    scene: def.scenes?.report ?? null,
  });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
