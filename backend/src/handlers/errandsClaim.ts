/**
 * POST /errands/claim { deviceId, errand_id }  帰ってきた使いから、経験値とうわさ話を受け取る。
 * 経験値は日本時間の1日あたり ERRAND_DAILY_EXP_CAP まで（歩いて育てるほうが早いように）。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, CAPTURES_TABLE, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { computeRank } from '../lib/rank';
import { RANK_ORDER } from '../types/skill';
import { ERRANDS_TABLE, jstDay, loadErrandOrigin, loadErrands, makeRumor } from '../lib/errands';
import { ERRAND_DAILY_EXP_CAP, ERRAND_DURATIONS } from '../config/errands';
import { errandHaku, grantHaku } from '../lib/haku';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; errand_id?: string };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId, errand_id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  if (typeof errand_id !== 'string' || !errand_id) return res(400, { error: 'errand_id required' });

  const errands = await loadErrands(deviceId);
  const e = errands.find((x) => x.errand_id === errand_id);
  if (!e) return res(404, { error: 'Unknown errand' });
  if (e.status !== 'out') return res(409, { error: 'Already claimed' });
  if (Date.parse(e.returns_at) > Date.now()) return res(409, { error: 'Not returned yet', returns_at: e.returns_at });
  const def = ERRAND_DURATIONS[e.hours] ?? ERRAND_DURATIONS[3];

  // うわさ話（まだ聞いていない伝承から）。手がかりは、まだ会っていない妖怪から
  const heard = new Set(errands.map((x) => x.result?.rumor?.core_id).filter((v): v is string => !!v));
  const caps = await ddb.send(new QueryCommand({
    TableName: CAPTURES_TABLE,
    KeyConditionExpression: 'deviceId = :d',
    ExpressionAttributeValues: { ':d': deviceId },
    ProjectionExpression: 'youkaiId',
  }));
  const captured = new Set((caps.Items ?? []).map((i) => i.youkaiId as string));
  const origin = await loadErrandOrigin(deviceId, e.youkai_id);
  const rumor = await makeRumor(origin, heard, captured, def.hintChance);

  // 経験値（1日の上限まで）
  const prof = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    ProjectionExpression: 'errand_exp_day, errand_exp_used',
  }));
  const today = jstDay();
  const used = prof.Item?.errand_exp_day === today ? Number(prof.Item?.errand_exp_used ?? 0) : 0;
  const gain = Math.max(0, Math.min(def.exp, ERRAND_DAILY_EXP_CAP - used));

  const now = new Date().toISOString();
  try {
    await ddb.send(new UpdateCommand({
      TableName: ERRANDS_TABLE,
      Key: { deviceId, errand_id },
      UpdateExpression: 'SET #s = :c, claimed_at = :now, #r = :r',
      ConditionExpression: '#s = :out',
      ExpressionAttributeNames: { '#s': 'status', '#r': 'result' },
      ExpressionAttributeValues: { ':c': 'claimed', ':out': 'out', ':now': now, ':r': { exp: gain, rumor } },
    }));
  } catch (err) {
    if ((err as { name?: string }).name === 'ConditionalCheckFailedException') return res(409, { error: 'Already claimed' });
    throw err;
  }

  const upd = await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression: 'SET errand_exp_day = :d, errand_exp_used = :u, updated_at = :now ADD exp :g',
    ExpressionAttributeValues: { ':d': today, ':u': used + gain, ':g': gain, ':now': now },
    ReturnValues: 'ALL_NEW',
  }));
  const newExp  = Number(upd.Attributes?.exp ?? gain);
  const oldRank = (upd.Attributes?.rank as string | undefined) ?? 'C';
  const byExp   = computeRank(newExp);
  // SS は人数制限つきの別枠。経験値で決まるランクより下げることはしない
  const newRank = (RANK_ORDER[byExp] ?? 0) > (RANK_ORDER[oldRank] ?? 0) ? byExp : oldRank;
  if (newRank !== oldRank) {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
      UpdateExpression: 'SET #r = :r', ExpressionAttributeNames: { '#r': 'rank' }, ExpressionAttributeValues: { ':r': newRank },
    }));
  }

  // まれに魄を持ち帰る（docs/haku.md §4-1）。使いごとに1回
  const hakuAmount = errandHaku();
  const haku = hakuAmount
    ? await grantHaku({ deviceId, amount: hakuAmount, reason: 'errand', key: `errand#${deviceId}#${errand_id}`, detail: { errand_id } })
    : null;

  return res(200, {
    ok: true,
    errand_id,
    ...(haku?.granted ? { haku_gained: haku.amount } : {}),
    youkai_id: e.youkai_id,
    youkai_name: e.youkai_name,
    exp_gained: gain,
    exp_capped: gain < def.exp,
    exp: newExp,
    rank: newRank,
    rank_up: newRank !== oldRank,
    rumor,
    daily_exp_used: used + gain,
    daily_exp_cap: ERRAND_DAILY_EXP_CAP,
  });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
