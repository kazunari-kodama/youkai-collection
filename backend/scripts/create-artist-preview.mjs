/**
 * イラストレーター専用の「確認リンク」を発行する。
 * 開くと、その作者の妖怪だけを、現地に行かずに確かめられる（地図の場所・出会いの画面・図鑑の詳細・写真）。
 * 記録は付かない。ほかの作者の絵は見えない。
 *
 * 実行（backend/ から。AWS 認証情報が必要）:
 *   node scripts/create-artist-preview.mjs "<クレジット名>"     例: node scripts/create-artist-preview.mjs moroQQQ
 *   node scripts/create-artist-preview.mjs --revoke <token>     リンクを止める
 *
 * - クレジット名は kodama_db の illustrator と完全に同じにする（register-illustrations.mjs の credit 列）
 * - 同じ作者にもう一度発行すると、別のリンクが増える（前のリンクも使える。止めるときは --revoke）
 */
import { randomBytes } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.ARTIST_PREVIEWS_TABLE ?? 'youkai-artist-previews';
const YOUKAI_TABLE = process.env.YOUKAI_TABLE ?? 'kodama_db';
const APP_URL = process.env.APP_URL ?? 'https://www.youkai-collection.jp/';
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const args = process.argv.slice(2);
if (args[0] === '--revoke' && args[1]) {
  await ddb.send(new UpdateCommand({
    TableName: TABLE, Key: { token: args[1] },
    UpdateExpression: 'SET revoked = :t, revoked_at = :now',
    ConditionExpression: 'attribute_exists(#tk)',
    ExpressionAttributeNames: { '#tk': 'token' },
    ExpressionAttributeValues: { ':t': true, ':now': new Date().toISOString() },
  }));
  console.log(`止めました: ${args[1]}`);
  process.exit(0);
}

const artist = args[0];
if (!artist) {
  console.error('usage: node scripts/create-artist-preview.mjs "<クレジット名>" | --revoke <token>');
  process.exit(1);
}

// その名前の作品があるか確かめる（打ち間違い防止）
const works = [];
let key;
do {
  const r = await ddb.send(new ScanCommand({
    TableName: YOUKAI_TABLE, ExclusiveStartKey: key,
    FilterExpression: 'illustrator = :a', ExpressionAttributeValues: { ':a': artist },
    ProjectionExpression: '#n', ExpressionAttributeNames: { '#n': 'name' },
  }));
  works.push(...(r.Items ?? []).map((i) => i.name));
  key = r.LastEvaluatedKey;
} while (key);
if (!works.length) {
  console.error(`「${artist}」の作品が kodama_db に見つかりません（クレジット名を確かめてください）`);
  process.exit(1);
}

const token = randomBytes(12).toString('base64url');
await ddb.send(new PutCommand({
  TableName: TABLE,
  Item: { token, artist, created_at: new Date().toISOString() },
  ConditionExpression: 'attribute_not_exists(#tk)',
  ExpressionAttributeNames: { '#tk': 'token' },
}));
console.log(`確認リンクを発行しました（${artist}・${works.length}体: ${works.join('、')}）`);
console.log(`  ${APP_URL}?preview=${token}`);
