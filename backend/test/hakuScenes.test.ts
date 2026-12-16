import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errandHaku, magakuHaku, walkKmCrossed } from '../src/lib/haku';
import { checkGrantBody, signGrant, verifyGrant } from '../src/handlers/internalHakuGrant';

test('magakuHaku: 削った分×10、10〜100 に収める', () => {
  assert.equal(magakuHaku(0), 10);
  assert.equal(magakuHaku(3), 30);
  assert.equal(magakuHaku(50), 100);
});

test('errandHaku: 外れは0、当たりは10/20/30', () => {
  assert.equal(errandHaku(() => 0.99), 0);
  const seq = [0.1, 0.0]; assert.equal(errandHaku(() => seq.shift()!), 10);
  const seq2 = [0.1, 0.99]; assert.equal(errandHaku(() => seq2.shift()!), 30);
});

test('walkKmCrossed: 新しく越えた km だけ', () => {
  assert.deepEqual(walkKmCrossed(800, 1200), [1]);
  assert.deepEqual(walkKmCrossed(1200, 1700), []);
  assert.deepEqual(walkKmCrossed(0, 999), []);
  assert.deepEqual(walkKmCrossed(1999, 2000), [2]);
});

test('verifyGrant: 正しい署名だけ通し、古い時刻は弾く', () => {
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const body = '{"a":1}';
  const sig = signGrant('s3cret', ts, body);
  assert.equal(verifyGrant('s3cret', ts, sig, body, now), true);
  assert.equal(verifyGrant('other', ts, sig, body, now), false);
  assert.equal(verifyGrant('s3cret', ts, sig, '{"a":2}', now), false);
  assert.equal(verifyGrant('s3cret', ts, sig, body, now + 301_000), false);
  assert.equal(verifyGrant('s3cret', undefined, sig, body, now), false);
});

test('checkGrantBody: 呼び出し元ごとの理由と上限', () => {
  const sub = '12345678-1234-1234-1234-123456789abc';
  const ok = checkGrantBody({ caller: 'oumagaseki', sub, reason: 'checkin', amount: 300, idempotencyKey: 'checkin#r-1' });
  assert.equal(ok.ok, true);
  assert.deepEqual(checkGrantBody({ caller: 'oumagaseki', sub, reason: 'checkin', amount: 301, idempotencyKey: 'k' }), { ok: false, error: 'BAD_AMOUNT' });
  assert.deepEqual(checkGrantBody({ caller: 'oumagaseki', sub, reason: 'capture', amount: 5, idempotencyKey: 'k' }), { ok: false, error: 'REASON_NOT_ALLOWED' });
  assert.deepEqual(checkGrantBody({ caller: 'evil', sub, reason: 'checkin', amount: 1, idempotencyKey: 'k' }), { ok: false, error: 'UNKNOWN_CALLER' });
  assert.deepEqual(checkGrantBody({ caller: 'oumagaseki', sub: 'x', reason: 'survey', amount: 50, idempotencyKey: 'k' }), { ok: false, error: 'BAD_SUB' });
});
