/**
 * PUT /player/title { deviceId, title }  名乗る称号を選ぶ。title が空文字なら称号を外す。
 * 選べるのは、プロフィールに記録された称号か、報告済みの依頼の称号だけ。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { QUEST_BY_ID } from '../config/quests';
import { loadQuestRecords } from '../lib/quests/store';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; title?: string };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId } = body;
  const title = typeof body.title === 'string' ? body.title.trim() : null;
  if (!isValidDeviceId(deviceId) || title === null) return res(400, { error: 'Missing fields' });

  if (title) {
    const [profile, records] = await Promise.all([
      ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'titles' })),
      loadQuestRecords(deviceId),
    ]);
    const owned = new Set<string>(profile.Item?.titles ? [...(profile.Item.titles as Set<string>)] : []);
    for (const r of records.values()) {
      const t = r.status === 'done' ? QUEST_BY_ID[r.quest_id]?.rewards.title : undefined;
      if (t) owned.add(t);
    }
    if (!owned.has(title)) return res(403, { error: 'NOT_OWNED' });
  }

  await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression: 'SET #t = :t, updated_at = :now',
    ExpressionAttributeNames: { '#t': 'title' },
    ExpressionAttributeValues: { ':t': title, ':now': new Date().toISOString() },
  }));
  return res(200, { ok: true, title });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
