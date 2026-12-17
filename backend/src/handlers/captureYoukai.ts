import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand, PutCommand, UpdateCommand, QueryCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { grantHaku, HAKU_REWARDS } from '../lib/haku';
import { ddb, YOUKAI_TABLE, CAPTURES_TABLE, PLAYER_PROFILE_TABLE, KEKKAI_BARRIERS_TABLE, ARAGAMI_TABLE, NOROI_CURSES_TABLE, SPAWN_CAPTURES_TABLE } from '../lib/dynamodb';
import { isInsideAnyBarrier } from '../lib/geometry';
import { CAPTURE_RADIUS_M, distanceMeters, isValidCoord } from '../lib/distance';
import { deductJutsu } from '../lib/jutsuriyoku';
import { getSpawnSecret } from '../lib/spawn/secret';
import { getSpawnPool } from '../lib/spawn/pool';
import { checkAndRecordMovement } from '../lib/spawn/movement';
import { validateComputedCapture, REJECT_STATUS, type SpawnRejectCode } from '../lib/spawn/validate';
import { parseSpawnId } from '../lib/spawn/engine';
import { loadRoadTiles, makePlacer } from '../lib/spawn/roadTiles';
import { SPAWN_CONFIG } from '../config/spawn';
import type { YokaiDBItem } from '../types/youkai';
import { YOURYOKU_RANKS, JUTSU_COST, rankBeatsYouryoku, NOROI_EFFECT_HOURS } from '../types/skill';
import { isValidDeviceId } from '../lib/deviceId';
import { computeRank } from '../lib/rank';
import { tryWaitMs, nextTryAt } from '../lib/tryCooldown';
import { recordQuestEvent } from '../lib/quests/store';
import { recordDailyEvent } from '../lib/quests/dailyStore';
import { EVENT_BY_RALLY } from '../config/events';
import { finaleUnlocked, insideArea, isPlayable } from '../lib/events/logic';
import { getPass, loadCollected, loadEventYokaiIds, playsAnytime } from '../lib/events/store';
import { debuffOf, recordMagakuZone } from '../lib/magaku';
import { guarded } from '../lib/ownerGuard';
import { applyGogyoExp, gogyoBonus, type GogyoBonus } from '../config/gogyo';
import { YOKAI_GOGYO } from '../config/gogyoYokai';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

type ActionType = 'seal' | 'release' | 'bond';
type Faction    = 'exorcist' | 'supernatural';

interface CaptureRequest {
  deviceId:   string;
  youkaiId:   string;
  userLat:    number;
  userLon:    number;
  actionType?: ActionType;
  faction?:   Faction;
  job?:       string;
  rallyKey?:  string;
  qrCode?:    string;
  debug?:     boolean;
  // ---- 計算配置（spawn_id があるときはこちらの経路） ----
  spawn_id?:  string;
  lat?:       number;
  lng?:       number;
  accuracy?:  number;
}

/** 封印・契約の本体に渡す値。固定配置と計算配置で共通 */
interface CaptureContext {
  deviceId:   string;
  youkaiId:   string;
  /** 結界判定に使う妖怪の位置（計算配置では出現座標） */
  youkai:     Pick<YokaiDBItem, 'latitude' | 'longitude' | 'youryoku'>;
  userLat:    number;
  userLon:    number;
  actionType: ActionType;
  faction:    Faction;
  job?:       string;
  rallyKey?:  string;
  debug?:     boolean;
  /** true なら補正に関係なく1回で封印・契約が成立する（計算配置） */
  singleAttempt?: boolean;
  /** 催しの限定妖怪（禍工の穢れを効かせない） */
  isEvent?: boolean;
}

const _handler: APIGatewayProxyHandler = async (event) => {
  let body: CaptureRequest;
  try { body = JSON.parse(event.body ?? ''); }
  catch { return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON' }) }; }

  const computed = body.spawn_id !== undefined;
  const result = computed ? await captureComputed(body) : await captureFixed(body);
  return withHaku(body, await withQuestProgress(body, computed, result));
};

/**
 * 封印・契約が新しく成立したら魄を付ける（docs/haku.md §4-1）。
 *   封印・縁結び 5 魄（1日 20 回分まで）／初めて迎えた妖怪 +20 魄／図鑑の 10 体ごとに 100 魄
 * 計算配置で図鑑に既にいる妖怪に会った（経験値だけ）ときは付けない。デバッグモードでは付けない。
 * 付与に失敗しても封印・契約そのものは成功として返す。
 */
async function withHaku(body: CaptureRequest, result: APIGatewayProxyResult): Promise<APIGatewayProxyResult> {
  if (result.statusCode !== 200 || body.debug) return result;
  const r = JSON.parse(result.body) as Record<string, unknown>;
  if (r.success !== true || r.sealed !== true) return result;
  const deviceId = body.deviceId as string;
  const youkaiId = (r.youkaiId as string | undefined) ?? body.youkaiId;
  if (!youkaiId) return result;
  const action = r.actionType === 'bond' || body.actionType === 'bond' ? 'bond' : 'seal';
  try {
    const capKey = r.spawn_id ? `cap#${deviceId}#spawn#${r.spawn_id}` : `cap#${deviceId}#${youkaiId}#${action}`;
    const grants = [
      await grantHaku({ deviceId, amount: HAKU_REWARDS.capture.amount, dailyCap: HAKU_REWARDS.capture.dailyCap,
        reason: 'capture', key: capKey, detail: { youkai_id: youkaiId } }),
      await grantHaku({ deviceId, amount: HAKU_REWARDS.first_yokai.amount,
        reason: 'first_yokai', key: `first#${deviceId}#${youkaiId}`, detail: { youkai_id: youkaiId } }),
    ];
    // 図鑑の節目（封印・契約した妖怪の数が 10 の倍数になったとき）
    const count = (await ddb.send(new QueryCommand({
      TableName: CAPTURES_TABLE,
      KeyConditionExpression: 'deviceId = :d',
      FilterExpression: 'actionType IN (:s, :b)',
      ExpressionAttributeValues: { ':d': deviceId, ':s': 'seal', ':b': 'bond' },
      Select: 'COUNT',
    }))).Count ?? 0;
    if (count > 0 && count % 10 === 0) {
      grants.push(await grantHaku({ deviceId, amount: HAKU_REWARDS.zukan_10.amount,
        reason: 'zukan_10', key: `zukan#${deviceId}#${count}`, detail: { count } }));
    }
    const gained = grants.reduce((n, g) => n + (g.granted ? g.amount : 0), 0);
    if (gained === 0) return result;
    return { ...result, body: JSON.stringify({ ...r, haku_gained: gained }) };
  } catch (e) {
    console.error('haku on capture failed', e);
    return result;
  }
}

/**
 * 封印・契約が成立したら、受注中の依頼の進み具合に反映し、進んだ依頼の ID を応答に添える。
 * 依頼の記録に失敗しても、封印・契約そのものは成功として返す。
 */
async function withQuestProgress(
  body: CaptureRequest, computed: boolean, result: APIGatewayProxyResult,
): Promise<APIGatewayProxyResult> {
  if (result.statusCode !== 200) return result;
  const r = JSON.parse(result.body) as Record<string, unknown>;
  const done = r.success === true && (r.sealed === true || r.already_in_zukan === true);
  if (!done) return result;

  const action = (r.actionType === 'bond' || body.actionType === 'bond') ? 'bond' : 'seal';
  const youryoku = typeof r.youryoku === 'number' ? r.youryoku : 1;
  const [advanced, dailyDone] = await Promise.all([
    recordQuestEvent(body.deviceId, { type: 'capture', computed, action, youryoku })
      .catch((e) => { console.error('quest progress failed', e); return [] as string[]; }),
    // 今日のおつとめ（デバッグモードの封印は数えない）
    body.debug ? Promise.resolve([] as string[])
      : recordDailyEvent(body.deviceId, { type: 'capture', computed, youryoku })
        .catch((e) => { console.error('daily progress failed', e); return [] as string[]; }),
  ]);
  if (advanced.length === 0 && dailyDone.length === 0) return result;
  return { ...result, body: JSON.stringify({
    ...r,
    ...(advanced.length ? { quests_advanced: advanced } : {}),
    ...(dailyDone.length ? { daily_done: dailyDone } : {}),
  }) };
}

async function captureFixed(body: CaptureRequest): Promise<APIGatewayProxyResult> {
  const { deviceId, youkaiId, userLat, userLon } = body;
  if (!isValidDeviceId(deviceId) || !youkaiId || !isValidCoord(userLat, userLon)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing fields' }) };
  }

  const yokaiResult = await ddb.send(new GetCommand({
    TableName: YOUKAI_TABLE,
    Key: { yokai_id: youkaiId },
    ProjectionExpression: 'yokai_id, latitude, longitude, youryoku, #rq, rally_key, zatsuyo',
    ExpressionAttributeNames: { '#rq': 'require_qr' },
  }));
  if (!yokaiResult.Item) {
    return { statusCode: 404, headers: HEADERS, body: JSON.stringify({ error: 'Youkai not found' }) };
  }

  const youkai = yokaiResult.Item as Pick<YokaiDBItem, 'yokai_id' | 'latitude' | 'longitude' | 'require_qr' | 'youryoku' | 'rally_key' | 'zatsuyo'>;

  // 解き放つ（妖術師だけ）: 自分が封印・契約した妖怪を「解除済み」にする。妖術・召喚術・百鬼夜行の元になる。
  // 手元の妖怪を放すだけなので距離は問わない。催しの限定妖怪はスタンプ帳が崩れるので放せない
  if (body.actionType === 'release') {
    if (youkai.rally_key) {
      return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'RALLY_YOKAI' }) };
    }
    const prof = await ddb.send(new GetCommand({
      TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'job',
    }));
    if (prof.Item?.job !== 'yojutsushi') {
      return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Yojutsushi only' }) };
    }
    return applyCapture({
      deviceId, youkaiId, youkai, userLat, userLon,
      actionType: 'release', faction: body.faction ?? 'supernatural', job: body.job,
    });
  }

  // 雑妖は翡翠の人魂（計算配置）からだけ迎えられる。座標を持たないので、ここで通すと距離の判定が効かない
  if (youkai.zatsuyo) {
    return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'SPAWN_ONLY' }) };
  }

  // 催しの限定妖怪は、解放・期間・（結びなら）収集の条件を確かめる
  const ev = youkai.rally_key ? EVENT_BY_RALLY[youkai.rally_key] : undefined;
  const isFinale = !!ev && ev.finaleYokaiId === youkaiId;
  if (ev) {
    const pass = await getPass(deviceId, ev.id);
    if (ev.paid && !pass) {
      return { statusCode: 402, headers: HEADERS, body: JSON.stringify({ error: 'PASS_REQUIRED', event_id: ev.id }) };
    }
    if (!isPlayable(ev, await playsAnytime(ev, deviceId, pass))) {
      return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'EVENT_CLOSED', event_id: ev.id }) };
    }
    if (isFinale) {
      const [ids, collected] = await Promise.all([loadEventYokaiIds(ev), loadCollected(deviceId, ev)]);
      if (!finaleUnlocked(ev, ids, collected)) {
        return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'FINALE_LOCKED' }) };
      }
      // 結びの妖怪は会場のどこにでも現れる。会場の範囲内かだけを見る
      if (!insideArea(ev, userLat, userLon)) {
        return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'OUTSIDE_AREA' }) };
      }
    }
  }

  if (!isFinale) {
    const dist = distanceMeters(userLat, userLon, youkai.latitude, youkai.longitude);
    // 座標の無い妖怪は距離が NaN になり、比較をすり抜けるので明示的に弾く
    if (!Number.isFinite(dist) || dist > CAPTURE_RADIUS_M) {
      return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Too far', ...(Number.isFinite(dist) ? { distance: Math.round(dist) } : {}) }) };
    }
  }
  if (youkai.require_qr && body.qrCode !== youkaiId) {
    return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'QR code required' }) };
  }

  return applyCapture({
    deviceId, youkaiId,
    // 結びの妖怪は座標を持たないので、結界判定などには立っている場所を使う
    youkai: isFinale ? { ...youkai, latitude: userLat, longitude: userLon } : youkai,
    userLat, userLon,
    actionType: body.actionType ?? 'seal',
    faction:    body.faction    ?? 'exorcist',
    job:        body.job,
    // ラリーの記録はクライアントの申告でなく、妖怪の記録から付ける
    rallyKey:   youkai.rally_key ?? body.rallyKey,
    debug:      body.debug,
    // 催しの限定妖怪は、会場で待たせないよう1回で封印・契約が成立する
    singleAttempt: !!ev,
    isEvent: !!ev,
  });
}

// ---- 計算配置の捕獲 --------------------------------------------------------

function reject(code: SpawnRejectCode, extra: Record<string, unknown> = {}): APIGatewayProxyResult {
  return { statusCode: REJECT_STATUS[code], headers: HEADERS, body: JSON.stringify({ error: code, code, ...extra }) };
}

/**
 * spawn_id をサーバー側で計算し直して検証し、通ったら固定配置と同じ applyCapture で図鑑に反映する。
 * 二重取りは「ユーザー × spawn_id」の条件付き書き込みで防ぐ。
 */
async function captureComputed(body: CaptureRequest): Promise<APIGatewayProxyResult> {
  const { deviceId } = body;
  const actionType = body.actionType ?? 'seal';
  if (!isValidDeviceId(deviceId)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Missing fields' }) };
  }
  if (actionType !== 'seal' && actionType !== 'bond') {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Unsupported actionType' }) };
  }

  const nowMs = Date.now();
  // /spawns と同じ道の区画で人魂を通路へ寄せ直す
  const parsedId = parseSpawnId(body.spawn_id);
  const [secret, pool, roads] = await Promise.all([
    getSpawnSecret(), getSpawnPool(nowMs), parsedId ? loadRoadTiles([parsedId.geohash]) : new Map(),
  ]);

  // 1〜5: 形式・slot の実在・時間枠・距離・位置精度
  const v = validateComputedCapture(
    secret,
    { spawnId: body.spawn_id, lat: body.lat, lng: body.lng, accuracy: body.accuracy, yokaiId: body.youkaiId },
    pool.tableFor,
    nowMs / 1000,
    makePlacer(roads),
  );
  if (!v.ok) return reject(v.code, v.distance != null ? { distance: Math.round(v.distance) } : {});
  const { spawn } = v;
  const lat = body.lat as number;
  const lng = body.lng as number;

  // 6: 移動速度
  const mv = await checkAndRecordMovement(deviceId, lat, lng, nowMs);
  if (!mv.ok) {
    console.warn(JSON.stringify({
      event: 'SPEED_ANOMALY', deviceId, spawn_id: spawn.spawn_id,
      speed_kmh: Math.round(mv.speedKmh), lat, lng,
    }));
    return reject('SPEED_ANOMALY');
  }

  // 二重取り防止（ユーザー × spawn_id）
  const recordKey = { deviceId, spawn_id: spawn.spawn_id };
  try {
    await ddb.send(new PutCommand({
      TableName: SPAWN_CAPTURES_TABLE,
      Item: {
        ...recordKey,
        yokai_id: spawn.yokai_id,
        captured_at: new Date(nowMs).toISOString(),
        userLat: lat, userLon: lng, accuracy: body.accuracy,
        ttl: Math.floor(nowMs / 1000) + SPAWN_CONFIG.CAPTURE_RECORD_TTL_SECONDS,
      },
      ConditionExpression: 'attribute_not_exists(spawn_id)',
    }));
  } catch (e) {
    if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return reject('ALREADY_CAPTURED');
    throw e;
  }
  const rollback = () => ddb.send(new DeleteCommand({ TableName: SPAWN_CAPTURES_TABLE, Key: recordKey }))
    .catch((e) => console.error('spawn capture rollback failed', e));

  let result: APIGatewayProxyResult;
  try {
    const yRes = await ddb.send(new GetCommand({
      TableName: YOUKAI_TABLE,
      Key: { yokai_id: spawn.yokai_id },
      ProjectionExpression: 'youryoku',
    }));
    if (!yRes.Item) { await rollback(); return reject('INVALID_SPAWN'); }

    result = await applyCapture({
      deviceId,
      youkaiId: spawn.yokai_id,
      youkai: { latitude: spawn.lat, longitude: spawn.lng, youryoku: yRes.Item.youryoku },
      userLat: lat, userLon: lng,
      actionType,
      faction: body.faction ?? 'exorcist',
      job: body.job,
      debug: body.debug,
      singleAttempt: SPAWN_CONFIG.SINGLE_ATTEMPT,
    });
  } catch (e) {
    await rollback();
    throw e;
  }

  const resBody = JSON.parse(result.body) as Record<string, unknown>;
  // 図鑑に既に在る妖怪（封印済み・契約済み）: 計算配置は経験値稼ぎの場なので、
  // 図鑑は変えずに経験値だけ与える（術力は消費しない）
  if (result.statusCode === 409) {
    const gb = await gogyoBonusFor(deviceId, spawn.yokai_id, false);
    const exp = applyGogyoExp(SPAWN_CONFIG.REENCOUNTER_EXP, gb);
    await updatePlayerProfile(deviceId, body.faction ?? 'exorcist', exp, body.job);
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({
      success: true, already_in_zukan: true, exp_gained: exp, gogyo_bonus: gb ?? undefined,
      spawn_id: spawn.spawn_id, youkaiId: spawn.yokai_id,
    })};
  }
  // 術力不足などで図鑑に反映できなかったときは、出現を消費しない
  if (result.statusCode !== 200) {
    await rollback();
    return result;
  }
  return { ...result, body: JSON.stringify({ ...resBody, spawn_id: spawn.spawn_id, youkaiId: spawn.yokai_id }) };
}

// ---- 封印・契約・解放（固定配置・計算配置で共通） ------------------------------

async function applyCapture(ctx: CaptureContext): Promise<APIGatewayProxyResult> {
  const { deviceId, youkaiId, youkai, userLat, userLon, actionType, faction } = ctx;
  const body = { job: ctx.job, rallyKey: ctx.rallyKey, debug: ctx.debug };

  const existingRes = await ddb.send(new GetCommand({ TableName: CAPTURES_TABLE, Key: { deviceId, youkaiId } }));
  const existing    = existingRes.Item;

  // ---- 解放 ----
  if (actionType === 'release') {
    if (!existing || (existing.actionType !== 'seal' && existing.actionType !== 'bond')) {
      return { statusCode: 409, headers: HEADERS, body: JSON.stringify({ error: 'Not captured' }) };
    }
    await ddb.send(new PutCommand({
      TableName: CAPTURES_TABLE,
      Item: { ...existing, actionType: 'release', capturedAt: new Date().toISOString() },
    }));
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ success: true, actionType: 'release' }) };
  }

  // 試し間隔: 途中まで進んだ妖怪は、妖力に応じた間隔を置かないと次を試せない（一回勝負の催し・デバッグは除く）
  if (!ctx.singleAttempt && !body.debug) {
    const waitMs = tryWaitMs(existing);
    if (waitMs > 0) {
      const retryAt = new Date(Date.now() + waitMs).toISOString();
      return { statusCode: 429, headers: HEADERS, body: JSON.stringify({
        error: 'TRY_COOLDOWN', wait_s: Math.ceil(waitMs / 1000), retry_at: retryAt,
      }) };
    }
  }

  // 禍工の穢れ（trials）の中では、封印・契約に要る回数 +1。あわせて穢れの効果をプロフィールに書く
  const zone = await recordMagakuZone(deviceId, userLat, userLon).catch((e) => { console.error('magaku zone failed', e); return null; });
  const magakuPenalty = !ctx.isEvent && zone && debuffOf(zone.state) === 'trials' ? 1 : 0;

  // ---- 契約（bond） — 術力10必要、多段階あり ----
  if (actionType === 'bond') {
    if (existing?.actionType === 'bond') {
      return { statusCode: 409, headers: HEADERS, body: JSON.stringify({ error: 'Already bonded' }) };
    }
    const youryoku  = (youkai.youryoku ?? 1) as number;
    const rankInfo  = YOURYOKU_RANKS[youryoku] ?? YOURYOKU_RANKS[1];
    const required  = (ctx.singleAttempt ? 1 : rankInfo.trials) + magakuPenalty;
    const prevProg  = (existing?.seal_progress as number | undefined) ?? 0;
    const newProg   = prevProg + 1;
    const now       = new Date().toISOString();

    const jutsu = await deductJutsu(deviceId, JUTSU_COST.bond, !!body.debug);
    if (!jutsu.ok) {
      return { statusCode: 402, headers: HEADERS, body: JSON.stringify({
        error: 'Insufficient jutsuriyoku', current: jutsu.current, required: JUTSU_COST.bond, max: jutsu.max,
      })};
    }

    if (newProg < required) {
      const nextAt = ctx.singleAttempt || body.debug ? undefined : nextTryAt(youryoku);
      await ddb.send(new PutCommand({
        TableName: CAPTURES_TABLE,
        Item: {
          deviceId, youkaiId, actionType: 'in_progress', faction,
          seal_progress: newProg, seal_required: required,
          capturedAt: existing?.capturedAt ?? now, lastTriedAt: now,
          ...(nextAt ? { next_try_at: nextAt } : {}),
          userLat, userLon,
          ...(body.rallyKey ? { rally_key: body.rallyKey } : {}),
        },
      }));
      return { statusCode: 200, headers: HEADERS, body: JSON.stringify({
        success: true, sealed: false, progress: newProg, required, youryoku, next_try_at: nextAt, rank_name: rankInfo.name,
        jutsuriyoku: jutsu.current, jutsuriyoku_max: jutsu.max,
      })};
    }

    const bondItem: Record<string, unknown> = {
      deviceId, youkaiId, actionType: 'bond', faction,
      capturedAt: now, userLat, userLon,
      seal_progress: required, seal_required: required,
    };
    if (body.rallyKey) bondItem.rally_key = body.rallyKey;
    await ddb.send(new PutCommand({ TableName: CAPTURES_TABLE, Item: bondItem }));
    const gb = await gogyoBonusFor(deviceId, youkaiId, !!ctx.isEvent);
    const exp = applyGogyoExp(rankInfo.exp, gb);
    updatePlayerProfile(deviceId, faction, exp, body.job).catch(e => console.error('profile update failed', e));
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({
      success: true, sealed: true, actionType: 'bond', youryoku,
      rank_name: rankInfo.name, exp_gained: exp, gogyo_bonus: gb ?? undefined,
      jutsuriyoku: jutsu.current, jutsuriyoku_max: jutsu.max,
    })};
  }

  // ---- 封印（seal） — 術力消費なし ----
  if (existing?.actionType === 'seal' || existing?.actionType === 'bond') {
    return { statusCode: 409, headers: HEADERS, body: JSON.stringify({ error: 'Already captured' }) };
  }

  const youryoku  = (youkai.youryoku ?? 1) as number;
  const rankInfo  = YOURYOKU_RANKS[youryoku] ?? YOURYOKU_RANKS[1];
  const prevProg  = (existing?.seal_progress as number | undefined) ?? 0;
  const now       = new Date().toISOString();

  // 結界ボーナス・荒魂チェックを並列取得
  const [barriersRes, playerRes, aragamiRes] = await Promise.all([
    ddb.send(new QueryCommand({
      TableName: KEKKAI_BARRIERS_TABLE,
      KeyConditionExpression: 'deviceId = :d',
      ExpressionAttributeValues: { ':d': deviceId },
      ProjectionExpression: 'lats, lons, expires_at',
    })),
    ddb.send(new GetCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      ProjectionExpression: '#r, omikuji_chukichi_until, #j, gogyo, yamabushi_traversal_bonus, prayer_mod, prayer_mod_until, takusen_youkai_id, takusen_expires_at, takusen_lat, takusen_lon',
      ExpressionAttributeNames: { '#r': 'rank', '#j': 'job' },
    })),
    ddb.send(new GetCommand({
      TableName: ARAGAMI_TABLE,
      Key: { youkaiId },
      ProjectionExpression: 'youryoku, expires_at',
    })),
  ]);

  const barriers              = (barriersRes.Items ?? []) as Array<{ lats: number[]; lons: number[]; expires_at: string }>;
  const playerRank            = (playerRes.Item?.rank as string | undefined) ?? 'C';
  const playerJob             = (playerRes.Item?.job as string | undefined) ?? '';
  const yamabushiBonus        = playerJob === 'yamabushi'
    ? ((playerRes.Item?.yamabushi_traversal_bonus as number | undefined) ?? 0)
    : 0;
  const aragamiItem = aragamiRes.Item;
  const isAragami   = !!(aragamiItem && (aragamiItem.expires_at as string) > now);
  const aragamiYouryoku = isAragami ? (aragamiItem!.youryoku as number) : 0;

  // 和魂印ボーナス: 神子が鎮魂術を使った妖怪は封印試行回数-1
  const nigitamaBonus = !!(existing?.nigitama_at);

  // 中吉ボーナス: おみくじ中吉が有効期間内なら試行回数-1
  const chukichiUntil = playerRes.Item?.omikuji_chukichi_until as string | undefined;
  const chukichiBonus = !!(chukichiUntil && chukichiUntil > now);

  // 祈祷師の祈り効果: 払い手-1 / 招き手+1
  const prayerMod      = (playerRes.Item?.prayer_mod      as number | undefined) ?? 0;
  const prayerModUntil = (playerRes.Item?.prayer_mod_until as string | undefined) ?? '';
  const prayerBonus    = (prayerModUntil > now) ? prayerMod : 0;

  // 託宣ボーナス: 指定された妖怪のみ-2
  const takusenYoukaiId  = (playerRes.Item?.takusen_youkai_id  as string | undefined) ?? '';
  const takusenExpiresAt = (playerRes.Item?.takusen_expires_at as string | undefined) ?? '';
  const takusenBonus     = (takusenYoukaiId === youkaiId && takusenExpiresAt > now) ? 2 : 0;

  // 結界ボーナス判定
  // 荒魂化された妖怪が結界内にいる場合は結界無効（ただし陰陽師ランクが妖力より高ければ有効）
  const insideBarrier = isInsideAnyBarrier(youkai.latitude, youkai.longitude, barriers);
  const kekkaiBonus = insideBarrier && (!isAragami || rankBeatsYouryoku(playerRank, aragamiYouryoku));

  // 荒魂デバフ: 封印試行回数+1
  const aragamiPenalty = isAragami ? 1 : 0;
  const required = magakuPenalty + (ctx.singleAttempt ? 1 : Math.max(1,
    rankInfo.trials
    - (kekkaiBonus   ? 1 : 0)
    - (nigitamaBonus ? 1 : 0)
    - (chukichiBonus ? 1 : 0)
    - yamabushiBonus
    - takusenBonus     // 託宣: 指定妖怪-2
    + prayerBonus      // 祈り: 払い手-1 / 招き手+1
    + aragamiPenalty
  ));

  const newProg = prevProg + 1;

  if (newProg < required) {
    const nextAt = ctx.singleAttempt || body.debug ? undefined : nextTryAt(youryoku);
    await ddb.send(new PutCommand({
      TableName: CAPTURES_TABLE,
      Item: {
        deviceId, youkaiId, actionType: 'in_progress', faction,
        seal_progress: newProg, seal_required: required,
        capturedAt: existing?.capturedAt ?? now, lastTriedAt: now,
        ...(nextAt ? { next_try_at: nextAt } : {}),
        userLat, userLon,
        ...(body.rallyKey ? { rally_key: body.rallyKey } : {}),
      },
    }));
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({
      success: true, sealed: false, progress: newProg, required, youryoku, next_try_at: nextAt,
      rank_name: rankInfo.name,
      kekkai_bonus: kekkaiBonus, nigitama_bonus: nigitamaBonus,
      chukichi_bonus: chukichiBonus, aragami_debuff: isAragami,
      yamabushi_bonus: yamabushiBonus > 0 ? yamabushiBonus : undefined,
      prayer_bonus: prayerBonus !== 0 ? prayerBonus : undefined,
      takusen_bonus: takusenBonus > 0 ? takusenBonus : undefined,
    })};
  }

  // 封印完了 — 和魂印をクリア
  const sealItem: Record<string, unknown> = {
    deviceId, youkaiId, actionType: 'seal', faction,
    capturedAt: now, userLat, userLon,
    seal_progress: required, seal_required: required,
  };
  if (body.rallyKey) sealItem.rally_key = body.rallyKey;

  await ddb.send(new PutCommand({ TableName: CAPTURES_TABLE, Item: sealItem }));
  // 魂の気の相性で経験値を上乗せ（催しの限定妖怪には効かせない）
  const gb = ctx.isEvent ? null : gogyoBonus(playerRes.Item?.gogyo, YOKAI_GOGYO[youkaiId], playerJob || body.job);
  const sealExp = applyGogyoExp(rankInfo.exp, gb);
  updatePlayerProfile(deviceId, faction, sealExp, body.job).catch(e => console.error('profile update failed', e));

  // 呪い判定: 払い手が呪われた妖怪を封印した場合
  let curseApplied = false;
  if (faction === 'exorcist') {
    const noroiRes = await ddb.send(new GetCommand({
      TableName: NOROI_CURSES_TABLE,
      Key: { youkai_id: youkaiId },
      ProjectionExpression: 'expires_at',
    }));
    if (noroiRes.Item && (noroiRes.Item.expires_at as string) > now) {
      const curseUntil = new Date(Date.now() + NOROI_EFFECT_HOURS * 3600 * 1000).toISOString();
      await ddb.send(new UpdateCommand({
        TableName: PLAYER_PROFILE_TABLE,
        Key: { deviceId },
        UpdateExpression: 'SET curse_expires_at = :c',
        ExpressionAttributeValues: { ':c': curseUntil },
      }));
      curseApplied = true;
    }
  }

  return { statusCode: 200, headers: HEADERS, body: JSON.stringify({
    success: true, sealed: true, progress: required, required, youryoku,
    rank_name: rankInfo.name, exp_gained: sealExp, gogyo_bonus: gb ?? undefined,
    kekkai_bonus: kekkaiBonus, nigitama_bonus: nigitamaBonus,
    chukichi_bonus: chukichiBonus, aragami_debuff: isAragami,
    yamabushi_bonus: yamabushiBonus > 0 ? yamabushiBonus : undefined,
    curse_applied: curseApplied || undefined,
  })};
};

/** 魂の気の相性による経験値の上乗せ。プロフィールの気と職業を読む。催しの限定妖怪には効かせない */
async function gogyoBonusFor(deviceId: string, youkaiId: string, isEvent: boolean): Promise<GogyoBonus | null> {
  const yg = YOKAI_GOGYO[youkaiId];
  if (isEvent || !yg) return null;
  const r = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
    ProjectionExpression: 'gogyo, #j', ExpressionAttributeNames: { '#j': 'job' },
  })).catch((e) => { console.error('gogyo read failed', e); return null; });
  return gogyoBonus(r?.Item?.gogyo, yg, r?.Item?.job as string | undefined);
}

async function updatePlayerProfile(deviceId: string, faction: Faction, expGain: number, jobOverride?: string) {
  const job = jobOverride ?? (faction === 'supernatural' ? 'jujutsushi' : 'onmyoji');
  const res = await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression:
      'SET #faction = if_not_exists(#faction, :f), #job = if_not_exists(#job, :j),' +
      ' updated_at = :now,' +
      ' jutsuriyoku = if_not_exists(jutsuriyoku, :jmax),' +
      ' jutsu_updated_at = if_not_exists(jutsu_updated_at, :now)' +
      ' ADD exp :gain',
    ExpressionAttributeNames: { '#faction': 'faction', '#job': 'job' },
    ExpressionAttributeValues: { ':f': faction, ':j': job, ':now': new Date().toISOString(), ':gain': expGain, ':jmax': 100 },
    ReturnValues: 'ALL_NEW',
  }));
  const newExp  = (res.Attributes?.exp as number) ?? 0;
  const newRank = computeRank(newExp);
  if (newRank !== res.Attributes?.rank) {
    await ddb.send(new UpdateCommand({
      TableName: PLAYER_PROFILE_TABLE,
      Key: { deviceId },
      UpdateExpression: 'SET #rank = :r',
      ExpressionAttributeNames: { '#rank': 'rank' },
      ExpressionAttributeValues: { ':r': newRank },
    }));
  }
}

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
