/**
 * プレミアム（学術モード・アカウント連携）の「招待コード」を発行する。決済なしでプレミアムになれる。
 * 研究チームの協力者・有識者など、無料で招く人に配る。
 *
 * 実行（backend/ から。AWS 認証情報が必要）:
 *   node scripts/create-premium-invite.mjs --label 配布先 [--max-uses 人数] [--expires YYYY-MM-DD] [--code 好きなコード]
 *   例: node scripts/create-premium-invite.mjs --label research-team-2027 --max-uses 30 --expires 2027-03-31
 *
 * - 出力の URL を開いてログイン（または新規登録）すると、自動でプレミアムになる。コードの入力は要らない
 * - --max-uses : 使える人数の上限（省くと無制限。URL が広まったときに備えて、なるべく付ける）
 * - --expires  : この日（日本時間）の終わりまで使える
 * - 1人ずつ別のコードにしたいときは、--max-uses 1 で人数分発行する
 * - 使った人の名簿: youkai-premium-invites で code = <コード> かつ sk が USE# で始まる行（メール・日時）
 * - 止めたいときは META 行の expires_at を過去にする（すでにプレミアムになった人はそのまま）
 * - コードは公開リポジトリに書かない
 */
import { randomBytes } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

const TABLE = process.env.PREMIUM_INVITES_TABLE ?? 'youkai-premium-invites';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 12;
const APP_URL = process.env.APP_URL ?? 'https://www.youkai-collection.jp/';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const label = opt('--label');
const maxUsesArg = opt('--max-uses');
const expiresArg = opt('--expires');
const codeArg = opt('--code');

const usage = () => {
  console.error('usage: node scripts/create-premium-invite.mjs --label 配布先(英小文字) [--max-uses 人数] [--expires YYYY-MM-DD] [--code 12文字]');
  process.exit(1);
};
if (!label || !/^[a-z0-9_-]+$/.test(label)) usage();
const maxUses = maxUsesArg === undefined ? undefined : Number(maxUsesArg);
if (maxUses !== undefined && (!Number.isInteger(maxUses) || maxUses < 1)) usage();
let expiresAt;
if (expiresArg !== undefined) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiresArg)) usage();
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
const code = codeArg ? codeArg.normalize('NFKC').toUpperCase().replace(/[\s\-_]/g, '') : makeCode();
if (code.length !== LENGTH || [...code].some((c) => !ALPHABET.includes(c))) {
  console.error(`コードの形が違います（12文字、使える字: ${ALPHABET}）`);
  process.exit(1);
}

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
try {
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: {
      code, sk: 'META', label, uses: 0, created_at: new Date().toISOString(),
      ...(maxUses ? { max_uses: maxUses } : {}),
      ...(expiresAt ? { expires_at: expiresAt } : {}),
    },
    ConditionExpression: 'attribute_not_exists(code)',
  }));
} catch (e) {
  if (e.name === 'ConditionalCheckFailedException') { console.error('そのコードはもう使われています'); process.exit(1); }
  throw e;
}

const fmt = code.match(/.{1,4}/g).join('-');
console.log(`招待コードを発行しました（${label}）`);
console.log(`  コード  : ${fmt}`);
console.log(`  招待URL : ${APP_URL}academic.html?invite=${fmt}`);
console.log(`  上限    : ${maxUses ? `${maxUses}人` : '無制限'}　期限: ${expiresArg ? `${expiresArg} まで` : 'なし'}`);
