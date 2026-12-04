/**
 * POST /quests/accept { deviceId, quest_id }  妖怪屋で依頼を受ける。
 * ランク・前提の依頼・同時受注数をサーバーで判定し、条件を満たすときだけ受注する。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { QUEST_BY_ID } from '../config/quests';
import { evaluateQuest, isVisible, toQuestView } from '../lib/quests/logic';
import { loadPlayerSnapshot, loadQuestRecords, QUEST_PROGRESS_TABLE } from '../lib/quests/store';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; quest_id?: string };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }

  const { deviceId, quest_id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const def = quest_id ? QUEST_BY_ID[quest_id] : undefined;
  if (!def) return res(404, { error: 'Unknown quest' });

  const [player, records] = await Promise.all([loadPlayerSnapshot(deviceId), loadQuestRecords(deviceId)]);
  if (!isVisible(def, player)) return res(404, { error: 'Unknown quest' });
  const { state, reasons } = evaluateQuest(def, player, records);
  if (state === 'active' || state === 'ready') return res(409, { error: 'Already accepted' });
  if (state === 'done') return res(409, { error: 'Already done' });
  if (state === 'locked') return res(403, { error: 'Locked', reasons: reasons.map((r) => r.message) });

  const item = {
    deviceId,
    quest_id: def.id,
    status: 'active' as const,
    progress: Object.fromEntries(def.objectives.map((o) => [o.id, 0])),
    accepted_at: new Date().toISOString(),
  };
  try {
    await ddb.send(new PutCommand({
      TableName: QUEST_PROGRESS_TABLE,
      Item: item,
      ConditionExpression: 'attribute_not_exists(quest_id)',
    }));
  } catch (e) {
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return res(409, { error: 'Already accepted' });
    throw e;
  }

  records.set(def.id, item);
  return res(200, { ok: true, quest: toQuestView(def, player, records) });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
