/**
 * 魂の気（五行）: 相性の判定と経験値の上乗せ、割り当て表の中身。docs/gogyo.md
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyGogyoExp, gogyoBonus, GOGYO_LIST, isGogyo } from '../src/config/gogyo';
import { MAGAKU_GOGYO, YOKAI_GOGYO } from '../src/config/gogyoYokai';
import { MAGAKU_TYPES } from '../src/config/magaku';

test('相剋：自分の気が妖の気に勝つと +20%', () => {
  // 木は土に勝つ、土は水に、水は火に、火は金に、金は木に
  assert.deepEqual(gogyoBonus('wood', 'earth'), { relation: 'koku', pct: 20 });
  assert.deepEqual(gogyoBonus('earth', 'water'), { relation: 'koku', pct: 20 });
  assert.deepEqual(gogyoBonus('water', 'fire'), { relation: 'koku', pct: 20 });
  assert.deepEqual(gogyoBonus('fire', 'metal'), { relation: 'koku', pct: 20 });
  assert.deepEqual(gogyoBonus('metal', 'wood'), { relation: 'koku', pct: 20 });
});

test('相生：妖の気が自分の気を生むと +10%', () => {
  // 木は火を生む → 火の人が木の妖を封じると相生
  assert.deepEqual(gogyoBonus('fire', 'wood'), { relation: 'sho', pct: 10 });
  assert.deepEqual(gogyoBonus('wood', 'water'), { relation: 'sho', pct: 10 });
});

test('相性がない・負ける・同じ気なら上乗せなし（損はしない）', () => {
  assert.equal(gogyoBonus('wood', 'wood'), null);
  assert.equal(gogyoBonus('earth', 'wood'), null);   // 木に勝たれる
  assert.equal(gogyoBonus('wood', 'fire'), null);    // 自分が生む側
  assert.equal(gogyoBonus(undefined, 'wood'), null); // 気がまだない
  assert.equal(gogyoBonus('wood', undefined), null); // 妖に気がない
});

test('陰陽師は上乗せが +10% 大きい', () => {
  assert.deepEqual(gogyoBonus('wood', 'earth', 'onmyoji'), { relation: 'koku', pct: 30 });
  assert.deepEqual(gogyoBonus('fire', 'wood', 'onmyoji'), { relation: 'sho', pct: 20 });
  assert.deepEqual(gogyoBonus('fire', 'wood', 'miko'), { relation: 'sho', pct: 10 });
});

test('経験値の上乗せは切り上げ', () => {
  assert.equal(applyGogyoExp(10, { relation: 'koku', pct: 20 }), 12);
  assert.equal(applyGogyoExp(3, { relation: 'sho', pct: 10 }), 4);
  assert.equal(applyGogyoExp(10, null), 10);
  assert.equal(applyGogyoExp(0, { relation: 'koku', pct: 20 }), 0);
});

test('割り当て表：どの妖にも5つのどれかが付き、5つとも使われている', () => {
  const values = Object.values(YOKAI_GOGYO);
  assert.ok(values.length >= 200);
  for (const v of values) assert.ok(isGogyo(v), v);
  for (const g of GOGYO_LIST) assert.ok(values.includes(g), g);
});

test('禍工10体すべてに気がある', () => {
  for (const t of MAGAKU_TYPES) assert.ok(isGogyo(MAGAKU_GOGYO[t.id]), t.id);
});
