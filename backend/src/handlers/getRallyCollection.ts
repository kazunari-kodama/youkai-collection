import type { APIGatewayProxyHandler } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, CAPTURES_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
};

const _handler: APIGatewayProxyHandler = async (event) => {
  const { deviceId, key } = event.queryStringParameters ?? {};
  if (!isValidDeviceId(deviceId) || !key) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'deviceId and key required' }) };
  }

  const result = await ddb.send(
    new QueryCommand({
      TableName: CAPTURES_TABLE,
      KeyConditionExpression: 'deviceId = :d',
      FilterExpression: 'rally_key = :k',
      ExpressionAttributeValues: { ':d': deviceId, ':k': key },
    }),
  );

  return { statusCode: 200, headers: HEADERS, body: JSON.stringify(result.Items ?? []) };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
