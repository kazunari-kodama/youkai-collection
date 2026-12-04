import type { APIGatewayProxyHandler } from 'aws-lambda';
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, FLYING_SHIKIGAMI_TABLE } from '../lib/dynamodb';
import { isValidDeviceId } from '../lib/deviceId';
import { guarded } from '../lib/ownerGuard';

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
};

const _handler: APIGatewayProxyHandler = async (event) => {
  const deviceId = event.queryStringParameters?.deviceId;
  if (!isValidDeviceId(deviceId)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing deviceId' }) };
  }

  const res = await ddb.send(new QueryCommand({
    TableName: FLYING_SHIKIGAMI_TABLE,
    KeyConditionExpression: 'deviceId = :d',
    FilterExpression: '#st = :flying',
    ExpressionAttributeNames: { '#st': 'status' },
    ExpressionAttributeValues: { ':d': deviceId, ':flying': 'flying' },
  }));

  const items = res.Items ?? [];

  return {
    statusCode: 200,
    headers: HEADERS,
    body: JSON.stringify({ shikigami: items }),
  };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
