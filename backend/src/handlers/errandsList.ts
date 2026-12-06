/**
 * GET /errands?deviceId=  使いの一覧。出かけている使いと、持ち帰ったうわさ話（新しい順）を返す。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { jstDay, loadErrands } from '../lib/errands';
import { ERRAND_DAILY_EXP_CAP, ERRAND_DURATIONS, errandSlots } from '../config/errands';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  const deviceId = event.queryStringParameters?.deviceId;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });

  const [errands, prof] = await Promise.all([
    loadErrands(deviceId),
    ddb.send(new GetCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      ProjectionExpression: '#r, job, faction, errand_exp_day, errand_exp_used',
      ExpressionAttributeNames: { '#r': 'rank' },
    })),
  ]);
  const p = prof.Item ?? {};
  const rank = (p.rank as string | undefined) ?? 'C';
  const today = jstDay();
  const now = Date.now();

  const out = errands
    .filter((e) => e.status === 'out')
    .sort((a, b) => a.returns_at.localeCompare(b.returns_at))
    .map((e) => ({
      errand_id: e.errand_id, youkai_id: e.youkai_id, youkai_name: e.youkai_name,
      hours: e.hours, started_at: e.started_at, returns_at: e.returns_at,
      ready: Date.parse(e.returns_at) <= now,
    }));

  const rumors = errands
    .filter((e) => e.status === 'claimed' && e.result?.rumor)
    .sort((a, b) => (b.claimed_at ?? '').localeCompare(a.claimed_at ?? ''))
    .slice(0, 200)
    .map((e) => ({
      errand_id: e.errand_id, youkai_id: e.youkai_id, youkai_name: e.youkai_name,
      claimed_at: e.claimed_at, ...e.result!.rumor!,
    }));

  return res(200, {
    rank,
    job: p.job ?? null,
    faction: p.faction ?? null,
    slots: errandSlots(rank),
    durations: Object.values(ERRAND_DURATIONS),
    daily_exp_cap: ERRAND_DAILY_EXP_CAP,
    daily_exp_used: p.errand_exp_day === today ? Number(p.errand_exp_used ?? 0) : 0,
    out,
    rumors,
    now: new Date(now).toISOString(),
  });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
