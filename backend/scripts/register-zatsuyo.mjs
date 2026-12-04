/**
 * 雑妖（翡翠の人魂からだけ出る小物の妖）を kodama_db に登録する。
 *
 * 入力: scripts/data/zatsuyo.json
 * 処理（--apply のときだけ書き込む）:
 *   1. 画像をカメラ用 PNG（長辺800px以内。小物なので軽くする）とサムネ（144px webp）に変換して S3 へ
 *        youkai/<id>_camera.png / thumbs/<id>_camera.webp
 *   2. kodama_db に zatsuyo: true・座標なしで登録する。座標が無いので地図の固定配置には出ず、
 *      計算配置の抽選（lib/spawn/pool.ts）だけが拾う
 *
 * 実行（backend/ から。AWS 認証情報が必要）:
 *   node scripts/register-zatsuyo.mjs            # 確認だけ
 *   node scripts/register-zatsuyo.mjs --apply    # 登録（登録済みは --force が無い限り触らない）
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

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'zatsuyo.json'), 'utf8'));
const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

for (const y of data.yokai) {
  const camera = await sharp(path.join(REPO, y.image)).resize(800, 800, { fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  const thumb = await sharp(camera).resize(144, 144, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  const cameraKey = `youkai/${y.id}_camera.png`;
  const thumbKey = `thumbs/${y.id}_camera.webp`;
  const head = `${y.name}（${y.id}）`;
  if (!APPLY) {
    console.log(`${head} 確認のみ: camera ${(camera.length / 1024).toFixed(0)}KB / thumb ${(thumb.length / 1024).toFixed(1)}KB`);
    continue;
  }
  const existing = (await ddb.send(new GetCommand({ TableName: YOUKAI_TABLE, Key: { yokai_id: y.id } }))).Item;
  if (existing && !FORCE) { console.log(`${head} 登録済みのためスキップ（--force で上書き）`); continue; }

  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: cameraKey, Body: camera, ContentType: 'image/png', CacheControl: CACHE_CONTROL }));
  await s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: thumbKey, Body: thumb, ContentType: 'image/webp', CacheControl: CACHE_CONTROL }));
  await ddb.send(new PutCommand({
    TableName: YOUKAI_TABLE,
    Item: {
      yokai_id: y.id, name: y.name, kana: y.kana,
      notes: y.notes, appearance: y.notes,
      category: '雑妖', zatsuyo: true,
      youryoku: 1, rarity: 'common', is_original: true,
      images: [cameraKey], image_types: ['camera'], image_captions: [`絵：${data.credit}`],
    },
    ...(FORCE ? {} : { ConditionExpression: 'attribute_not_exists(yokai_id)' }),
  }));
  console.log(`${head} 登録しました`);
}
