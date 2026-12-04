/**
 * 催しの引換コード（受付で売る「販売コード」）をまとめて発行し、印刷用の CSV に書き出す。
 * コードは冊子・チケット・カードに印字し、アプリの「コードで解放」に入力すると解放される。
 *
 * 実行（backend/ から。AWS 認証情報が必要）:
 *   node scripts/generate-event-codes.mjs <event_id> <枚数> [--label 配布先] [--out 出力CSV]
 *   例: node scripts/generate-event-codes.mjs yukionna2027 300 --label kokugakuin
 *
 * - CSV の url 列は、そのまま QR コードにする（スマホのカメラで読むとアプリが開き、自動で解放される）。
 *   アプリ内の「QRコードで読み取る」でも読める。code 列は手入力用に券面へ併記する
 * - label は配布先（國學院大學の飲み歩きチケット＝kokugakuin、受付販売＝uketsuke など）。batch にも入る
 * - 出力した CSV は「お金と同じ」扱い。リポジトリにコミットしない（.gitignore 済み）
 * - コードの形式・文字種は src/lib/events/logic.ts と同じ（見間違えやすい 0/O/1/I/L を使わない）
 * - batch 列に発行回を残すので、紛失時はその回のコードだけ無効化できる
 */
import { randomBytes } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.EVENT_CODES_TABLE ?? 'youkai-event-codes';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 12;

const APP_URL = process.env.APP_URL ?? 'https://www.youkai-collection.jp/';
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const label = opt('--label') ?? 'general';
const outArg = opt('--out');
const [eventId, countArg] = args;
const count = Number(countArg);
if (!eventId || !Number.isInteger(count) || count < 1 || count > 5000 || !/^[a-z0-9_-]+$/.test(label)) {
  console.error('usage: node scripts/generate-event-codes.mjs <event_id> <枚数(1-5000)> [--label 配布先(英小文字)] [--out 出力CSV]');
  process.exit(1);
}
const batch = `${eventId}-${label}-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)}`;
const out = outArg ?? path.join('event-codes', `${batch}.csv`);

function makeCode() {
  let s = '';
  while (s.length < LENGTH) {
    for (const b of randomBytes(LENGTH)) {
      if (b < 248 && s.length < LENGTH) s += ALPHABET[b % ALPHABET.length];
    }
  }
  return s;
}
const fmt = (c) => c.match(/.{1,4}/g).join('-');
const qrUrl = (c) => `${APP_URL}?event=${encodeURIComponent(eventId)}&code=${fmt(c)}`;

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const rows = [];
const now = new Date().toISOString();
while (rows.length < count) {
  const code = makeCode();
  try {
    await ddb.send(new PutCommand({
      TableName: TABLE,
      Item: { code, event_id: eventId, kind: 'sale', label, batch, created_at: now, transfers: 0 },
      ConditionExpression: 'attribute_not_exists(code)',
    }));
    rows.push(code);
  } catch (e) {
    if (e.name !== 'ConditionalCheckFailedException') throw e;
  }
}

await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, ['no,code,url,batch', ...rows.map((c, i) => `${i + 1},${fmt(c)},${qrUrl(c)},${batch}`)].join('\n') + '\n', 'utf8');
console.log(`${rows.length} 件を発行しました（batch ${batch}）→ ${out}`);
