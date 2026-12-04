/**
 * POST /events/checkout { deviceId, event_id }  催しを解放する Stripe Checkout を発行する。
 * 会場で手早く買えるよう、ログインは求めない（解放は端末に結びつける）。
 * 決済が済むと Webhook（billingWebhook）が解放と復元コードの発行を行う。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { getStripe } from '../lib/stripe';
import { getParam } from '../lib/ssm';
import { isValidDeviceId } from '../lib/deviceId';
import { EVENT_BY_ID } from '../config/events';
import { isPurchasable } from '../lib/events/logic';
import { deviceIsTester, getPass } from '../lib/events/store';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const PRICE_PARAM_PREFIX = process.env.EVENT_PRICE_PARAM_PREFIX!;
const APP_URL = process.env.APP_URL!;

export const handler: APIGatewayProxyHandler = async (event) => {
  let body: { deviceId?: string; event_id?: string };
  try { body = JSON.parse(event.body ?? ''); } catch { return res(400, { error: 'Invalid JSON' }); }

  const { deviceId, event_id } = body;
  if (!isValidDeviceId(deviceId)) return res(400, { error: 'deviceId required' });
  const def = event_id ? EVENT_BY_ID[event_id] : undefined;
  if (!def || !def.paid) return res(404, { error: 'Unknown event' });
  if (await getPass(deviceId, def.id)) return res(200, { alreadyOwned: true });
  if (!isPurchasable(def, await deviceIsTester(def, deviceId))) return res(403, { error: 'CLOSED' });

  try {
    const stripe = await getStripe();
    const priceId = await getParam(`${PRICE_PARAM_PREFIX}${def.id}`, false);
    const back = `${APP_URL}?event=${encodeURIComponent(def.id)}`;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ price: priceId, quantity: 1 }],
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
