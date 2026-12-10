/**
 * GET /haku   自分の魄の残高と最近の取引（Cognito 認証。docs/haku.md §6-2）
 *
 * 応答: { total, paid, free, history: [{ at, delta, kind, reason, source }] }
 * まだ一度も魄を手に入れていないアカウントは 0。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb } from '../lib/dynamodb';
import { HAKU_TABLE } from '../lib/haku';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

export const handler: APIGatewayProxyHandler = async (event) => {
  const sub = event.requestContext.authorizer?.claims?.sub as string | undefined;
  if (!sub) return res(401, { error: 'UNAUTHORIZED' });

  const [wallet, txs] = await Promise.all([
    ddb.send(new GetCommand({ TableName: HAKU_TABLE, Key: { pk: `sub#${sub}`, sk: 'wallet' } })),
    ddb.send(new QueryCommand({
      TableName: HAKU_TABLE,
      KeyConditionExpression: 'pk = :p AND begins_with(sk, :t)',
      ExpressionAttributeValues: { ':p': `sub#${sub}`, ':t': 'tx#' },
      ScanIndexForward: false,
      Limit: 30,
    })),
  ]);
  const paid = Number(wallet.Item?.paid ?? 0);
  const free = Number(wallet.Item?.free ?? 0);
  return res(200, {
    total: paid + free,
    paid,
    free,
    history: (txs.Items ?? []).map((t) => ({
      at: t.at,
      delta: Number(t.paid_delta ?? 0) + Number(t.free_delta ?? 0),
      kind: t.kind,
      reason: t.reason,
      source: t.source,
      ...(t.item_id ? { item_id: t.item_id } : {}),
    })),
  });
};
