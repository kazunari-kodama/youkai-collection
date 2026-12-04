/**
 * POST /events/checkout { deviceId, event_id }  催しを解放する Stripe Checkout を発行する。
 * 会場で手早く買えるよう、ログインは求めない（解放は端末に結びつける）。
 * 決済が済むと Webhook（billingWebhook）が解放と復元コードの発行を行う。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { getStripe } from '../lib/stripe';
import { isValidDeviceId } from '../lib/deviceId';
import { EVENT_BY_ID } from '../config/events';
import { isPurchasable } from '../lib/events/logic';
import { deviceIsTester, getPass } from '../lib/events/store';
import { guarded } from '../lib/ownerGuard';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const APP_URL = process.env.APP_URL!;

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; event_id?: string };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }

  const { deviceId, event_id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const def = event_id ? EVENT_BY_ID[event_id] : undefined;
  if (!def || !def.paid || !def.priceYen) return res(404, { error: 'Unknown event' });
  if (await getPass(deviceId, def.id)) return res(200, { alreadyOwned: true });
  if (!isPurchasable(def, await deviceIsTester(def, deviceId))) return res(403, { error: 'CLOSED' });

  try {
    const stripe = await getStripe();
    const back = `${APP_URL}?event=${encodeURIComponent(def.id)}`;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      // 金額は催しの定義から渡す（催しごとに Stripe へ商品登録しなくてよい）。売上明細には商品名で出る
      line_items: [{
        quantity: 1,
        price_data: {
          currency: 'jpy',
          unit_amount: def.priceYen,
          product_data: { name: `妖怪コレクション 催し「${def.title}」の解放` },
        },
      }],
      metadata: { kind: 'event', event_id: def.id, device_id: deviceId },
      payment_intent_data: { description: `妖怪コレクション 催し「${def.title}」の解放` },
      success_url: `${back}&checkout=success`,
      cancel_url: `${back}&checkout=cancel`,
    });
    return res(200, { url: session.url });
  } catch (err) {
    console.error('event checkout failed:', (err as Error).message);
    return res(500, { error: 'Checkout failed' });
  }
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
