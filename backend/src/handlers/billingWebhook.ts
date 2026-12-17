import type { APIGatewayProxyHandler } from 'aws-lambda';
import {
  CognitoIdentityProviderClient,
  AdminAddUserToGroupCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { getStripe } from '../lib/stripe';
import { getParam } from '../lib/ssm';
import { isValidDeviceId } from '../lib/deviceId';
import { EVENT_BY_ID } from '../config/events';
import { grantPurchase } from '../lib/events/store';
import { guarded } from '../lib/ownerGuard';

const cognito = new CognitoIdentityProviderClient({});

const WEBHOOK_SECRET_PARAM = process.env.STRIPE_WEBHOOK_SECRET_PARAM!;
const USER_POOL_ID = process.env.USER_POOL_ID!;
const PREMIUM_GROUP = 'premium';

/**
 * POST /billing/webhook  (公開 — Stripe 署名で検証)
 * checkout.session.completed と checkout.session.async_payment_succeeded を受け取り、
 * 入金済み（payment_status = 'paid'）のときだけ
 *  - 催しの解放（metadata.kind = 'event'）… 端末に解放を付け、復元コードを発行する
 *  - それ以外（買い切り）… 該当ユーザーを Cognito premium グループへ追加する
 */
const _handler: APIGatewayProxyHandler = async (event) => {
  const sig =
    event.headers['Stripe-Signature'] ?? event.headers['stripe-signature'];
  if (!sig || !event.body) {
    return { statusCode: 400, body: 'missing signature or body' };
  }

  // 署名検証には生ボディが必須。API Gateway が base64 化していれば復号する。
  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;

  const stripe = await getStripe();
  const webhookSecret = await getParam(WEBHOOK_SECRET_PARAM, true);

  let stripeEvent;
  try {
    stripeEvent = await stripe.webhooks.constructEventAsync(rawBody, sig, webhookSecret);
  } catch (err) {
    console.error('stripe signature verification failed:', (err as Error).message);
    return { statusCode: 400, body: 'invalid signature' };
  }

  // コンビニ払いなどの非同期決済は、completed の時点では未入金（payment_status = 'unpaid'）で、
  // 入金されると async_payment_succeeded が届く。どちらも同じ処理に通し、入金済みのときだけ付与する。
  if (stripeEvent.type === 'checkout.session.completed' || stripeEvent.type === 'checkout.session.async_payment_succeeded') {
    const session = stripeEvent.data.object;

    if (session.metadata?.kind === 'event') {
      const deviceId = session.metadata.device_id;
      const def = EVENT_BY_ID[session.metadata.event_id ?? ''];
      if (!isValidDeviceId(deviceId) || !def) {
        console.error('event checkout without device/event', session.id);
        return { statusCode: 200, body: 'ignored (bad event metadata)' };
      }
      if (session.payment_status !== 'paid') {
        console.warn(`event checkout not paid yet (${session.payment_status})`, session.id);
        return { statusCode: 200, body: 'ignored (unpaid)' };
      }
      // 一時的な AWS エラーは throw して 5xx を返し、Stripe に再送させる（解放は冪等）
      await grantPurchase(deviceId, def.id, session.id);
      console.log(`granted event ${def.id} (session ${session.id})`);
      return { statusCode: 200, body: 'ok' };
    }

    // 同じ Stripe アカウントには妖怪屋のイベント予約など別のサービスの決済もあり、その完了通知もここに届く。
    // このアプリが作ったプレミアムの決済（metadata.cognito_username 付き）だけを扱い、ほかは 200 で無視する。
    // （client_reference_id は他サービスも使うことがあるので判定に使わない）
    const username = session.metadata?.cognito_username;

    if (!username) {
      console.log('checkout session from another service, ignored', session.id);
      return { statusCode: 200, body: 'ignored (not this app)' };
    }
    if (session.payment_status !== 'paid') {
      console.warn(`premium checkout not paid yet (${session.payment_status})`, session.id);
      return { statusCode: 200, body: 'ignored (unpaid)' };
    }

    // AdminAddUserToGroup は所属済みでも no-op なので再送に対して冪等。
    // 一時的な AWS エラーはあえて throw し 5xx を返して Stripe に再送させる。
    await cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId: USER_POOL_ID,
        Username: username,
        GroupName: PREMIUM_GROUP,
      }),
    );
    console.log(`granted premium to ${username} (session ${session.id})`);
  }

  return { statusCode: 200, body: 'ok' };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
