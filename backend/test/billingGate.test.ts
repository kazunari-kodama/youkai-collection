/**
 * プレミアムの販売停止（KDM-198）: オープンベータ中は売らず、PREMIUM_SALES_FROM（正式リリース）から売る。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';

const FROM = '2027-01-15T00:00:00+09:00';

test('販売開始前は、ログインした人の購入も 403 SALES_CLOSED（開始日時を返す）', async () => {
  delete process.env.PREMIUM_SALES_OPEN;
  process.env.PREMIUM_SALES_FROM = '2999-01-01T00:00:00+09:00';
  const { handler } = await import('../src/handlers/billingCheckout');
  const ev = { requestContext: { authorizer: { claims: { 'cognito:username': 'u1', sub: 's1' } } } } as unknown as APIGatewayProxyEvent;
  const res = await handler(ev, {} as Context, () => {});
  assert.ok(res);
  assert.equal(res.statusCode, 403);
  const body = JSON.parse(res.body);
  assert.equal(body.error, 'SALES_CLOSED');
  assert.equal(body.opens_at, new Date('2999-01-01T00:00:00+09:00').toISOString());
});

test('premiumSalesOpen: 1月15日 0時（JST）から売る。OPEN=true なら前倒し', async () => {
  const { premiumSalesOpen } = await import('../src/handlers/billingCheckout');
  delete process.env.PREMIUM_SALES_OPEN;
  process.env.PREMIUM_SALES_FROM = FROM;
  assert.equal(premiumSalesOpen(Date.parse('2027-01-14T23:59:59+09:00')), false);
  assert.equal(premiumSalesOpen(Date.parse('2027-01-15T00:00:00+09:00')), true);
  delete process.env.PREMIUM_SALES_FROM;
  assert.equal(premiumSalesOpen(Date.parse('2030-01-01T00:00:00Z')), false); // 日時が無ければ売らない
  process.env.PREMIUM_SALES_OPEN = 'true';
  assert.equal(premiumSalesOpen(Date.parse('2026-12-17T00:00:00Z')), true);
  delete process.env.PREMIUM_SALES_OPEN;
});
