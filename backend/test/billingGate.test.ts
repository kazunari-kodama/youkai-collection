/**
 * プレミアムの販売停止（KDM-198）: PREMIUM_SALES_OPEN が 'true' でないと、ログインしていても購入を受け付けない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEvent, Context } from 'aws-lambda';

test('販売停止中は、ログインした人の購入も 403 SALES_CLOSED', async () => {
  delete process.env.PREMIUM_SALES_OPEN;
  const { handler } = await import('../src/handlers/billingCheckout');
  const ev = { requestContext: { authorizer: { claims: { 'cognito:username': 'u1', sub: 's1' } } } } as unknown as APIGatewayProxyEvent;
  const res = await handler(ev, {} as Context, () => {});
  assert.ok(res);
  assert.equal(res.statusCode, 403);
  assert.equal(JSON.parse(res.body).error, 'SALES_CLOSED');
});
