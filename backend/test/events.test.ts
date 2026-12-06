/**
 * 催し（雪女まつり）: 解放（コード・決済）→ 立ち寄り → 限定妖怪 → 結びの妖怪、と依頼の進み方。
 * DynamoDB はメモリ上のフェイクに差し替える。
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

Object.assign(process.env, {
  PLAYER_PROFILE_TABLE: 'profile', QUEST_PROGRESS_TABLE: 'quests', CAPTURES_TABLE: 'captures',
  YOUKAI_TABLE: 'kodama', EVENT_PASSES_TABLE: 'passes', EVENT_CODES_TABLE: 'codes',
  KEKKAI_BARRIERS_TABLE: 'barriers', ARAGAMI_TABLE: 'aragami', NOROI_CURSES_TABLE: 'noroi',
  SPAWN_CAPTURES_TABLE: 'spawncap', IMAGES_BASE_URL: 'https://img.example',
});

const DEV  = '00000000-0000-4000-8000-0000000000e1';
const DEV2 = '00000000-0000-4000-8000-0000000000e2';

// ---- フェイク ----------------------------------------------------------------

const tables = new Map<string, Map<string, Record<string, any>>>();
const tbl = (n: string) => { if (!tables.has(n)) tables.set(n, new Map()); return tables.get(n)!; };
const KEYS: Record<string, string[]> = {
  quests: ['deviceId', 'quest_id'], passes: ['deviceId', 'event_id'], captures: ['deviceId', 'youkaiId'],
  codes: ['code'], kodama: ['yokai_id'],
};
const keyOf = (n: string, k: Record<string, any>) => (KEYS[n] ?? ['deviceId']).map((a) => String(k[a])).join('|');
const condFail = () => Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });

async function fakeSend(cmd: { constructor: { name: string }; input: Record<string, any> }) {
  const i = cmd.input;
  const t = tbl(i.TableName);
  const v = i.ExpressionAttributeValues ?? {};
  switch (cmd.constructor.name) {
    case 'GetCommand': return { Item: structuredClone(t.get(keyOf(i.TableName, i.Key))) };
    case 'ScanCommand':
      return { Items: [...t.values()].filter((it) => v[':k'] === undefined || it.rally_key === v[':k']) };
    case 'QueryCommand':
      return {
        Items: [...t.values()].filter((it) => it.deviceId === v[':d']
          && (v[':k'] === undefined || it.rally_key === v[':k'])
          && (v[':seal'] === undefined || it.actionType === v[':seal'] || it.actionType === v[':bond'])),
      };
    case 'PutCommand': {
      const k = keyOf(i.TableName, i.Item);
      if (i.ConditionExpression?.startsWith('attribute_not_exists') && t.has(k)) throw condFail();
      t.set(k, structuredClone(i.Item));
      return {};
    }
    case 'DeleteCommand': {
      const k = keyOf(i.TableName, i.Key);
      if (i.ConditionExpression === 'code = :c' && t.get(k)?.code !== v[':c']) throw condFail();
      t.delete(k);
      return {};
    }
    case 'UpdateCommand': {
      const k = keyOf(i.TableName, i.Key);
      const old = t.get(k);
      const cur: Record<string, any> = structuredClone(old ?? { ...i.Key });
      const n = i.ExpressionAttributeNames ?? {};
      const c: string | undefined = i.ConditionExpression;
      if (c === '#s = :active' && cur.status !== 'active') throw condFail();
      if (c === 'attribute_not_exists(device_id)' && cur.device_id) throw condFail();
      if (c === 'device_id = :prev' && cur.device_id !== v[':prev']) throw condFail();
      if (c === 'attribute_exists(event_id)' && !old) throw condFail();
      if (c === 'attribute_not_exists(max_uses) OR uses < max_uses' && cur.max_uses !== undefined && (cur.uses ?? 0) >= cur.max_uses) throw condFail();
      const ex: string = i.UpdateExpression;
      if (ex.includes('progress.#o')) cur.progress[n['#o']] = (cur.progress[n['#o']] ?? 0) + 1;
      if (ex.includes('#s = :done')) { cur.status = 'done'; cur.reported_at = v[':now']; }
      if (ex.includes('ADD exp')) cur.exp = (cur.exp ?? 0) + v[':gain'];
      if (ex.includes('#t = :t')) cur.title = v[':t'];
      if (ex.includes('#r = :r')) cur.rank = v[':r'];
      if (ex.includes('device_id = :d')) { cur.device_id = v[':d']; cur.redeemed_at = v[':now']; }
      if (ex.includes('ADD transfers')) cur.transfers = (cur.transfers ?? 0) + 1;
      if (ex.includes('ADD uses')) cur.uses = (cur.uses ?? 0) + 1;
      if (ex.includes('ADD visited')) cur.visited = new Set([...(cur.visited ?? []), ...v[':s']]);
      t.set(k, cur);
      return { Attributes: i.ReturnValues === 'UPDATED_OLD' ? structuredClone(old) : cur };
    }
    default: throw new Error(`unexpected ${cmd.constructor.name}`);
  }
}

type Handler = (e: APIGatewayProxyEvent, c: Context, cb: () => void) => Promise<APIGatewayProxyResult>;
const H: Record<string, Handler> = {};
let elogic: typeof import('../src/lib/events/logic');
let estore: typeof import('../src/lib/events/store');
let ecfg: typeof import('../src/config/events');

before(async () => {
  const db = await import('../src/lib/dynamodb');
  (db.ddb as unknown as { send: unknown }).send = fakeSend;
  for (const name of ['eventsList', 'eventsRedeem', 'eventsCheckin', 'getRally', 'captureYoukai', 'questsList', 'questsAccept', 'questsReport']) {
    H[name] = (await import(`../src/handlers/${name}`)).handler as unknown as Handler;
  }
  elogic = await import('../src/lib/events/logic');
  estore = await import('../src/lib/events/store');
  ecfg   = await import('../src/config/events');
  // テストでは SSM を引かない・いまを会期中にする
  const def = ecfg.EVENT_BY_ID.yukionna2027;
  def.testersParam = undefined;
  def.visibleFrom = '2020-01-01T00:00:00+09:00';
  def.startsAt    = '2020-01-02T00:00:00+09:00';
  def.endsAt      = '2099-01-01T00:00:00+09:00';
});

const Y = { yukitaro: 'yukionna2027_yukitaro', tsurara: 'yukionna2027_tsurara', yukimushi: 'yukionna2027_yukimushi', hime: 'yukionna2027_hime' };
const SHOP = { [Y.yukitaro]: [37.1001, 138.6101], [Y.tsurara]: [37.1002, 138.6102], [Y.yukimushi]: [37.1003, 138.6103] } as Record<string, [number, number]>;

beforeEach(() => {
  tables.clear();
  for (const [id, [lat, lon]] of Object.entries(SHOP)) {
    tbl('kodama').set(id, { yokai_id: id, name: id, latitude: lat, longitude: lon, rally_key: 'yukionna2027', youryoku: 1 });
  }
  tbl('kodama').set(Y.hime, { yokai_id: Y.hime, name: '雪呼びの姫', latitude: 0, longitude: 0, rally_key: 'yukionna2027', youryoku: 3 });
  tbl('codes').set('ABCDEFGHJKMN', { code: 'ABCDEFGHJKMN', event_id: 'yukionna2027', kind: 'sale', transfers: 0 });
});

const call = async (h: string, e: Partial<APIGatewayProxyEvent>) => {
  const r = await H[h](e as APIGatewayProxyEvent, {} as Context, () => {});
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const post = (h: string, body: Record<string, unknown>) => call(h, { body: JSON.stringify(body) });
const get  = (h: string, q: Record<string, string>) => call(h, { queryStringParameters: q });
const capture = (dev: string, youkaiId: string, lat: number, lon: number) =>
  post('captureYoukai', { deviceId: dev, youkaiId, userLat: lat, userLon: lon, actionType: 'seal', faction: 'exorcist' });
const questState = async (dev: string, id: string) =>
  (await get('questsList', { deviceId: dev })).body.quests.find((q: { id: string }) => q.id === id)?.state;

// ---- 判定ロジック --------------------------------------------------------------

test('引換コード: 全角・小文字・区切りを受け付け、文字種や長さが違えば弾く', () => {
  assert.equal(elogic.normalizeCode('abcd-efgh-jkmn'), 'ABCDEFGHJKMN');
  assert.equal(elogic.normalizeCode('ＡＢＣＤ ＥＦＧＨ ＪＫＭＮ'), 'ABCDEFGHJKMN');
  assert.equal(elogic.normalizeCode('ABCD-EFGH-JKM0'), null); // 0 は使わない
  assert.equal(elogic.normalizeCode('ABCD-EFGH'), null);
  assert.equal(elogic.normalizeCode(123), null);
  const c = elogic.generateCode((n) => new Uint8Array(Array.from({ length: n }, (_, k) => (k * 37) % 256)));
  assert.equal(c.length, 12);
  assert.ok([...c].every((ch) => elogic.CODE_ALPHABET.includes(ch)));
  assert.equal(elogic.formatCode('ABCDEFGHJKMN'), 'ABCD-EFGH-JKMN');
});

test('会期: 案内前・案内中・会期中・終了の段階を時刻で判定する', () => {
  const def = { ...ecfg.EVENT_BY_ID.yukionna2027, visibleFrom: '2027-01-15T00:00:00+09:00', startsAt: '2027-02-13T00:00:00+09:00', endsAt: '2027-03-01T00:00:00+09:00' };
  assert.equal(ecfg.eventPhase(def, new Date('2027-01-01T00:00:00+09:00')), 'hidden');
  assert.equal(ecfg.eventPhase(def, new Date('2027-02-12T23:59:59+09:00')), 'upcoming');
  assert.equal(ecfg.eventPhase(def, new Date('2027-02-13T00:00:00+09:00')), 'open');
  assert.equal(ecfg.eventPhase(def, new Date('2027-03-01T00:00:00+09:00')), 'ended');
  assert.equal(elogic.isPurchasable(def, false, new Date('2027-02-01T00:00:00+09:00')), true);
  assert.equal(elogic.isPlayable(def, false, new Date('2027-02-01T00:00:00+09:00')), false);
  assert.equal(elogic.isPlayable(def, true, new Date('2027-02-01T00:00:00+09:00')), true);
});

test('結びの妖怪: ほかの限定妖怪をすべて集めるまで出てこない', () => {
  const def = ecfg.EVENT_BY_ID.yukionna2027;
  const ids = [Y.yukitaro, Y.tsurara, Y.yukimushi, Y.hime];
  assert.equal(elogic.finaleUnlocked(def, ids, [Y.yukitaro, Y.tsurara]), false);
  assert.equal(elogic.finaleUnlocked(def, ids, [Y.yukitaro, Y.tsurara, Y.yukimushi]), true);
  assert.equal(elogic.finaleUnlocked(def, [Y.hime], []), false); // 眷属が未登録なら出さない
});

// ---- 解放 ---------------------------------------------------------------------

test('解放していない端末: 催しは案内に出るが、ラリー・依頼・限定妖怪は遊べない', async () => {
  const ev = (await get('eventsList', { deviceId: DEV })).body.events[0];
  assert.equal(ev.id, 'yukionna2027');
  assert.equal(ev.owned, false);
  assert.equal(ev.purchasable, true);
  assert.equal((await get('getRally', { key: 'yukionna2027', deviceId: DEV })).status, 402);
  assert.equal(await questState(DEV, 'yuki_1'), undefined);
  assert.equal((await capture(DEV, Y.yukitaro, ...SHOP[Y.yukitaro])).status, 402);
});

test('引換コードで解放 → 依頼帳に雪女まつりの物語が出る（同時受注数の上限に関係なく受けられる）', async () => {
  const r = await post('eventsRedeem', { deviceId: DEV, code: 'abcd-efgh-jkmn' });
  assert.equal(r.status, 200);
  assert.equal(r.body.event_id, 'yukionna2027');
  // 通常の依頼で上限（C は2件）を埋めておく
  tbl('quests').set(`${DEV}|patrol_town`, { deviceId: DEV, quest_id: 'patrol_town', status: 'active', progress: {} });
  tbl('quests').set(`${DEV}|onmyoji_1`, { deviceId: DEV, quest_id: 'onmyoji_1', status: 'active', progress: {} });
  assert.equal(await questState(DEV, 'yuki_1'), 'available');
  assert.equal(await questState(DEV, 'yuki_2'), 'locked');
  assert.equal((await post('questsAccept', { deviceId: DEV, quest_id: 'yuki_1' })).status, 200);
  const ev = (await get('eventsList', { deviceId: DEV })).body.events[0];
  assert.equal(ev.owned, true);
  assert.equal(ev.code, 'ABCD-EFGH-JKMN');
});

test('存在しないコード・形の違うコードは 404', async () => {
  assert.equal((await post('eventsRedeem', { deviceId: DEV, code: 'ZZZZ-ZZZZ-ZZZZ' })).status, 404);
  assert.equal((await post('eventsRedeem', { deviceId: DEV, code: 'hello' })).status, 404);
});

test('コードを別の端末で使うと、解放が移る（前の端末からは外れる）。移せる回数には上限がある', async () => {
  await post('eventsRedeem', { deviceId: DEV, code: 'ABCDEFGHJKMN' });
  const moved = await post('eventsRedeem', { deviceId: DEV2, code: 'ABCDEFGHJKMN' });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.transferred, true);
  assert.equal((await get('eventsList', { deviceId: DEV })).body.events[0].owned, false);
  assert.equal((await get('eventsList', { deviceId: DEV2 })).body.events[0].owned, true);
  // 同じ端末で入れ直しても回数は減らない
  assert.equal((await post('eventsRedeem', { deviceId: DEV2, code: 'ABCDEFGHJKMN' })).status, 200);
  for (let k = 0; k < estore.MAX_TRANSFERS - 1; k++) {
    const dev = k % 2 === 0 ? DEV : DEV2;
    assert.equal((await post('eventsRedeem', { deviceId: dev, code: 'ABCDEFGHJKMN' })).status, 200);
  }
  const last = (await get('eventsList', { deviceId: DEV })).body.events[0].owned ? DEV2 : DEV;
  assert.equal((await post('eventsRedeem', { deviceId: last, code: 'ABCDEFGHJKMN' })).status, 409);
});

test('決済の解放は冪等で、別の端末に移すための復元コードが付く', async () => {
  await estore.grantPurchase(DEV, 'yukionna2027', 'cs_test_1');
  await estore.grantPurchase(DEV, 'yukionna2027', 'cs_test_1');
  const pass = tbl('passes').get(`${DEV}|yukionna2027`)!;
  assert.equal(pass.source, 'stripe');
  const codes = [...tbl('codes').values()].filter((c) => c.kind === 'purchase');
  assert.equal(codes.length, 1);
  assert.equal(codes[0].device_id, DEV);
  assert.equal(codes[0].code, pass.code);
  // 復元コードで別の端末へ
  const r = await post('eventsRedeem', { deviceId: DEV2, code: pass.code });
  assert.equal(r.body.transferred, true);
  assert.equal(tbl('passes').get(`${DEV2}|yukionna2027`)!.source, 'stripe');
});

// ---- 物語の進み方 ----------------------------------------------------------------

test('立ち寄り: 離れていれば届かず、湯の街に立つと「雪の便り」を報告できる', async () => {
  await post('eventsRedeem', { deviceId: DEV, code: 'ABCDEFGHJKMN' });
  await post('questsAccept', { deviceId: DEV, quest_id: 'yuki_1' });
  const spot = ecfg.EVENT_BY_ID.yukionna2027.spots.find((s) => s.id === 'onsengai')!;
  const far = await post('eventsCheckin', { deviceId: DEV, event_id: 'yukionna2027', spot_id: 'onsengai', lat: spot.lat + 0.01, lng: spot.lon });
  assert.equal(far.status, 403);
  const near = await post('eventsCheckin', { deviceId: DEV, event_id: 'yukionna2027', spot_id: 'onsengai', lat: spot.lat, lng: spot.lon });
  assert.equal(near.status, 200);
  assert.equal(near.body.first, true);
  assert.equal(near.body.scene, 'yuki_spot_onsengai');
  const again = await post('eventsCheckin', { deviceId: DEV, event_id: 'yukionna2027', spot_id: 'onsengai', lat: spot.lat, lng: spot.lon });
  assert.equal(again.body.first, false);
  assert.equal(await questState(DEV, 'yuki_1'), 'ready');
  const rep = await post('questsReport', { deviceId: DEV, quest_id: 'yuki_1' });
  assert.equal(rep.status, 200);
  assert.equal(rep.body.scene, 'yuki_1_report');
});

test('限定妖怪: 店のそばで1回で封印でき、受注前に集めた分も依頼に数える', async () => {
  await post('eventsRedeem', { deviceId: DEV, code: 'ABCDEFGHJKMN' });
  const far = await capture(DEV, Y.tsurara, 37.2, 138.7);
  assert.equal(far.status, 403);
  const ok = await capture(DEV, Y.tsurara, ...SHOP[Y.tsurara]);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.sealed, true);
  assert.equal(tbl('captures').get(`${DEV}|${Y.tsurara}`)!.rally_key, 'yukionna2027');
  // 「湯気の献上」は前の依頼を終えてから受けるが、つらら女房はもう集めてある
  for (const q of ['yuki_1', 'yuki_2']) {
    tbl('quests').set(`${DEV}|${q}`, { deviceId: DEV, quest_id: q, status: 'done', progress: {} });
  }
  await post('questsAccept', { deviceId: DEV, quest_id: 'yuki_3' });
  assert.equal(await questState(DEV, 'yuki_3'), 'ready');
});

test('結びの妖怪: 眷属がそろうまではラリーに出ず封印もできない。そろえば会場のどこでも迎えられる', async () => {
  await post('eventsRedeem', { deviceId: DEV, code: 'ABCDEFGHJKMN' });
  const area = ecfg.EVENT_BY_ID.yukionna2027.area;

  let rally = await get('getRally', { key: 'yukionna2027', deviceId: DEV });
  assert.equal(rally.status, 200);
  assert.equal(rally.body.yokai.some((y: { id: string }) => y.id === Y.hime), false);
  assert.equal(rally.body.event.finale_pending, true);
  assert.equal((await capture(DEV, Y.hime, area.lat, area.lon)).body.error, 'FINALE_LOCKED');

  for (const id of [Y.yukitaro, Y.tsurara, Y.yukimushi]) {
    assert.equal((await capture(DEV, id, ...SHOP[id])).status, 200);
  }
  rally = await get('getRally', { key: 'yukionna2027', deviceId: DEV });
  const hime = rally.body.yokai.find((y: { id: string }) => y.id === Y.hime);
  assert.equal(hime.finale, true);
  assert.equal(hime.lat, null);

  assert.equal((await capture(DEV, Y.hime, area.lat + 0.5, area.lon)).body.error, 'OUTSIDE_AREA');
  const ok = await capture(DEV, Y.hime, area.lat + 0.001, area.lon);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.sealed, true);
  const ev = (await get('eventsList', { deviceId: DEV })).body.events[0];
  assert.deepEqual(ev.progress, { collected: 3, total: 3, finale_unlocked: true, complete: true });
});

test('会期外は、解放していても限定妖怪・立ち寄りは反応しない', async () => {
  await post('eventsRedeem', { deviceId: DEV, code: 'ABCDEFGHJKMN' });
  const def = ecfg.EVENT_BY_ID.yukionna2027;
  const saved = def.endsAt;
  def.endsAt = '2020-01-03T00:00:00+09:00';
  try {
    assert.equal((await capture(DEV, Y.yukitaro, ...SHOP[Y.yukitaro])).body.error, 'EVENT_CLOSED');
    const spot = def.spots[0];
    assert.equal((await post('eventsCheckin', { deviceId: DEV, event_id: def.id, spot_id: spot.id, lat: spot.lat, lng: spot.lon })).status, 403);
  } finally {
    def.endsAt = saved;
  }
});

test('共用コード: 何台でも解放でき（前の端末から外れない）、上限の台数・期限を過ぎると使えない', async () => {
  tbl('codes').set('PQRSTUVWXYZ2', { code: 'PQRSTUVWXYZ2', event_id: 'yukionna2027', kind: 'shared', max_uses: 2, uses: 0 });
  assert.equal((await post('eventsRedeem', { deviceId: DEV, code: 'pqrs-tuvw-xyz2' })).status, 200);
  assert.equal((await post('eventsRedeem', { deviceId: DEV2, code: 'PQRSTUVWXYZ2' })).status, 200);
  assert.equal((await get('eventsList', { deviceId: DEV })).body.events[0].owned, true);
  assert.equal((await get('eventsList', { deviceId: DEV2 })).body.events[0].owned, true);
  // 同じ端末での入れ直しは台数に数えない
  assert.equal((await post('eventsRedeem', { deviceId: DEV, code: 'PQRSTUVWXYZ2' })).status, 200);
  assert.equal(tbl('codes').get('PQRSTUVWXYZ2')!.uses, 2);
  // 3台目は上限
  const DEV3 = '00000000-0000-4000-8000-0000000000e3';
  const full = await post('eventsRedeem', { deviceId: DEV3, code: 'PQRSTUVWXYZ2' });
  assert.equal(full.status, 409);
  assert.equal(full.body.error, 'USED_UP');
  // 期限切れ
  tbl('codes').set('23456789ABCD', { code: '23456789ABCD', event_id: 'yukionna2027', kind: 'shared', uses: 0, expires_at: '2020-01-01T00:00:00Z' });
  const old = await post('eventsRedeem', { deviceId: DEV3, code: '23456789ABCD' });
  assert.equal(old.status, 410);
  assert.equal(old.body.error, 'EXPIRED');
});

test('共用コード（anytime）: 会期の前でも解放でき、催しが見えて限定妖怪・立ち寄りが反応する', async () => {
  tbl('codes').set('MATSUYAMA234', { code: 'MATSUYAMA234', event_id: 'yukionna2027', kind: 'shared', uses: 0, anytime: true });
  tbl('codes').set('NNNNNNNNNNNN', { code: 'NNNNNNNNNNNN', event_id: 'yukionna2027', kind: 'shared', uses: 0 });
  const def = ecfg.EVENT_BY_ID.yukionna2027;
  const saved = { v: def.visibleFrom, s: def.startsAt };
  def.visibleFrom = '2098-01-01T00:00:00+09:00';
  def.startsAt    = '2098-01-02T00:00:00+09:00';
  try {
    // 案内前は、ふつうの端末には見えず、anytime でない共用コードも使えない
    assert.equal((await get('eventsList', { deviceId: DEV2 })).body.events.length, 0);
    assert.equal((await post('eventsRedeem', { deviceId: DEV2, code: 'NNNNNNNNNNNN' })).body.error, 'CLOSED');
    assert.equal((await post('eventsRedeem', { deviceId: DEV2, code: 'ABCDEFGHJKMN' })).body.error, 'CLOSED');
    // anytime の共用コードなら解放できて、遊べる
    assert.equal((await post('eventsRedeem', { deviceId: DEV, code: 'MATSUYAMA234' })).status, 200);
    const ev = (await get('eventsList', { deviceId: DEV })).body.events[0];
    assert.equal(ev.owned, true);
    assert.equal(ev.playable, true);
    assert.equal((await capture(DEV, Y.yukitaro, ...SHOP[Y.yukitaro])).status, 200);
    const spot = def.spots[0];
    assert.equal((await post('eventsCheckin', { deviceId: DEV, event_id: def.id, spot_id: spot.id, lat: spot.lat, lng: spot.lon })).status, 200);
    assert.equal(await questState(DEV, 'yuki_1'), 'available');
  } finally {
    def.visibleFrom = saved.v;
    def.startsAt = saved.s;
  }
});

test('催しの物語: 依頼は順につながり、目標の妖怪・立ち寄り所・場面がすべて定義されている', async () => {
  const { QUESTS, QUEST_BY_ID } = await import('../src/config/quests');
  const evq = QUESTS.filter((q) => q.kind === 'event');
  assert.equal(evq.length, 5);
  const def = ecfg.EVENT_BY_ID.yukionna2027;
  const ids = new Set(Object.values(ecfg.YUKIONNA_YOKAI));
  for (const q of evq) {
    assert.equal(q.requires?.event, 'yukionna2027');
    assert.ok(q.scenes?.accept && q.scenes?.report, q.id);
    for (const pre of q.requires?.quests ?? []) assert.ok(QUEST_BY_ID[pre], `${q.id} → ${pre}`);
    for (const o of q.objectives) {
      if (o.type === 'collect') for (const y of o.filter!.yokaiIds!) assert.ok(ids.has(y as never), y);
      if (o.type === 'visit') assert.ok(def.spots.some((s) => s.id === o.filter!.spotId), o.filter!.spotId);
    }
  }
  assert.equal(def.finaleYokaiId, ecfg.YUKIONNA_YOKAI.hime);
});
