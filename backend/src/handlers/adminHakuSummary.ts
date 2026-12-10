/**
 * GET /admin/haku/summary   魄の残高の合計（管理者のみ・X-Admin-Key。docs/haku.md §3-1）
 *
 * 有償の魄の未使用残高は、資金決済法の届け出（基準日 3/31・9/30 に 1,000 万円超）の判断に使う。
 * 800 万円を超えたら alert: true（管理画面で目立たせる）。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { scanAll } from '../lib/dynamodb';
import { HAKU_TABLE } from '../lib/haku';
import { resolveRole } from '../lib/auth';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

export const PAID_ALERT_YEN = 8_000_000;
export const PAID_LEGAL_THRESHOLD_YEN = 10_000_000;

export const handler: APIGatewayProxyHandler = async (event) => {
  if (!resolveRole(event)) return res(401, { error: 'UNAUTHORIZED' });
  const wallets = await scanAll<{ paid?: number; free?: number }>({
    TableName: HAKU_TABLE,
    FilterExpression: 'sk = :w',
    ExpressionAttributeValues: { ':w': 'wallet' },
    ProjectionExpression: 'paid, free',
  }, 200);
  let paid = 0, free = 0;
  for (const w of wallets) { paid += Number(w.paid ?? 0); free += Number(w.free ?? 0); }
  return res(200, {
    wallets: wallets.length,
    paid_total: paid,
    free_total: free,
    total: paid + free,
    paid_alert: paid > PAID_ALERT_YEN,
    paid_threshold: PAID_LEGAL_THRESHOLD_YEN,
    at: new Date().toISOString(),
  });
};
