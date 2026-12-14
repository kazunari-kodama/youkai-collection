/**
 * POST /errands { deviceId, youkaiId, hours }  使いを出す。
 * 迎えた（封じた・契った）妖怪だけ選べる。同時に出せる数はランクで決まる。
 * 使いに出している間も、妖怪はほかのスキルでふつうに使える。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { randomBytes } from 'node:crypto';
import { ddb, CAPTURES_TABLE, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { ERRANDS_TABLE, loadErrandOrigin, loadErrands } from '../lib/errands';
import { ERRAND_DURATIONS, errandSlots } from '../config/errands';
import { recordDailyEvent } from '../lib/quests/dailyStore';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; youkaiId?: string; hours?: number };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId, youkaiId } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  if (typeof youkaiId !== 'string' || !youkaiId || youkaiId.length > 100) return res(400, { error: 'youkaiId required' });
  const def = ERRAND_DURATIONS[Number(body.hours)];
  if (!def) return res(400, { error: 'Invalid hours' });

  const [cap, prof, errands] = await Promise.all([
    ddb.send(new GetCommand({ TableName: CAPTURES_TABLE, Key: { deviceId, youkaiId }, ProjectionExpression: 'actionType' })),
    ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: '#r', ExpressionAttributeNames: { '#r': 'rank' } })),
    loadErrands(deviceId),
  ]);
  const action = cap.Item?.actionType as string | undefined;
  if (action !== 'seal' && action !== 'bond') return res(403, { error: 'Not captured' });

  const out = errands.filter((e) => e.status === 'out');
  const slots = errandSlots((prof.Item?.rank as string | undefined) ?? 'C');
  if (out.length >= slots) return res(409, { error: 'No free slot', slots });
  if (out.some((e) => e.youkai_id === youkaiId)) return res(409, { error: 'Already out' });

  const origin = await loadErrandOrigin(deviceId, youkaiId);
  const now = new Date();
  const item = {
    deviceId,
    errand_id: `${now.toISOString()}#${randomBytes(3).toString('hex')}`,
    youkai_id: youkaiId,
    youkai_name: origin.name,
    hours: def.hours,
    started_at: now.toISOString(),
    returns_at: new Date(now.getTime() + def.hours * 3600_000).toISOString(),
    status: 'out' as const,
  };
  await ddb.send(new PutCommand({ TableName: ERRANDS_TABLE, Item: item, ConditionExpression: 'attribute_not_exists(errand_id)' }));
  // 今日のおつとめ（使いを出す）。失敗しても使いは出たまま
  const dailyDone = await recordDailyEvent(deviceId, { type: 'errand' })
    .catch((e) => { console.error('daily progress failed', e); return [] as string[]; });
  return res(200, { ok: true, errand: { ...item, ready: false }, ...(dailyDone.length ? { daily_done: dailyDone } : {}) });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
