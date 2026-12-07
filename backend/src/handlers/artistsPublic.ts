/**
 * イラストレーターまわりの公開 API（認証なし）。
 *
 * GET /preview/artist?token=  作者専用の確認リンク。その作者の妖怪だけを、場所と絵つきで返す
 *                             （scripts/create-artist-preview.mjs で発行。youkai-artist-previews に token → 作者名）
 * GET /artists                絵師さんの一覧ページ（frontend/about/artists/）。作者ごとの作品（名前・都道府県・小さい絵）
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, YOUKAI_TABLE, IMAGES_BASE_URL, scanAll, toCameraUrl, toThumbUrl } from '../lib/dynamodb';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const PREVIEWS_TABLE = process.env.ARTIST_PREVIEWS_TABLE!;

interface Work {
  yokai_id: string; name: string; kana?: string; illustrator: string;
  latitude?: number; longitude?: number; prefecture?: string; region_detail?: string;
  images?: string[];
}

let cache: { at: number; works: Work[] } | null = null;

async function loadWorks(): Promise<Work[]> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.works;
  const works = await scanAll<Work>({
    TableName: YOUKAI_TABLE,
    FilterExpression: 'attribute_exists(illustrator)',
    ProjectionExpression: 'yokai_id, #n, kana, illustrator, latitude, longitude, prefecture, region_detail, images',
    ExpressionAttributeNames: { '#n': 'name' },
  });
  cache = { at: Date.now(), works };
  return works;
}

export const handler: APIGatewayProxyHandler = async (event) => {
  const path = event.resource ?? event.path ?? '';

  if (path.startsWith('/preview')) {
    const token = event.queryStringParameters?.token;
    if (!token || !/^[A-Za-z0-9_-]{8,64}$/.test(token)) return res(404, { error: 'NOT_FOUND' });
    const t = (await ddb.send(new GetCommand({ TableName: PREVIEWS_TABLE, Key: { token } }))).Item;
    if (!t || t.revoked) return res(404, { error: 'NOT_FOUND' });
    const works = (await loadWorks()).filter((w) => w.illustrator === t.artist);
    return res(200, {
      artist: t.artist,
      works: works.map((w) => ({
        id: w.yokai_id, name: w.name, kana: w.kana ?? null,
        lat: w.latitude ?? null, lon: w.longitude ?? null,
        place: w.region_detail ?? w.prefecture ?? '',
        thumb_url: toThumbUrl(w.images, IMAGES_BASE_URL) || null,
        camera_url: toCameraUrl(w.images, IMAGES_BASE_URL) || null,
      })),
    });
  }

  // 一覧ページ：作者ごとに、作品の名前・都道府県・小さい絵
  const byArtist = new Map<string, { name: string; pref: string; thumb_url: string | null }[]>();
  for (const w of await loadWorks()) {
    if (!byArtist.has(w.illustrator)) byArtist.set(w.illustrator, []);
    byArtist.get(w.illustrator)!.push({ name: w.name, pref: w.prefecture ?? '', thumb_url: toThumbUrl(w.images, IMAGES_BASE_URL) || null });
  }
  const artists = [...byArtist.entries()]
    .map(([artist, works]) => ({ artist, works: works.sort((a, b) => a.pref.localeCompare(b.pref, 'ja')) }))
    .sort((a, b) => a.artist.localeCompare(b.artist, 'ja'));
  return { statusCode: 200, headers: { ...HEADERS, 'Cache-Control': 'public, max-age=300' }, body: JSON.stringify({ artists }) };
};
