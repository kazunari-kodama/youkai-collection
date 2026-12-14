/**
 * POST /quests/daily/claim { deviceId, task_id }  今日のおつとめを受け取る。
 * task_id は今日のおつとめの ID か 'bonus'（3つとも受け取ったときの褒美）。
 * 達成の判定はサーバーの記録で行い、二重取りは claimed の条件付き更新で防ぐ。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { grantHaku, jstDate } from '../lib/haku';
import { checkClaim, toDailyView } from '../lib/quests/daily';
import { addExp, loadDaily, markDailyClaimed } from '../lib/quests/dailyStore';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; task_id?: string; debug?: boolean };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId, task_id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  if (typeof task_id !== 'string' || !task_id || task_id.length > 40) return res(400, { error: 'task_id required' });

  const nowMs = Date.now();
  const date = jstDate(nowMs);
  const [prof, rec] = await Promise.all([
    ddb.send(new GetCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'faction' })),
    loadDaily(deviceId, date),
  ]);
  const faction = prof.Item?.faction === 'supernatural' ? 'supernatural' : 'exorcist';
  const view = toDailyView(deviceId, date, faction, rec);
  const c = checkClaim(view, task_id);
  if (!c.ok) {
    const status = c.why === 'unknown' ? 404 : 409;
    return res(status, { error: { unknown: 'Unknown task', not_complete: 'Not complete', already: 'Already claimed' }[c.why] });
  }

  if (!(await markDailyClaimed(deviceId, date, task_id, nowMs))) return res(409, { error: 'Already claimed' });

  const exp = await addExp(deviceId, c.exp, nowMs);
  const haku = await grantHaku({
    deviceId, amount: c.haku, reason: 'daily', key: `daily#${deviceId}#${date}#${task_id}`,
    detail: { task_id, date }, debug: body.debug, nowMs,
  });

  return res(200, {
    ok: true,
    task_id,
    exp_gained: c.exp,
    haku_gained: haku.granted ? haku.amount : undefined,
    exp: exp.exp,
    rank: exp.rank,
    rank_up: exp.rank_up,
  });
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
