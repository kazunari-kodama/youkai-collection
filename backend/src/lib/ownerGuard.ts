/**
 * なりすまし対策: アカウントに連携した記録（端末ID）は、持ち主のログインが無いと読み書きできない。
 *
 * ゲームの記録は端末IDに結びついていて、端末IDを知っていれば誰でも読み書きできてしまう。
 * アカウント連携（POST /account/link）した記録は youkai-account-links に「player#<端末ID> → sub」が
 * あるので、その記録への要求には Authorization: Bearer <Cognito の ID トークン> を必須にし、
 * 署名を確かめたうえで sub が持ち主と一致するかを見る。連携していない記録はこれまでどおり通す。
 *
 * 使い方: export const handler = guarded(_handler)
 *   端末IDはクエリの deviceId か、JSON ボディの deviceId から読む。
 */
import type { APIGatewayProxyEvent, APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import { ddb } from './dynamodb';

const LINKS_TABLE = process.env.ACCOUNT_LINKS_TABLE;
// 妖怪屋のアカウント（event.youkaiya.jp と共有するプール・妖怪コレクション用クライアント）。docs/account.md
const USER_POOL_ID = process.env.COGNITO_USER_POOL_ID ?? 'ap-northeast-1_CAug8JqiF';
const CLIENT_ID = process.env.COGNITO_CLIENT_ID ?? '69d8l7kr2s2bv6js49jkjfuir9';
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

let verifier: ReturnType<typeof CognitoJwtVerifier.create> | null = null;
const getVerifier = () => (verifier ??= CognitoJwtVerifier.create({ userPoolId: USER_POOL_ID, tokenUse: 'id', clientId: CLIENT_ID }));

// 持ち主の引き当ては1分だけ覚える（連携の直後に効くよう短め）
const ownerCache = new Map<string, { at: number; sub: string | null }>();
const CACHE_MS = 60_000;

async function ownerOf(deviceId: string): Promise<string | null> {
  const hit = ownerCache.get(deviceId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.sub;
  const res = await ddb.send(new GetCommand({ TableName: LINKS_TABLE, Key: { pk: `player#${deviceId}` }, ProjectionExpression: '#s', ExpressionAttributeNames: { '#s': 'sub' } }));
  const sub = (res.Item?.sub as string | undefined) ?? null;
  ownerCache.set(deviceId, { at: Date.now(), sub });
  return sub;
}

function bodyDeviceIdOf(event: APIGatewayProxyEvent): string | null {
  if (!event.body) return null;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    const b = JSON.parse(raw);
    return typeof b?.deviceId === 'string' ? b.deviceId : null;
  } catch { return null; }
}

export function deviceIdOf(event: APIGatewayProxyEvent): string | null {
  const q = event.queryStringParameters?.deviceId;
  if (q) return q;
  return bodyDeviceIdOf(event);
}

/** 通してよければ null、だめなら 401 の応答を返す */
export async function checkOwner(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult | null> {
  if (!LINKS_TABLE) return null;
  // クエリとボディの両方に端末IDがあって食い違う要求は通さない。
  // （ガードはクエリ側、処理本体はボディ側を使うため、食い違うと別人の記録をガードなしで操作できてしまう）
  const q = event.queryStringParameters?.deviceId;
  const b = bodyDeviceIdOf(event);
  if (q && b && q !== b) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'DEVICE_ID_MISMATCH' }) };
  }
  const deviceId = q || b;
  if (!deviceId) return null;
  const owner = await ownerOf(deviceId);
  if (!owner) return null;

  const deny = (reason: string) => ({ statusCode: 401, headers: HEADERS, body: JSON.stringify({ error: 'OWNER_AUTH_REQUIRED', reason }) });
  const h = event.headers ?? {};
  const auth = h.Authorization ?? h.authorization ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return deny('no_token');
  try {
    const payload = await getVerifier().verify(token);
    return payload.sub === owner ? null : deny('not_owner');
  } catch {
    return deny('invalid_token');
  }
}

export function guarded(inner: APIGatewayProxyHandler): APIGatewayProxyHandler {
  return async (event, context, callback) => {
    const denied = await checkOwner(event);
    if (denied) return denied;
    return inner(event, context, callback) as Promise<APIGatewayProxyResult>;
  };
}

/** Authorization の ID トークンが yc_admin（管理者）のものか。デバッグ用の操作を許すときに使う */
export async function isAdminRequest(event: APIGatewayProxyEvent): Promise<boolean> {
  const h = event.headers ?? {};
  const auth = h.Authorization ?? h.authorization ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  try {
    const payload = await getVerifier().verify(auth.slice(7));
    const g = payload['cognito:groups'];
    return Array.isArray(g) && g.includes('yc_admin');
  } catch {
    return false;
  }
}
