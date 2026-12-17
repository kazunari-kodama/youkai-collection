import type { APIGatewayProxyHandler } from 'aws-lambda';
import { getStripe } from '../lib/stripe';

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
};

/** プレミアム（買い切り）の値段（円・税込）。tokushoho.html の表記と揃える */
const PREMIUM_PRICE_YEN = 1500;
const SUCCESS_URL = process.env.CHECKOUT_SUCCESS_URL!;
const CANCEL_URL = process.env.CHECKOUT_CANCEL_URL!;

/**
 * POST /billing/checkout  (Cognito 認証必須)
 * ログインユーザーの Cognito Username を client_reference_id/metadata に載せ、
 * ¥1500 買い切りの Stripe Checkout Session を発行して URL を返す。
 */
/**
 * プレミアムを売っているか（KDM-198）。オープンベータ中は止め、正式リリース（PREMIUM_SALES_FROM）から自動で売り出す。
 * PREMIUM_SALES_OPEN='true' なら日時に関わらず売る（前倒し・やり直し用）。
 */
export function premiumSalesOpen(nowMs = Date.now()): boolean {
  if (process.env.PREMIUM_SALES_OPEN === 'true') return true;
  const from = Date.parse(process.env.PREMIUM_SALES_FROM ?? '');
  return Number.isFinite(from) && nowMs >= from;
}

export const handler: APIGatewayProxyHandler = async (event) => {
  // オープンベータ中はプレミアムを売らない（template.yaml の PREMIUM_SALES_OPEN / PREMIUM_SALES_FROM）
  if (!premiumSalesOpen()) {
    const opensAt = Date.parse(process.env.PREMIUM_SALES_FROM ?? '');
    return { statusCode: 403, headers: HEADERS, body: JSON.stringify({
      error: 'SALES_CLOSED', ...(Number.isFinite(opensAt) ? { opens_at: new Date(opensAt).toISOString() } : {}),
    }) };
  }

  const claims = event.requestContext.authorizer?.claims;
  if (!claims) {
    return { statusCode: 401, headers: HEADERS, body: JSON.stringify({ error: 'Unauthorized' }) };
  }

  // UsernameAttributes=email のため cognito:username は sub とは別の UUID。
  // AdminAddUserToGroup はこの Username を必要とするので webhook まで受け渡す。
  const username = claims['cognito:username'] as string | undefined;
  const email = claims['email'] as string | undefined;
  const sub = claims['sub'] as string | undefined;

  if (!username) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'No username claim' }) };
  }

  // すでにプレミアムなら決済不要
  if (String(claims['cognito:groups'] ?? '').includes('premium')) {
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ alreadyPremium: true }) };
  }

  try {
    const stripe = await getStripe();

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'jpy',
          unit_amount: PREMIUM_PRICE_YEN,
          product_data: { name: '妖怪コレクション プレミアム（学術モード・アカウント連携）' },
        },
      }],
      client_reference_id: username,
      metadata: { cognito_username: username, sub: sub ?? '', email: email ?? '' },
      ...(email ? { customer_email: email } : {}),
      success_url: SUCCESS_URL,
      cancel_url: CANCEL_URL,
    });

    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ url: session.url }) };
  } catch (err) {
    // 秘密鍵やセッション内容はログに出さない
    console.error('checkout session creation failed:', (err as Error).message);
    return { statusCode: 500, headers: HEADERS, body: JSON.stringify({ error: 'Checkout failed' }) };
  }
};
