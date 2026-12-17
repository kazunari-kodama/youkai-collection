/**
 * POST /contact   紹介サイトの「導入のご相談」と、ゲーム内の「不具合・感想を送る」を受け付ける。
 *
 * - 受け付けた内容は必ず youkai-contacts に保存する（メールが届かなくても失われない）
 * - 通知メールは Amazon SES で送る。宛先・送信元は SSM（/youkai-collection/contact/notify-to, /from）。
 *   未設定・SES が使えない（サンドボックスで未認証など）ときは保存だけして成功を返し、NotifyFailed メトリクスで知らせる
 * - 迷惑投稿対策: 見えない入力欄（website）に値があれば捨てる。同じ IP からは1時間に10件まで
 *
 * 本文 { type: 'inquiry' | 'feedback', name?, org?, email?, phone?, topic?, message, page?, device_ref?, app? }
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import crypto from 'node:crypto';
import { PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { ddb } from '../lib/dynamodb';
import { getParam } from '../lib/ssm';
import { isValidDeviceId } from '../lib/deviceId';
import { grantHaku, HAKU_REWARDS } from '../lib/haku';

const TABLE = process.env.CONTACTS_TABLE!;
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });
const ses = new SESv2Client({});

const LIMITS: Record<string, number> = { name: 100, org: 150, email: 200, phone: 40, topic: 60, message: 4000, page: 300, device_ref: 80, app: 400 };
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * 通知メールが届かなかったことを CloudWatch のメトリクスとして残す（埋め込みメトリクス形式）。
 * youkai-collection/Contact の NotifyFailed が 1 以上になると ContactNotifyFailedAlarm が鳴る。
 * 受け付け自体は youkai-contacts に保存済みなので、GET /admin/contacts で読み出せる。
 */
export function logNotifyFailed(id: string, reason: string): void {
  console.log(JSON.stringify({
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [{ Namespace: 'youkai-collection/Contact', Dimensions: [[]], Metrics: [{ Name: 'NotifyFailed', Unit: 'Count' }] }],
    },
    NotifyFailed: 1,
    contact_id: id,
    reason,
  }));
}

export const handler: APIGatewayProxyHandler = async (event) => {
  let body: Record<string, unknown>;
  try { body = JSON.parse(event.body ?? '{}'); } catch { return res(400, { error: 'Invalid JSON' }); }

  // 見えない入力欄に値がある＝機械の投稿。成功したふりをして捨てる
  if (clean(body.website, 200)) return res(200, { ok: true });

  const type = body.type === 'inquiry' ? 'inquiry' : body.type === 'feedback' ? 'feedback' : null;
  if (!type) return res(400, { error: 'type' });
  const f: Record<string, string> = {};
  for (const [k, max] of Object.entries(LIMITS)) f[k] = clean(body[k], max);
  if (!f.message) return res(400, { error: 'message' });
  if (type === 'inquiry' && (!f.name || !EMAIL_RE.test(f.email))) return res(400, { error: 'name_email' });
  if (f.email && !EMAIL_RE.test(f.email)) return res(400, { error: 'email' });

  // 同じ IP からの連投を抑える（IP はハッシュにして保存し、生の値は残さない）
  const ip = event.requestContext?.identity?.sourceIp ?? 'unknown';
  const ipHash = crypto.createHash('sha256').update(`contact:${ip}`).digest('hex').slice(0, 24);
  const hour = new Date().toISOString().slice(0, 13);
  try {
    const r = await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { id: `rate#${ipHash}#${hour}` },
      UpdateExpression: 'ADD n :one SET expires_at = :ttl',
      ExpressionAttributeValues: { ':one': 1, ':ttl': Math.floor(Date.now() / 1000) + 7200 },
      ReturnValues: 'UPDATED_NEW',
    }));
    if (((r.Attributes?.n as number) ?? 0) > 10) return res(429, { error: 'too_many' });
  } catch (e) {
    console.error('rate limit check failed', e);
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: { id, type, created_at: createdAt, ip_hash: ipHash, status: 'new', ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) },
  }));

  // 通知メール（失敗しても受け付けは成功）
  try {
    const [to, from] = await Promise.all([
      getParam('/youkai-collection/contact/notify-to').catch(() => ''),
      getParam('/youkai-collection/contact/from').catch(() => ''),
    ]);
    if (!to || !from) {
      logNotifyFailed(id, 'notify-to / from が SSM に未設定');
    } else {
      const label = type === 'inquiry' ? '導入のご相談' : '不具合・感想';
      const opt = (cond: string, text: string) => (cond ? [text] : []);
      const lines = [
        `種類: ${label}${f.topic ? `（${f.topic}）` : ''}`,
        ...opt(f.org, `団体: ${f.org}`), ...opt(f.name, `お名前: ${f.name}`),
        ...opt(f.email, `メール: ${f.email}`), ...opt(f.phone, `電話: ${f.phone}`),
        '', f.message, '',
        ...opt(f.page, `ページ: ${f.page}`), ...opt(f.device_ref, `端末: ${f.device_ref}`), ...opt(f.app, `環境: ${f.app}`),
        `受付ID: ${id}（${createdAt}）`,
      ];
      await ses.send(new SendEmailCommand({
        FromEmailAddress: from,
        Destination: { ToAddresses: [to] },
        ...(f.email ? { ReplyToAddresses: [f.email] } : {}),
        Content: { Simple: {
          Subject: { Data: `【妖怪コレクション】${label}${f.org ? `：${f.org}` : f.name ? `：${f.name}` : ''}`, Charset: 'UTF-8' },
          Body: { Text: { Data: lines.join('\n').replace(/\n{3,}/g, '\n\n'), Charset: 'UTF-8' } },
        } },
      }));
    }
  } catch (e) {
    console.error('contact notify failed (saved anyway)', id, (e as Error).message);
    logNotifyFailed(id, (e as Error).message);
  }

  // βの間、不具合・感想を送ってくれた御礼（1日1回。docs/haku.md §4-4）
  let hakuGained: number | undefined;
  if (type === 'feedback' && isValidDeviceId(f.device_ref)) {
    const g = await grantHaku({
      deviceId: f.device_ref, amount: HAKU_REWARDS.feedback.amount, dailyCap: HAKU_REWARDS.feedback.dailyCap,
      reason: 'feedback', key: `feedback#${id}`, detail: { contact_id: id },
    });
    if (g.granted) hakuGained = g.amount;
  }

  return res(200, { ok: true, id, ...(hakuGained ? { haku_gained: hakuGained } : {}) });
};
