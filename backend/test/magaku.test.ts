/**
 * 禍工（まがく）: 出現・穢れの範囲・退治の一撃（回数・術力・距離）・とどめと報酬・復活・穢れの効果。
 * DynamoDB はメモリ上のフェイクに差し替える。
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

Object.assign(process.env, {
  PLAYER_PROFILE_TABLE: 'profile', MAGAKU_TABLE: 'magaku', MAGAKU_HITS_TABLE: 'hits', ACCOUNT_LINKS_TABLE: 'links',
});

const DEV  = '00000000-0000-4000-8000-0000000000a1';
const DEV2 = '00000000-0000-4000-8000-0000000000a2';

// ---- フェイク ----------------------------------------------------------------

const tables = new Map<string, Map<string, Record<string, any>>>();
const tbl = (n: string) => { if (!tables.has(n)) tables.set(n, new Map()); return tables.get(n)!; };
const KEYS: Record<string, string[]> = { magaku: ['pref'], hits: ['boss', 'deviceId'], links: ['pk'] };
const keyOf = (n: string, k: Record<string, any>) => (KEYS[n] ?? ['deviceId']).map((a) => String(k[a])).join('|');
const condFail = () => Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });

function checkCond(c: string | undefined, cur: Record<string, any> | undefined, v: Record<string, any>) {
  if (!c) return;
  const it = cur ?? {};
  const ok = (() => {
    switch (c) {
      case 'attribute_not_exists(pref)': return !cur;
      case 'gen = :g': return it.gen === v[':g'];
      case 'gen = :g AND hp > :zero AND attribute_not_exists(defeated_at)': return it.gen === v[':g'] && it.hp > 0 && !it.defeated_at;
      case 'gen = :g AND attribute_not_exists(defeated_at)': return it.gen === v[':g'] && !it.defeated_at;
      case 'magaku_day = :d AND magaku_day_hits < :max': return it.magaku_day === v[':d'] && (it.magaku_day_hits ?? 0) < v[':max'];
      case 'attribute_not_exists(magaku_day) OR magaku_day <> :d': return it.magaku_day === undefined || it.magaku_day !== v[':d'];
      case 'attribute_exists(magaku_debuff)': return it.magaku_debuff !== undefined;
      default: throw new Error(`unexpected condition ${c}`);
    }
  })();
  if (!ok) throw condFail();
}

function applyUpdate(ex: string, cur: Record<string, any>, v: Record<string, any>, n: Record<string, string>) {
  const sections = ex.split(/\b(?=SET |ADD |REMOVE )/);
  for (const sec of sections) {
    const [kw, ...rest] = sec.trim().split(' ');
    const body = rest.join(' ');
    for (const part of body.split(',').map((x) => x.trim()).filter(Boolean)) {
      if (kw === 'SET') {
        const [l, r] = part.split('=').map((x) => x.trim());
        cur[n[l] ?? l] = v[r];
      } else if (kw === 'ADD') {
        const [l, r] = part.split(/\s+/);
        const val = v[r];
        if (val instanceof Set) cur[l] = new Set([...(cur[l] ?? []), ...val]);
        else cur[l] = (cur[l] ?? 0) + val;
      } else if (kw === 'REMOVE') {
        delete cur[part];
      }
    }
  }
}

async function fakeSend(cmd: { constructor: { name: string }; input: Record<string, any> }) {
  const i = cmd.input;
  const t = tbl(i.TableName);
  const v = i.ExpressionAttributeValues ?? {};
  switch (cmd.constructor.name) {
    case 'GetCommand': return { Item: structuredClone(t.get(keyOf(i.TableName, i.Key))) };
    case 'ScanCommand': return { Items: [...t.values()].map((x) => structuredClone(x)) };
    case 'QueryCommand': return { Items: [...t.values()].filter((it) => it.boss === v[':b']).map((x) => structuredClone(x)) };
    case 'PutCommand': {
      const k = keyOf(i.TableName, i.Item);
      checkCond(i.ConditionExpression, t.get(k), v);
      t.set(k, structuredClone(i.Item));
      return {};
    }
    case 'UpdateCommand': {
      const k = keyOf(i.TableName, i.Key);
      const old = t.get(k);
      checkCond(i.ConditionExpression, old, v);
      const cur: Record<string, any> = structuredClone(old ?? { ...i.Key });
      applyUpdate(i.UpdateExpression, cur, v, i.ExpressionAttributeNames ?? {});
      t.set(k, cur);
      return { Attributes: structuredClone(cur) };
    }
    default: throw new Error(`unexpected ${cmd.constructor.name}`);
  }
}

type Handler = (e: APIGatewayProxyEvent, c: Context, cb: () => void) => Promise<APIGatewayProxyResult>;
const H: Record<string, Handler> = {};
let lib: typeof import('../src/lib/magaku');
let cfg: typeof import('../src/config/magaku');
let jutsu: typeof import('../src/lib/jutsuriyoku');

before(async () => {
  const db = await import('../src/lib/dynamodb');
  (db.ddb as unknown as { send: unknown }).send = fakeSend;
  for (const name of ['magakuList', 'magakuAttack']) {
    H[name] = (await import(`../src/handlers/${name}`)).handler as unknown as Handler;
  }
  lib = await import('../src/lib/magaku');
  cfg = await import('../src/config/magaku');
  jutsu = await import('../src/lib/jutsuriyoku');
});

beforeEach(async () => {
  tables.clear();
  await lib.loadMagaku({ fresh: true });
});

const call = async (h: string, e: Partial<APIGatewayProxyEvent>) => {
  const r = await H[h](e as APIGatewayProxyEvent, {} as Context, () => {});
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const tokyo = () => tbl('magaku').get('13')!;
const attack = (dev: string, lat: number, lng: number, pref = '13') =>
  call('magakuAttack', { body: JSON.stringify({ deviceId: dev, pref, lat, lng, faction: 'exorcist' }) });
/** 禍工から北へ d m の地点 */
const north = (d: number) => ({ lat: tokyo().lat + d / 111_320, lng: tokyo().lon });

// ---- 出現 ---------------------------------------------------------------------

test('出現: 47都道府県すべてに1体ずつ、穢れ値100で、県の栄えた場所の近くに現れる', async () => {
  const states = await lib.loadMagaku({ fresh: true });
  assert.equal(states.length, 47);
  assert.equal(cfg.MAGAKU_PREFS.length, 47);
  for (const s of states) {
    assert.equal(s.hp, 100);
    assert.equal(s.gen, 1);
    assert.ok(cfg.MAGAKU_TYPE_BY_ID[s.type_id]);
    const pref = cfg.MAGAKU_PREF_BY_CODE[s.pref];
    const nearest = Math.min(...pref.points.map((p) => Math.hypot((p.lat - s.lat) * 111_320, (p.lon - s.lon) * 111_320 * Math.cos(p.lat * Math.PI / 180))));
    assert.ok(nearest <= cfg.MAGAKU.JITTER_M + 1, `${pref.name} が中心から ${nearest}m`);
  }
  // 読み直しても増えない・変わらない
  const again = await lib.loadMagaku({ fresh: true });
  assert.deepEqual(again.map((s) => [s.pref, s.gen, s.lat]), states.map((s) => [s.pref, s.gen, s.lat]));
});

test('一覧: 範囲の中なら zone を返し、穢れの効果がプロフィールに書かれる', async () => {
  const p = north(100);
  const r = await call('magakuList', { queryStringParameters: { deviceId: DEV, lat: String(p.lat), lng: String(p.lng) } });
  assert.equal(r.status, 200);
  assert.equal(r.body.magaku.length, 47);
  assert.equal(r.body.zone.pref, '13');
  const prof = tbl('profile').get(DEV)!;
  assert.equal(prof.magaku_debuff, cfg.MAGAKU_TYPE_BY_ID[tokyo().type_id].debuff);
  // 範囲を出ると消える（沖縄の海の上）
  await call('magakuList', { queryStringParameters: { deviceId: DEV, lat: '24.0', lng: '125.0' } });
  assert.equal(tbl('profile').get(DEV)!.magaku_debuff, undefined);
});

// ---- 退治 ---------------------------------------------------------------------

test('退治: 範囲の外からは届かない。範囲内は1、1km以内は3だけ削れ、術力20を使う', async () => {
  const far = north(40_000);
  assert.equal((await attack(DEV, far.lat, far.lng)).body.error, 'OUT_OF_RANGE');

  const mid = north(20_000);
  const r1 = await attack(DEV, mid.lat, mid.lng);
  assert.equal(r1.status, 200);
  assert.equal(r1.body.damage, 1);
  assert.equal(r1.body.magaku.hp, 99);

  const near = north(500);
  const r2 = await attack(DEV, near.lat, near.lng);
  assert.equal(r2.body.damage, 3);
  assert.equal(r2.body.magaku.hp, 96);
  assert.equal(r2.body.hits_today, 2);
  // 満タン（C は 100）から 20 ずつ。穢れ cost の中では 30 ずつ（20km 先は隣の県の禍工の範囲のこともある）
  assert.ok(r2.body.jutsu.current >= 40 && r2.body.jutsu.current <= 60, String(r2.body.jutsu.current));
  assert.equal(tbl('hits').get(`13#1|${DEV}`)!.damage, 4);
});

test('退治: 1人1日5回まで。術力が足りなければ回数は減らない', async () => {
  const near = north(100);
  tbl('profile').set(DEV, { deviceId: DEV, rank: 'S', jutsuriyoku: 1000, jutsu_updated_at: new Date().toISOString() });
  for (let k = 0; k < 5; k++) assert.equal((await attack(DEV, near.lat, near.lng)).status, 200);
  const sixth = await attack(DEV, near.lat, near.lng);
  assert.equal(sixth.status, 429);
  assert.equal(sixth.body.error, 'DAILY_LIMIT');

  tbl('profile').set(DEV2, { deviceId: DEV2, rank: 'C', jutsuriyoku: 5, jutsu_updated_at: new Date().toISOString() });
  const poor = await attack(DEV2, near.lat, near.lng);
  assert.equal(poor.status, 402);
  assert.equal(tbl('profile').get(DEV2)!.magaku_day_hits, 0);
});

test('とどめ: 穢れ値が0になると退治され、全員に経験値、とどめと一番多く削った人に称号。7日後に別の禍工が戻る', async () => {
  const near = north(100);
  const s = tokyo();
  s.hp = 4; // あと少し
  const mid = north(20_000);
  await attack(DEV2, mid.lat, mid.lng);              // DEV2 が 1
  const last = await attack(DEV, near.lat, near.lng); // DEV が 3 でとどめ
  assert.equal(last.body.defeated, true);
  assert.equal(last.body.last_hit, true);
  assert.equal(last.body.contributors, 2);
  const p1 = tbl('profile').get(DEV)!;
  const p2 = tbl('profile').get(DEV2)!;
  assert.ok(p1.titles.has(cfg.MAGAKU.TITLE_LAST_HIT));
  assert.ok(p1.titles.has(cfg.MAGAKU.TITLE_TOP));
  assert.equal(p2.titles, undefined);
  assert.equal(p1.exp, 3 * 2 + 20);
  assert.equal(p2.exp, 1 * 2 + 20);

  // 退治されたあとは、一撃も穢れも効かない
  assert.equal((await attack(DEV2, near.lat, near.lng)).body.error, 'DEFEATED');
  // （隣の県の禍工の範囲が重なることはある）
  assert.notEqual(lib.zoneAt(await lib.loadMagaku({ fresh: true }), near.lat, near.lng)?.state.pref, '13');

  // 7日後に復活（gen が進み、前と違う禍工）
  const prevType = tokyo().type_id;
  tokyo().respawn_at = new Date(Date.now() - 1000).toISOString();
  await lib.loadMagaku({ fresh: true });
  assert.equal(tokyo().gen, 2);
  assert.equal(tokyo().hp, 100);
  assert.equal(tokyo().defeated_at, undefined);
  assert.notEqual(tokyo().type_id, prevType);
});

// ---- 穢れの効果 -----------------------------------------------------------------

test('穢れの効果: regen は回復が半分、cost は消費が1.5倍。期限が切れれば効かない', async () => {
  const base = { rank: 'C', jutsuriyoku: 0, jutsu_updated_at: new Date(Date.now() - 40 * 60_000).toISOString() };
  const until = new Date(Date.now() + 60_000).toISOString();
  assert.equal(jutsu.calcCurrentJutsu(base), 40);
  assert.equal(jutsu.calcCurrentJutsu({ ...base, magaku_debuff: 'regen', magaku_until: until }), 20);
  assert.equal(jutsu.calcCurrentJutsu({ ...base, magaku_debuff: 'regen', magaku_until: new Date(Date.now() - 1).toISOString() }), 40);

  tbl('profile').set(DEV, { deviceId: DEV, rank: 'C', jutsuriyoku: 100, jutsu_updated_at: new Date().toISOString(), magaku_debuff: 'cost', magaku_until: until });
  const r = await jutsu.deductJutsu(DEV, 10);
  assert.equal(r.current, 85);
});
