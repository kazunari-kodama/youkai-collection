/**
 * 催しの「共用コード」を1つ発行する。1つのコードで、何台の端末でも解放できる（端末ごとに解放する）。
 * 地元の方の試遊、関係者への配布、イベントでまとめて配るときなどに使う。
 *
 * 実行（backend/ から。AWS 認証情報が必要）:
 *   node scripts/create-shared-code.mjs <event_id> --label 配布先 [--max-uses 台数] [--expires YYYY-MM-DD] [--anytime] [--code 好きなコード]
 *   例: node scripts/create-shared-code.mjs yukionna2027 --label matsunoyama-trial --max-uses 100 --expires 2027-03-31 --anytime
 *
 * - --max-uses : 使える端末の数の上限。省くと無制限（コードが SNS などに広まると無料で遊ばれ放題になるので、なるべく付ける）
 * - --expires  : この日（日本時間）の終わりまで使える。省くと期限なし
 * - --anytime  : 会期の外（公開前・終了後）でも解放でき、限定妖怪・立ち寄りが反応する。会期前の試遊用
 * - --code     : 覚えやすいコードを自分で決めるとき。12文字、使える字は A-Z と 2-9 のうち 0/O/1/I/L を除いたもの
 *                （ハイフン・空白は無視）。省くとランダムに作る
 * - 出力の url をそのまま QR コードにすると、スマホのカメラで読むだけで解放される
 * - 使われた台数は youkai-event-codes の uses で見られる。止めたいときはその行を消すか、expires_at を過去にする
 * - コードはお金と同じ扱い。リポジトリ（公開）に書かない
 */
import { randomBytes } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.EVENT_CODES_TABLE ?? 'youkai-event-codes';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 12;
const APP_URL = process.env.APP_URL ?? 'https://www.youkai-collection.jp/';

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const anytime = flag('--anytime');
const label = opt('--label');
const maxUsesArg = opt('--max-uses');
const expiresArg = opt('--expires');
const codeArg = opt('--code');
const [eventId] = args;

const usage = () => {
  console.error('usage: node scripts/create-shared-code.mjs <event_id> --label 配布先(英小文字) [--max-uses 台数] [--expires YYYY-MM-DD] [--anytime] [--code 12文字]');
  process.exit(1);
};
if (!eventId || !label || !/^[a-z0-9_-]+$/.test(label)) usage();
const maxUses = maxUsesArg === undefined ? undefined : Number(maxUsesArg);
if (maxUses !== undefined && (!Number.isInteger(maxUses) || maxUses < 1)) usage();
let expiresAt;
if (expiresArg !== undefined) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresArg)) usage();
  // その日の終わり（日本時間）まで使える
  expiresAt = new Date(Date.parse(`${expiresArg}T00:00:00+09:00`) + 86_400_000).toISOString();
}

function makeCode() {
  let s = '';
  while (s.length < LENGTH) {
    for (const b of randomBytes(LENGTH)) {
      if (b < 248 && s.length < LENGTH) s += ALPHABET[b % ALPHABET.length];
    }
  }
  return s;
}
let code = codeArg ? codeArg.normalize('NFKC').toUpperCase().replace(/[\s\-_]/g, '') : makeCode();
if (code.length !== LENGTH || [...code].some((c) => !ALPHABET.includes(c))) {
  console.error(`コードの形が違います（12文字、使える字: ${ALPHABET}）`);
  process.exit(1);
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
try {
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: {
      code, event_id: eventId, kind: 'shared', label, uses: 0, created_at: new Date().toISOString(),
      ...(maxUses ? { max_uses: maxUses } : {}),
      ...(expiresAt ? { expires_at: expiresAt } : {}),
      ...(anytime ? { anytime: true } : {}),
    },
    ConditionExpression: 'attribute_not_exists(code)',
  }));
} catch (e) {
  if (e.name === 'ConditionalCheckFailedException') { console.error('そのコードはもう使われています。別のコードにしてください'); process.exit(1); }
  throw e;
}

const fmt = code.match(/.{1,4}/g).join('-');
console.log(`共用コードを発行しました（${eventId} / ${label}）`);
console.log(`  コード : ${fmt}`);
console.log(`  QR用URL: ${APP_URL}?event=${encodeURIComponent(eventId)}&code=${fmt}`);
console.log(`  上限   : ${maxUses ? `${maxUses}台` : '無制限'}　期限: ${expiresArg ? `${expiresArg} まで` : 'なし'}　会期外: ${anytime ? '遊べる' : '会期中だけ'}`);
