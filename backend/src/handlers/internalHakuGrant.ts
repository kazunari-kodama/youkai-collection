/**
 * POST /internal/haku/grant   よそのサービス（逢魔ヶ関など）から魄を配る（docs/haku.md §6-2）
 *
 * 利用者からは呼べない。呼び出し元のサーバーだけが、SSM の共有の秘密（/youkai/haku-grant-secret）で署名する。
 *   X-Haku-Timestamp: UNIX 秒
 *   X-Haku-Signature: hex(HMAC-SHA256(secret, `${timestamp}.${生の本文}`))
 * 本文 { caller, sub, reason, amount, idempotencyKey }
 *  - 配れる reason と1回の上限額は、呼び出し元ごとに CALLERS で決める
 *  - 同じ idempotencyKey は二度付けない（再送しても安全）
 *  - 時刻が5分以上ずれた署名は受け付けない（盗まれた要求の使い回しを防ぐ）
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import crypto from 'node:crypto';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../lib/dynamodb';
import { getParam } from '../lib/ssm';
import { grantHaku, type HakuReason } from '../lib/haku';

const HEADERS = { 'Content-Type': 'application/json' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });
const LINKS_TABLE = process.env.ACCOUNT_LINKS_TABLE ?? '';
const SECRET_PARAM = '/youkai/haku-grant-secret';
const MAX_SKEW_S = 300;

/** 呼び出し元ごとに配れる理由と、1回の上限額 */
export const CALLERS: Record<string, Partial<Record<HakuReason, number>>> = {
  oumagaseki: { checkin: 300, survey: 50 },
};

export function signGrant(secret: string, timestamp: string, rawBody: string): string {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifyGrant(secret: string, timestamp: string | undefined, signature: string | undefined,
  rawBody: string, nowMs = Date.now()): boolean {
  if (!timestamp || !signature || !/^\d{9,11}$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > MAX_SKEW_S) return false;
  const expected = Buffer.from(signGrant(secret, timestamp, rawBody), 'hex');
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

/** 本文を確かめ、配る額を決める。だめなら理由を返す */
export function checkGrantBody(b: Record<string, unknown>):
  { ok: true; caller: string; sub: string; reason: HakuReason; amount: number; key: string } | { ok: false; error: string } {
  const caller = typeof b.caller === 'string' ? b.caller : '';
  const allowed = CALLERS[caller];
  if (!allowed) return { ok: false, error: 'UNKNOWN_CALLER' };
  const reason = b.reason as HakuReason;
  const max = allowed[reason];
  if (!max) return { ok: false, error: 'REASON_NOT_ALLOWED' };
  const amount = Number(b.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > max) return { ok: false, error: 'BAD_AMOUNT' };
  const sub = typeof b.sub === 'string' ? b.sub : '';
  if (!/^[0-9a-f-]{36}$/i.test(sub)) return { ok: false, error: 'BAD_SUB' };
  const key = typeof b.idempotencyKey === 'string' ? b.idempotencyKey : '';
  if (!/^[\w#:.-]{1,120}$/.test(key)) return { ok: false, error: 'BAD_KEY' };
  return { ok: true, caller, sub, reason, amount, key };
}

export const handler: APIGatewayProxyHandler = async (event) => {
  const raw = event.body ?? '';
  const h = Object.fromEntries(Object.entries(event.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  let secret: string;
  try { secret = await getParam(SECRET_PARAM, true); }
  catch (e) { console.error('haku grant secret missing', (e as Error).message); return res(503, { error: 'NOT_CONFIGURED' }); }
  if (!verifyGrant(secret, h['x-haku-timestamp'], h['x-haku-signature'], raw)) return res(401, { error: 'BAD_SIGNATURE' });

  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return res(400, { error: 'Invalid JSON' }); }
  const c = checkGrantBody(body);
  if (!c.ok) return res(400, { error: c.error });

  // アカウントの代表の記録（取引の記録に残すだけ。財布は sub に付く）
  const link = LINKS_TABLE
    ? await ddb.send(new GetCommand({ TableName: LINKS_TABLE, Key: { pk: `sub#${c.sub}` } })).catch(() => null)
    : null;
  const r = await grantHaku({
    deviceId: (link?.Item?.player_id as string | undefined) ?? '-', sub: c.sub, amount: c.amount, reason: c.reason,
    key: `${c.caller}#${c.key}`, detail: { caller: c.caller },
  });
  if (r.granted) return res(200, { ok: true, granted: r.amount });
  if (r.why === 'duplicate') return res(200, { ok: true, duplicate: true });
  return res(500, { error: 'GRANT_FAILED', why: r.why });
};
