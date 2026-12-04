/**
 * 催しの限定妖怪を kodama_db に登録する（画像を S3 に置き、rally_key 付きで登録）。
 *
 * 入力: scripts/data/<event_id>-yokai.json（名前・かな・伝承文・妖力・画像・座標）
 * 処理（--apply のときだけ書き込む）:
 *   1. 画像をカメラ用 PNG（長辺1500px以内）とマーカー用サムネ（144px webp）に変換して S3 へ
 *        youkai/<id>_camera.png / thumbs/<id>_camera.webp
 *   2. kodama_db に登録（rally_key・is_original: true。既にあれば --force が無い限り触らない）
 *
 * 実行（backend/ から。AWS 認証情報が必要）:
 *   node scripts/register-event-yokai.mjs yukionna2027                  # 確認だけ
 *   node scripts/register-event-yokai.mjs yukionna2027 --apply          # 座標がすべて入っていれば登録
 *   node scripts/register-event-yokai.mjs yukionna2027 --apply --placeholder   # 座標が空のものを会場の中心付近に仮置き（テスト用）
 *   オプション: --force（登録済みでも上書き）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '../..');
const BUCKET = process.env.IMAGES_BUCKET ?? 'youkai-collection-images';
const YOUKAI_TABLE = process.env.YOUKAI_TABLE ?? 'kodama_db';
const CACHE_CONTROL = 'public, max-age=604800';

// config/events.ts の会場の中心（仮置き用）。events.ts を直したらここも合わせる
const AREA = { yukionna2027: { lat: 37.064969, lon: 138.599411 } };

const args = process.argv.slice(2);
const eventId = args.find((a) => !a.startsWith('--'));
const APPLY = args.includes('--apply');
const FORCE = args.includes('--force');
const PLACEHOLDER = args.includes('--placeholder');
if (!eventId) { console.error('usage: node scripts/register-event-yokai.mjs <event_id> [--apply] [--placeholder] [--force]'); process.exit(1); }

const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', `${eventId}-yokai.json`), 'utf8'));
const missing = data.yokai.filter((y) => y.lat == null || y.lon == null);
if (APPLY && missing.length && !PLACEHOLDER) {
  console.error(`座標が未設定: ${missing.map((y) => y.name).join('、')}（--placeholder で仮置き）`);
  process.exit(1);
}

const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

let k = 0;
for (const y of data.yokai) {
  const file = path.join(REPO, y.image);
  const camera = await sharp(file).resize(1500, 1500, { fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  const thumb = await sharp(camera).resize(144, 144, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  const cameraKey = `youkai/${y.id}_camera.png`;
  const thumbKey = `thumbs/${y.id}_camera.webp`;

  let lat = y.lat, lon = y.lon;
  if (lat == null || lon == null) {
    const c = AREA[eventId];
    lat = c.lat + 0.0006 * Math.cos(k); lon = c.lon + 0.0008 * Math.sin(k); k++;
  }
  const head = `${y.name}（${y.id}）`;
  if (!APPLY) {
    console.log(`${head} 確認のみ: camera ${(camera.length / 1024).toFixed(0)}KB / thumb ${(thumb.length / 1024).toFixed(1)}KB / 座標 ${y.lat == null ? '未設定' : `${lat},${lon}`}`);
    continue;
  }
  const existing = (await ddb.send(new GetCommand({ TableName: YOUKAI_TABLE, Key: { yokai_id: y.id } }))).Item;
  if (existing && !FORCE) { console.log(`${head} 登録済みのためスキップ（--force で上書き）`); continue; }

  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: cameraKey, Body: camera, ContentType: 'image/png', CacheControl: CACHE_CONTROL }));
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: thumbKey, Body: thumb, ContentType: 'image/webp', CacheControl: CACHE_CONTROL }));
  await ddb.send(new PutCommand({
    TableName: YOUKAI_TABLE,
    Item: {
      ...(existing ?? {}),
      yokai_id: y.id, name: y.name, kana: y.kana,
      notes: y.notes, appearance: y.notes,
      latitude: lat, longitude: lon,
      prefecture: '新潟県', regions: [data.region], region_detail: y.shop ? `${data.region} ${y.shop}` : data.region,
      youryoku: y.youryoku, rarity: y.rarity,
      rally_key: data.rally_key, is_original: true,
      images: [cameraKey], image_types: ['camera'], image_captions: [`絵：${data.credit}`],
    },
    ...(FORCE ? {} : { ConditionExpression: 'attribute_not_exists(yokai_id)' }),
  }));
  console.log(`${head} 登録しました @ ${lat},${lon}${y.lat == null ? '（仮置き）' : ''}`);
}
