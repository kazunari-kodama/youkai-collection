/**
 * GET /shop/owned   自分の持ち物（Cognito 認証。docs/shop.md §6-2）
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { ownedItems } from '../lib/shop';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

export const handler: APIGatewayProxyHandler = async (event) => {
  const sub = event.requestContext.authorizer?.claims?.sub as string | undefined;
  if (!sub) return res(401, { error: 'UNAUTHORIZED' });
  return res(200, { items: await ownedItems(sub) });
};
