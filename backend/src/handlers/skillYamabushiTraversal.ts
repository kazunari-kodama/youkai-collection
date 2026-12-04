import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE, CAPTURES_TABLE, YOUKAI_TABLE, scanAll } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';
import { withSkillRank } from '../lib/skillRank';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const BONUS_PER_20PCT = 1;
const BONUS_MAX       = 5;

const _handler: APIGatewayProxyHandler = async (event) => {
  const deviceId = event.queryStringParameters?.deviceId;
  if (!isValidDeviceId(deviceId)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing deviceId' }) };
  }

  const profileRes = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    ProjectionExpression: '#j',
    ExpressionAttributeNames: { '#j': 'job' },
  }));
  if (profileRes.Item?.job !== 'yamabushi') {
    return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Yamabushi only' }) };
  }

  // 封印・契約済み妖怪を取得
  const capturesRes = await ddb.send(new QueryCommand({
    TableName: CAPTURES_TABLE,
    KeyConditionExpression: 'deviceId = :d',
    ExpressionAttributeValues: { ':d': deviceId },
    ProjectionExpression: 'youkaiId, actionType',
  }));
  const sealedIds = new Set(
    (capturesRes.Items ?? [])
      .filter((c) => c.actionType === 'seal' || c.actionType === 'bond')
      .map((c) => c.youkaiId as string),
  );

  // 全妖怪をスキャンして都道府県情報を取得
  const allYoukai = await scanAll<Record<string, unknown>>({
    TableName: YOUKAI_TABLE,
    ProjectionExpression: 'yokai_id, prefecture, regions',
  });

  // 都道府県ごとに集計（prefecture 優先、未設定時は regions[0] にフォールバック）
  const prefMap = new Map<string, { total: number; sealed: number }>();
  for (const y of allYoukai) {
    const pref =
      (y.prefecture as string | undefined) ??
      (y.regions as string[] | undefined)?.[0] ??
      '不明';
    if (!prefMap.has(pref)) prefMap.set(pref, { total: 0, sealed: 0 });
    const r = prefMap.get(pref)!;
    r.total += 1;
    if (sealedIds.has(y.yokai_id as string)) r.sealed += 1;
  }

  // 1体も配置されていない都道府県は除外（Map上ありえないが明示）
  const prefectures = Array.from(prefMap.entries())
    .filter(([, { total }]) => total > 0)
    .map(([name, { total, sealed }]) => ({
      name,
      total,
      sealed,
      rate_pct: Math.round((sealed / total) * 100),
    }))
    .sort((a, b) => b.rate_pct - a.rate_pct || a.name.localeCompare(b.name, 'ja'));

  const totalYoukai = allYoukai.length;
  const totalSealed = sealedIds.size;
  const overallPct  = totalYoukai > 0 ? Math.round((totalSealed / totalYoukai) * 100) : 0;
  const bonus       = Math.min(BONUS_MAX, Math.floor(overallPct / 20) * BONUS_PER_20PCT);

  await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression: 'SET yamabushi_traversal_bonus = :b',
    ExpressionAttributeValues: { ':b': bonus },
  }));

  return {
    statusCode: 200,
    headers: HEADERS,
    body: JSON.stringify({ prefectures, overall_pct: overallPct, bonus }),
  };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(withSkillRank('yamabushi_traversal', _handler));
