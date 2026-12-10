/**
 * GET /shop/owned?deviceId=   自分の持ち物（Cognito 認証。docs/shop.md §6-2）
 * deviceId がこのアカウントに連携済みの記録なら、記録に持つ品（還り札）の数も返す。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { ownedItems } from '../lib/shop';
import { ownerSubOf } from '../lib/haku';
import { isValidDeviceId } from '../lib/deviceId';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

export const handler: APIGatewayProxyHandler = async (event) => {
  const sub = event.requestContext.authorizer?.claims?.sub as string | undefined;
  if (!sub) return res(401, { error: 'UNAUTHORIZED' });
  const d = event.queryStringParameters?.deviceId;
  const deviceId = isValidDeviceId(d) && (await ownerSubOf(d)) === sub ? d : undefined;
  return res(200, { items: await ownedItems(sub, deviceId) });
};
