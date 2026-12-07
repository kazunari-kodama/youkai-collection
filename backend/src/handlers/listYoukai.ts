import type { APIGatewayProxyHandler } from 'aws-lambda';
import { YOUKAI_TABLE, scanAll, toYokaiListItem } from '../lib/dynamodb';
import type { YokaiDBItem, YokaiListItem } from '../types/youkai';
import { memo } from '../lib/memo';

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
};

// 起動のたびに全員が呼ぶので、1分だけ使い回す（CMS で直した妖怪は1分ほどで反映される）
export const handler: APIGatewayProxyHandler = async () => {
  const body = await memo('youkai-list', 60_000, load);
  return { statusCode: 200, headers: { ...HEADERS, 'Cache-Control': 'public, max-age=60' }, body };
};

async function load(): Promise<string> {
  const scanned = await scanAll<YokaiDBItem>({
    TableName: YOUKAI_TABLE,
    // 座標の無い妖怪が1件でも混ざると地図の描画が止まるので、ここで除く。
    // 雑妖（zatsuyo）は座標を持たないが、図鑑に並べるために返す（lat/lon は null、zatsuyo: true）。
    // 地図側は lat/lon が数値のものだけを描くので、古い画面でも止まらない
    FilterExpression: 'attribute_not_exists(rally_key) AND ((attribute_exists(latitude) AND attribute_exists(longitude)) OR zatsuyo = :t)',
    ProjectionExpression: 'yokai_id, #n, kana, latitude, longitude, images, night_only, #rq, zatsuyo, prefecture, youryoku',
    ExpressionAttributeNames: { '#n': 'name', '#rq': 'require_qr' },
    ExpressionAttributeValues: { ':t': true },
  });

  const items: YokaiListItem[] = scanned.map((y) => {
    const item = toYokaiListItem(y);
    return y.zatsuyo ? { ...item, lat: null, lon: null } as unknown as YokaiListItem : item;
  });

  return JSON.stringify(items);
}
