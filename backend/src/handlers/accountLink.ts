/**
 * POST /account/link { deviceId, choose?: 'account' | 'device' }   （Cognito 認証。ログインしていれば誰でも。2026-12-10 に無料の登録者へ開いた）
 *
 * アカウント連携: アカウントに「代表の端末ID（player_id）」を1つ持たせ、どの端末でもログインすれば
 * 同じ記録で遊べるようにする。ゲームの記録はすべて端末IDに結びついているので、テーブルは作り替えず、
 * 端末側がこの API の返す player_id に切り替える（クッキーの端末IDを書き換えて開き直す）。
 *
 * テーブル youkai-account-links（pk のみ）に2種類の行を置く:
 *   sub#<Cognito sub>      → player_id      アカウントの代表の記録
 *   player#<端末ID>        → sub            その記録の持ち主（1つの記録を2つのアカウントが取り合わないため）
 *
 * 応答の status:
 *   linked   : この端末の記録がアカウントの記録（何もしなくてよい）
 *   switch   : player_id に切り替える（新しい端末でまだ遊んでいない・または choose=account）
 *   conflict : 端末にもアカウントにも記録がある。両方の要約を返すので、どちらを残すか選んでもらう
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import crypto from 'node:crypto';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, CAPTURES_TABLE, PLAYER_PROFILE_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { grantHaku, HAKU_REWARDS, movePendingHaku } from '../lib/haku';

const LINKS_TABLE = process.env.ACCOUNT_LINKS_TABLE!;
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

interface Summary { captured: number; rank: string; exp: number; job: string | null }

async function summarize(playerId: string): Promise<Summary> {
  const [caps, prof] = await Promise.all([
    ddb.send(new QueryCommand({
      TableName: CAPTURES_TABLE,
      KeyConditionExpression: 'deviceId = :d',
      FilterExpression: 'actionType IN (:s, :b, :r)',
      ExpressionAttributeValues: { ':d': playerId, ':s': 'seal', ':b': 'bond', ':r': 'release' },
      Select: 'COUNT',
    })),
    ddb.send(new GetCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId: playerId },
      ProjectionExpression: '#r, exp, job', ExpressionAttributeNames: { '#r': 'rank' },
    })),
  ]);
  return {
    captured: caps.Count ?? 0,
    rank: (prof.Item?.rank as string | undefined) ?? 'C',
    exp: (prof.Item?.exp as number | undefined) ?? 0,
    job: (prof.Item?.job as string | undefined) ?? null,
  };
}
const isEmpty = (s: Summary) => s.captured === 0 && s.exp === 0;

/** アカウントの代表を player に付け替える（前の代表の持ち主の行は外す） */
async function setLink(sub: string, player: string, previous?: string) {
  const now = new Date().toISOString();
  await ddb.send(new TransactWriteCommand({
    TransactItems: [
      { Put: { TableName: LINKS_TABLE, Item: { pk: `sub#${sub}`, player_id: player, linked_at: now } } },
      {
        Put: {
          TableName: LINKS_TABLE, Item: { pk: `player#${player}`, sub, linked_at: now },
          // ほかのアカウントの記録は奪えない
          ConditionExpression: 'attribute_not_exists(pk) OR #s = :sub',
          ExpressionAttributeNames: { '#s': 'sub' }, ExpressionAttributeValues: { ':sub': sub },
        },
      },
      ...(previous && previous !== player
        ? [{ Delete: { TableName: LINKS_TABLE, Key: { pk: `player#${previous}` } } }]
        : []),
    ],
  }));
}

/**
 * 応答の前に、この端末の記録に溜めた魄をアカウントの財布へ移す（docs/haku.md §5）。
 * ほかのアカウントの記録からは移さない。移した額を応答に添える。
 */
async function withHaku(sub: string, deviceId: string, deviceIsOthers: boolean, r: ReturnType<typeof res>) {
  if (r.statusCode !== 200) return r;
  const moved = deviceIsOthers ? 0 : await movePendingHaku(deviceId, sub);
  // アカウントを作った御礼（アカウントごとに1回。docs/haku.md §4-4）
  const signup = await grantHaku({
    deviceId, sub, amount: HAKU_REWARDS.signup.amount, reason: 'signup', key: `signup#${sub}`,
  });
  if (!moved && !signup.granted) return r;
  return res(200, {
    ...JSON.parse(r.body),
    ...(moved ? { haku_moved: moved } : {}),
    ...(signup.granted ? { haku_gained: signup.amount } : {}),
  });
}

export const handler: APIGatewayProxyHandler = async (event) => {
  const claims = event.requestContext.authorizer?.claims ?? {};
  const sub = claims.sub as string | undefined;
  if (!sub) return res(401, { error: 'UNAUTHORIZED' });

  let body: { deviceId?: string; choose?: string };
  try { body = JSON.parse(event.body ?? '{}'); } catch { return res(400, { error: 'Invalid JSON' }); }
  const { deviceId, choose } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });

  const [mine, deviceOwner] = await Promise.all([
    ddb.send(new GetCommand({ TableName: LINKS_TABLE, Key: { pk: `sub#${sub}` } })),
    ddb.send(new GetCommand({ TableName: LINKS_TABLE, Key: { pk: `player#${deviceId}` } })),
  ]);
  const accountPlayer = mine.Item?.player_id as string | undefined;
  const ownerOfDevice = deviceOwner.Item?.sub as string | undefined;
  const deviceIsOthers = !!ownerOfDevice && ownerOfDevice !== sub;

  // まだアカウントに記録が無い
  if (!accountPlayer) {
    if (deviceIsOthers) {
      // この端末の記録はほかのアカウントのもの。新しい空の記録を作ってそちらへ
      const fresh = crypto.randomUUID();
      await setLink(sub, fresh);
      return withHaku(sub, deviceId, deviceIsOthers, res(200, { status: 'switch', player_id: fresh, reason: 'device_owned_by_other' }));
    }
    await setLink(sub, deviceId);
    return withHaku(sub, deviceId, deviceIsOthers, res(200, { status: 'linked', player_id: deviceId, created: true }));
  }

  if (accountPlayer === deviceId) return withHaku(sub, deviceId, deviceIsOthers, res(200, { status: 'linked', player_id: deviceId }));

  // 端末とアカウントで記録が違う
  if (choose === 'account') return withHaku(sub, deviceId, deviceIsOthers, res(200, { status: 'switch', player_id: accountPlayer }));
  if (choose === 'device') {
    if (deviceIsOthers) return res(409, { error: 'DEVICE_OWNED_BY_OTHER' });
    await setLink(sub, deviceId, accountPlayer);
    return withHaku(sub, deviceId, deviceIsOthers, res(200, { status: 'linked', player_id: deviceId, replaced: true }));
  }

  const [account, device] = await Promise.all([summarize(accountPlayer), summarize(deviceId)]);
  // 新しい端末でまだ遊んでいなければ、聞かずにアカウントの記録へ
  if (isEmpty(device) || deviceIsOthers) return withHaku(sub, deviceId, deviceIsOthers, res(200, { status: 'switch', player_id: accountPlayer, account }));
  return withHaku(sub, deviceId, deviceIsOthers, res(200, { status: 'conflict', account, device }));
};
