import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTryAt, tryWaitMs } from '../src/lib/tryCooldown';
import { shopItem } from '../src/config/shopItems';

const T0 = Date.parse('2027-01-15T00:00:00.000Z');

test('nextTryAt: 妖力ごとの間隔。迷霊は間隔なし', () => {
  assert.equal(nextTryAt(1, T0), undefined);
  assert.equal(nextTryAt(2, T0), '2027-01-15T00:05:00.000Z');
  assert.equal(nextTryAt(3, T0), '2027-01-15T00:08:00.000Z');
  assert.equal(nextTryAt(4, T0), '2027-01-15T00:10:00.000Z');
  assert.equal(nextTryAt(5, T0), '2027-01-15T00:15:00.000Z');
});

test('tryWaitMs: 途中の妖怪だけ、next_try_at まで待つ', () => {
  const row = { actionType: 'in_progress', next_try_at: '2027-01-15T00:05:00.000Z' };
  assert.equal(tryWaitMs(row, T0), 5 * 60_000);
  assert.equal(tryWaitMs(row, T0 + 5 * 60_000), 0);
  assert.equal(tryWaitMs(undefined, T0), 0);
  assert.equal(tryWaitMs({ actionType: 'in_progress' }, T0), 0); // 術で進んだ行・急ぎ札を使った行
  assert.equal(tryWaitMs({ ...row, actionType: 'seal' }, T0), 0);
  assert.equal(tryWaitMs({ ...row, next_try_at: 'x' }, T0), 0);
});

test('急ぎ札: 妖怪屋で魄で買える消費品（アカウントに持つ）', () => {
  const it = shopItem('isogi_fuda');
  assert.ok(it);
  assert.equal(it.category, 'consumable');
  assert.equal(it.holder, undefined);
  assert.ok(it.price > 0 && (it.max_hold ?? 0) > 0);
});
