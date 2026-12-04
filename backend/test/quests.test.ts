/**
 * 妖怪屋の依頼（クエスト）: 判定ロジックと、受注 → 封印で進む → 報告 の一連の流れ。
 * DynamoDB はメモリ上のフェイクに差し替える。
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

process.env.PLAYER_PROFILE_TABLE = 'profile';
process.env.QUEST_PROGRESS_TABLE = 'quests';

const DEV = '00000000-0000-4000-8000-0000000000aa';

// ---- フェイク ----------------------------------------------------------------

const tables = new Map<string, Map<string, Record<string, any>>>();
const tbl = (n: string) => { if (!tables.has(n)) tables.set(n, new Map()); return tables.get(n)!; };
const keyOf = (n: string, k: Record<string, any>) => n === 'quests' ? `${k.deviceId}|${k.quest_id}` : String(k.deviceId);
const condFail = () => Object.assign(new Error('cond'), { name: 'ConditionalCheckFailedException' });

async function fakeSend(cmd: { constructor: { name: string }; input: Record<string, any> }) {
  const i = cmd.input;
  const t = tbl(i.TableName);
  switch (cmd.constructor.name) {
    case 'GetCommand': return { Item: t.get(keyOf(i.TableName, i.Key)) };
    case 'QueryCommand':
      return { Items: [...t.values()].filter((it) => it.deviceId === i.ExpressionAttributeValues[':d']) };
    case 'PutCommand': {
      const k = keyOf(i.TableName, i.Item);
      if (i.ConditionExpression && t.has(k)) throw condFail();
      t.set(k, structuredClone(i.Item));
      return {};
    }
    case 'UpdateCommand': {
      const k = keyOf(i.TableName, i.Key);
      const cur: Record<string, any> = structuredClone(t.get(k) ?? { ...i.Key });
      const v = i.ExpressionAttributeValues ?? {};
      const n = i.ExpressionAttributeNames ?? {};
      if (i.ConditionExpression === '#s = :active' && cur.status !== 'active') throw condFail();
      const ex: string = i.UpdateExpression;
      if (ex.includes('progress.#o')) cur.progress[n['#o']] = (cur.progress[n['#o']] ?? 0) + 1;
      if (ex.includes('#s = :done')) { cur.status = 'done'; cur.reported_at = v[':now']; }
      if (ex.includes('ADD exp')) cur.exp = (cur.exp ?? 0) + v[':gain'];
      if (ex.includes('#t = :t')) cur.title = v[':t'];
      if (ex.includes('#r = :r')) cur.rank = v[':r'];
      t.set(k, cur);
      return { Attributes: cur };
    }
    default: throw new Error(`unexpected ${cmd.constructor.name}`);
  }
}

type Handler = (e: APIGatewayProxyEvent, c: Context, cb: () => void) => Promise<APIGatewayProxyResult>;
let list: Handler, accept: Handler, report: Handler;
let store: typeof import('../src/lib/quests/store');
let logic: typeof import('../src/lib/quests/logic');
let cfg: typeof import('../src/config/quests');

before(async () => {
  const db = await import('../src/lib/dynamodb');
  (db.ddb as unknown as { send: unknown }).send = fakeSend;
  list   = (await import('../src/handlers/questsList')).handler as unknown as Handler;
  accept = (await import('../src/handlers/questsAccept')).handler as unknown as Handler;
  report = (await import('../src/handlers/questsReport')).handler as unknown as Handler;
  store  = await import('../src/lib/quests/store');
  logic  = await import('../src/lib/quests/logic');
  cfg    = await import('../src/config/quests');
});

const call = async (h: Handler, e: Partial<APIGatewayProxyEvent>) => {
  const r = await h(e as APIGatewayProxyEvent, {} as Context, () => {});
  return { status: r.statusCode, body: JSON.parse(r.body) };
};
const getList = () => call(list, { queryStringParameters: { deviceId: DEV } });
const post = (h: Handler, quest_id: string) => call(h, { body: JSON.stringify({ deviceId: DEV, quest_id }) });
const stateOf = (b: { quests: Array<{ id: string; state: string }> }, id: string) => b.quests.find((q) => q.id === id)!.state;

// ---- 判定ロジック --------------------------------------------------------------

test('難度とランク: 弐の依頼は C では受けられず、B なら受けられる', () => {
  const def = cfg.QUEST_BY_ID.rumor_fray;
  const done = new Map([['patrol_town', { deviceId: DEV, quest_id: 'patrol_town', status: 'done' as const, progress: {}, accepted_at: '' }]]);
  const c = logic.evaluateQuest(def, { rank: 'C', faction: 'exorcist' }, done);
  assert.equal(c.state, 'locked');
  assert.deepEqual(c.reasons.map((r) => r.code), ['RANK']);
  assert.equal(logic.evaluateQuest(def, { rank: 'B', faction: 'exorcist' }, done).state, 'available');
});

test('目標の条件: 妖力や計算配置の指定に合う出来事だけ数える', () => {
  const obj = cfg.QUEST_BY_ID.rumor_fray.objectives[0];
  assert.equal(logic.objectiveMatches(obj, { type: 'capture', computed: true, youryoku: 1, action: 'seal' }), false);
  assert.equal(logic.objectiveMatches(obj, { type: 'capture', computed: false, youryoku: 2, action: 'bond' }), true);
  const patrol = cfg.QUEST_BY_ID.patrol_town.objectives[0];
  assert.equal(logic.objectiveMatches(patrol, { type: 'capture', computed: false, youryoku: 1, action: 'seal' }), false);
});

test('同時受注の上限を超えると受けられない', () => {
  const recs = new Map(['a', 'b'].map((id) => [id, { deviceId: DEV, quest_id: id, status: 'active' as const, progress: {}, accepted_at: '' }]));
  const r = logic.evaluateQuest(cfg.QUEST_BY_ID.tutorial_first, { rank: 'C', faction: 'exorcist' }, recs);
  assert.equal(r.state, 'locked');
  assert.equal(r.reasons[0].code, 'ACTIVE_LIMIT');
});

// ---- API の流れ ----------------------------------------------------------------

test('最初は「はじめの一体」だけが受けられ、先の依頼は理由つきで鍵がかかっている', async () => {
  const { status, body } = await getList();
  assert.equal(status, 200);
  assert.equal(body.rank, 'C');
  assert.equal(stateOf(body, 'tutorial_first'), 'available');
  assert.equal(stateOf(body, 'patrol_town'), 'locked');
  const kaname = body.quests.find((q: { id: string }) => q.id === 'kaname_first');
  assert.ok(kaname.lock_reasons.some((m: string) => m.includes('ランクA')));
});

test('未完了では報告できない／受注 → 封印で進む → 報告で報酬', async () => {
  assert.equal((await post(report, 'tutorial_first')).status, 409);
  assert.equal((await post(accept, 'tutorial_first')).status, 200);
  assert.equal((await post(accept, 'tutorial_first')).status, 409);
  assert.equal((await post(report, 'tutorial_first')).status, 409, '目標未達では報告できない');

  const advanced = await store.recordQuestEvent(DEV, { type: 'capture', computed: true, youryoku: 1, action: 'seal' });
  assert.deepEqual(advanced, ['tutorial_first']);
  assert.equal(stateOf((await getList()).body, 'tutorial_first'), 'ready');

  const r = await post(report, 'tutorial_first');
  assert.equal(r.status, 200);
  assert.equal(r.body.exp_gained, 30);
  assert.equal(r.body.title, '妖怪屋の客');
  assert.equal(r.body.scene, 'tutorial_report');
  assert.equal((await post(report, 'tutorial_first')).status, 409, '報酬の二重取りはできない');

  const after = (await getList()).body;
  assert.equal(stateOf(after, 'tutorial_first'), 'done');
  assert.equal(stateOf(after, 'patrol_town'), 'available', '前提を終えたので次が開く');
});

test('ランク不足の依頼は API でも受注できない', async () => {
  const r = await post(accept, 'kaname_first');
  assert.equal(r.status, 403);
  assert.ok(r.body.reasons.length >= 1);
});

test('報告の経験値でランクが上がる', async () => {
  tbl('profile').set(DEV, { ...tbl('profile').get(DEV), exp: 90, rank: 'C' });
  await post(accept, 'patrol_town');
  for (let n = 0; n < 3; n++) await store.recordQuestEvent(DEV, { type: 'capture', computed: true, youryoku: 1, action: 'bond' });
  const r = await post(report, 'patrol_town');
  assert.equal(r.status, 200);
  assert.equal(r.body.rank, 'B');
  assert.equal(r.body.rank_up, true);
});

// ---- ロールの章 ----------------------------------------------------------------

test('ロールの章: 自分のロールの章だけが依頼帳に載り、はじめの一体を終えると受けられる', async () => {
  const DEV2 = '00000000-0000-4000-8000-0000000000bb';
  tbl('profile').set(DEV2, { deviceId: DEV2, job: 'miko', faction: 'exorcist', rank: 'C', exp: 0 });
  const listOf = async () => (await call(list, { queryStringParameters: { deviceId: DEV2 } })).body;
  const postAs = (h: Handler, quest_id: string) => call(h, { body: JSON.stringify({ deviceId: DEV2, quest_id }) });

  const ids = (await listOf()).quests.map((q: { id: string }) => q.id);
  assert.ok(ids.includes('miko_1'));
  assert.ok(!ids.includes('onmyoji_1'), 'ほかのロールの章は見せない');
  assert.equal(stateOf(await listOf(), 'miko_1'), 'locked');
  assert.equal((await postAs(accept, 'onmyoji_1')).status, 404, 'ほかのロールの章は受けられない');

  await postAs(accept, 'tutorial_first');
  await store.recordQuestEvent(DEV2, { type: 'capture', computed: true, youryoku: 1, action: 'seal' });
  await postAs(report, 'tutorial_first');
  const after = await listOf();
  assert.equal(stateOf(after, 'miko_1'), 'available');
  assert.equal(after.quests.find((q: { id: string }) => q.id === 'miko_1').chapter, '神子の章 一');
});

test('ロールの章: 六ロールすべてに第一章があり、場面の台本 ID が揃っている', () => {
  for (const job of ['onmyoji', 'kitoshi', 'miko', 'yojutsushi', 'yamabushi', 'jujutsushi']) {
    const def = cfg.QUEST_BY_ID[`${job}_1`];
    assert.ok(def, `${job}_1 がない`);
    assert.equal(def.requires?.job, job);
    assert.deepEqual(def.scenes, { accept: `${job}_1_accept`, report: `${job}_1_report` });
  }
});
