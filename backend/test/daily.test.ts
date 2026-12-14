/**
 * 今日のおつとめ（lib/quests/daily.ts）の選び方・進み方・受け取りの判定。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_TASKS, DAILY_BONUS, pickDailyTasks, dailyIncrement, toDailyView, checkClaim, progressAttr,
} from '../src/lib/quests/daily';

const T = (id: string) => DAILY_TASKS.find((t) => t.id === id)!;

test('同じ端末・同じ日なら同じ3つ、枠1と枠3は重ならない', () => {
  for (let i = 0; i < 300; i++) {
    const dev = `dev-${i}`;
    const a = pickDailyTasks(dev, '2026-12-15').map((t) => t.id);
    const b = pickDailyTasks(dev, '2026-12-15').map((t) => t.id);
    assert.deepEqual(a, b);
    assert.equal(new Set(a).size, 3);
    assert.ok(['cap_any3', 'cap_hisui2'].includes(a[0]));
    assert.ok(['walk_1k', 'walk_2k', 'errand1'].includes(a[1]));
  }
});

test('日によって変わる（200日で何通りも出る）', () => {
  const seen = new Set<string>();
  for (let d = 1; d <= 200; d++) {
    const date = `2027-01-${String((d % 28) + 1).padStart(2, '0')}x${d}`;
    seen.add(pickDailyTasks('dev-x', date).map((t) => t.id).join(','));
  }
  assert.ok(seen.size >= 6);
});

test('出来事ごとの進み方', () => {
  assert.equal(dailyIncrement(T('cap_any3'), { type: 'capture', computed: false, youryoku: 1 }), 1);
  assert.equal(dailyIncrement(T('cap_hisui2'), { type: 'capture', computed: false, youryoku: 1 }), 0);
  assert.equal(dailyIncrement(T('cap_hisui2'), { type: 'capture', computed: true, youryoku: 1 }), 1);
  assert.equal(dailyIncrement(T('cap_strong1'), { type: 'capture', computed: true, youryoku: 1 }), 0);
  assert.equal(dailyIncrement(T('cap_strong1'), { type: 'capture', computed: false, youryoku: 3 }), 1);
  assert.equal(dailyIncrement(T('walk_1k'), { type: 'walk', meters: 120.4 }), 120);
  assert.equal(dailyIncrement(T('walk_1k'), { type: 'errand' }), 0);
  assert.equal(dailyIncrement(T('errand1'), { type: 'errand' }), 1);
});

test('受け取り：未達成・達成・受け取り済み・皆勤の褒美', () => {
  const dev = 'dev-claim';
  const date = '2026-12-15';
  const tasks = pickDailyTasks(dev, date);
  const rec: Record<string, unknown> = {};

  let v = toDailyView(dev, date, 'exorcist', rec);
  assert.deepEqual(checkClaim(v, tasks[0].id), { ok: false, why: 'not_complete' });
  assert.deepEqual(checkClaim(v, DAILY_BONUS.id), { ok: false, why: 'not_complete' });
  assert.deepEqual(checkClaim(v, 'nope'), { ok: false, why: 'unknown' });
  // 今日のおつとめに無いものは受け取れない
  const other = DAILY_TASKS.find((t) => !tasks.includes(t))!;
  rec[progressAttr(other.id)] = 99999;
  assert.deepEqual(checkClaim(toDailyView(dev, date, 'exorcist', rec), other.id), { ok: false, why: 'unknown' });

  for (const t of tasks) rec[progressAttr(t.id)] = t.count + 5;
  v = toDailyView(dev, date, 'supernatural', rec);
  assert.ok(v.tasks.every((t) => t.state === 'ready' && t.current === t.count));
  const r = checkClaim(v, tasks[0].id);
  assert.ok(r.ok && r.exp === tasks[0].rewards.exp && r.haku === tasks[0].rewards.haku);

  rec.claimed = new Set([tasks[0].id, tasks[1].id]);
  v = toDailyView(dev, date, 'exorcist', rec);
  assert.deepEqual(checkClaim(v, tasks[0].id), { ok: false, why: 'already' });
  assert.equal(v.bonus.state, 'locked');

  rec.claimed = new Set(tasks.map((t) => t.id));
  v = toDailyView(dev, date, 'exorcist', rec);
  assert.equal(v.bonus.state, 'ready');
  assert.deepEqual(checkClaim(v, DAILY_BONUS.id), { ok: true, exp: DAILY_BONUS.exp, haku: DAILY_BONUS.haku });

  rec.claimed = [...tasks.map((t) => t.id), DAILY_BONUS.id];  // 配列で来ても同じ
  v = toDailyView(dev, date, 'exorcist', rec);
  assert.equal(v.bonus.state, 'claimed');
  assert.deepEqual(checkClaim(v, DAILY_BONUS.id), { ok: false, why: 'already' });
});

test('陣営で言い回しが変わる', () => {
  const t = T('cap_any3');
  assert.match(t.label.exorcist, /封印/);
  assert.match(t.label.supernatural, /契約/);
});
