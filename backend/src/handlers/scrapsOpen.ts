/**
 * POST /scraps/open { deviceId, id }  紙切れを開く。
 * 初めて開くときは術力 SCRAP_COST を使い、経験値を少し得る（1日の上限まで）。
 * 一度開いた紙切れは、何度でも無料で読み直せる。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { deductJutsu } from '../lib/jutsuriyoku';
import { computeRank } from '../lib/rank';
import { RANK_ORDER } from '../types/skill';
import { jstDay, loadCore } from '../lib/errands';
import { SCRAPS_TABLE, SCRAP_COST, SCRAP_DAILY_EXP_CAP, SCRAP_EXP, toScrapView } from '../lib/scraps';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; id?: string; debug?: boolean };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId, id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  if (typeof id !== 'string' || !id) return res(400, { error: 'id required' });

  const c = (await loadCore()).find((x) => x.yokai_id === id);
  if (!c) return res(404, { error: 'Unknown scrap' });
  const view = toScrapView(c);

  // 開いたことがあれば、無料で読み直せる
  const seen = await ddb.send(new GetCommand({ TableName: SCRAPS_TABLE, Key: { deviceId, core_id: id } }));
  if (seen.Item) return res(200, { ok: true, scrap: view, already: true, exp_gained: 0 });

  const j = await deductJutsu(deviceId, SCRAP_COST, body.debug === true);
  if (!j.ok) return res(402, { error: 'Not enough jutsuriyoku', current: j.current, cost: SCRAP_COST });

  const now = new Date().toISOString();
  try {
    await ddb.send(new PutCommand({
      TableName: SCRAPS_TABLE,
      Item: { deviceId, core_id: id, opened_at: now },
      ConditionExpression: 'attribute_not_exists(core_id)',
    }));
  } catch (e) {
    // 二重に押したとき。術力は1回分だけ使われている
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return res(200, { ok: true, scrap: view, already: true, exp_gained: 0 });
    throw e;
  }

  // 経験値（1日の上限まで）
  const prof = await ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'scrap_exp_day, scrap_exp_used' }));
  const today = jstDay();
  const used = prof.Item?.scrap_exp_day === today ? Number(prof.Item?.scrap_exp_used ?? 0) : 0;
  const gain = Math.max(0, Math.min(SCRAP_EXP, SCRAP_DAILY_EXP_CAP - used));
  let rank: string | undefined;
  let rankUp = false;
  if (gain > 0) {
    const upd = await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'SET scrap_exp_day = :d, scrap_exp_used = :u ADD exp :g',
      ExpressionAttributeValues: { ':d': today, ':u': used + gain, ':g': gain },
      ReturnValues: 'ALL_NEW',
    }));
    const oldRank = (upd.Attributes?.rank as string | undefined) ?? 'C';
    const byExp = computeRank(Number(upd.Attributes?.exp ?? 0));
    rank = (RANK_ORDER[byExp] ?? 0) > (RANK_ORDER[oldRank] ?? 0) ? byExp : oldRank;
    if (rank !== oldRank) {
      rankUp = true;
      await ddb.send(new UpdateCommand({
        TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
        UpdateExpression: 'SET #r = :r', ExpressionAttributeNames: { '#r': 'rank' }, ExpressionAttributeValues: { ':r': rank },
      }));
    }
  }

  return res(200, {
    ok: true, scrap: view, already: false,
    jutsu: { current: j.current, max: j.max }, ...(j.curse_triggered ? { curse_triggered: true } : {}),
    exp_gained: gain, ...(rank ? { rank, rank_up: rankUp } : {}),
  });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
