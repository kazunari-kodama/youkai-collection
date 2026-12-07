/**
 * POST /billing/invite { code }  (Cognito 認証必須)
 * 招待コードで、決済なしにプレミアム（学術モード・アカウント連携）を付ける。
 * 研究チームの協力者・有識者など、無料で招く人に配る（scripts/create-premium-invite.mjs で発行）。
 *
 * youkai-premium-invites（code × sk）
 *  - sk = 'META'        … コードの設定（label・max_uses・uses・expires_at）
 *  - sk = 'USE#<sub>'   … 使った人（メール・日時）。名簿になり、同じ人の入れ直しは台数に数えない
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { AdminAddUserToGroupCommand, CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { ddb } from '../lib/dynamodb';
import { normalizeCode } from '../lib/events/logic';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const TABLE = process.env.PREMIUM_INVITES_TABLE!;
const USER_POOL_ID = process.env.USER_POOL_ID!;
const cognito = new CognitoIdentityProviderClient({});
const isCondFail = (e: unknown) => (e as { name?: string }).name === 'ConditionalCheckFailedException';

export const handler: APIGatewayProxyHandler = async (event) => {
  const claims = event.requestContext.authorizer?.claims;
  if (!claims) return res(401, { error: 'Unauthorized' });
  const username = claims['cognito:username'] as string | undefined;
  const sub = claims['sub'] as string | undefined;
  const email = (claims['email'] as string | undefined) ?? '';
  if (!username || !sub) return res(400, { error: 'No username claim' });

  if (String(claims['cognito:groups'] ?? '').includes('premium')) return res(200, { ok: true, alreadyPremium: true });

  let body: { code?: string };
  try { body = JSON.parse(event.body ?? '{}'); } catch { return res(400, { error: 'Invalid JSON' }); }
  const code = normalizeCode(body.code);
  if (!code) return res(404, { error: 'NOT_FOUND' });

  const meta = (await ddb.send(new GetCommand({ TableName: TABLE, Key: { code, sk: 'META' } }))).Item;
  if (!meta) return res(404, { error: 'NOT_FOUND' });

  const useKey = { code, sk: `USE#${sub}` };
  const used = (await ddb.send(new GetCommand({ TableName: TABLE, Key: useKey }))).Item;
  if (!used) {
    if (meta.expires_at && Date.parse(meta.expires_at as string) <= Date.now()) return res(410, { error: 'EXPIRED' });
    const now = new Date().toISOString();
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE,
        Key: { code, sk: 'META' },
        UpdateExpression: 'ADD uses :one SET last_used_at = :now',
        ConditionExpression: 'attribute_not_exists(max_uses) OR uses < max_uses',
        ExpressionAttributeValues: { ':one': 1, ':now': now },
      }));
    } catch (e) {
      if (isCondFail(e)) return res(409, { error: 'USED_UP' });
      throw e;
    }
    await ddb.send(new PutCommand({
      TableName: TABLE,
      Item: { ...useKey, email, username, used_at: now },
    }));
  }

  // 所属済みでも no-op なので、途中で失敗したときの入れ直しにも安全
  await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: USER_POOL_ID, Username: username, GroupName: 'premium' }));
  console.log(`granted premium by invite (${meta.label ?? '-'}) to ${username}`);
  return res(200, { ok: true });
};
