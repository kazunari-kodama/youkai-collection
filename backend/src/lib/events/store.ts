/**
 * 催しの読み書き。
 *  - youkai-event-passes : 解放済みの端末（deviceId × event_id）。立ち寄った所（visited）も持つ
 *  - youkai-event-codes  : 引換コード（code）。受付で売る「販売コード」と、決済のたびに発行する「復元コード」
 */
import { randomBytes } from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, YOUKAI_TABLE, CAPTURES_TABLE, scanAll } from '../dynamodb';
import { getParam } from '../ssm';
import { EVENT_BY_ID, type EventDef } from '../../config/events';
import { generateCode, isTester, type EventProgress } from './logic';

export const EVENT_PASSES_TABLE = process.env.EVENT_PASSES_TABLE!;
export const EVENT_CODES_TABLE  = process.env.EVENT_CODES_TABLE!;

/** 1つのコードで端末を移せる回数（機種変更・ブラウザの変更に備える。使い回しは防ぐ） */
export const MAX_TRANSFERS = 3;

export interface PassItem {
  deviceId:    string;
  event_id:    string;
  source:      'stripe' | 'code' | 'tester';
  code?:       string;
  granted_at:  string;
  stripe_session?: string;
  visited?:    Set<string>;
}

interface CodeItem {
  code:         string;
  event_id:     string;
  kind:         'sale' | 'purchase';
  device_id?:   string;
  redeemed_at?: string;
  transfers?:   number;
}

const isCondFail = (e: unknown) => (e as { name?: string }).name === 'ConditionalCheckFailedException';

// ---- テスト端末（SSM の StringList。無ければ空） ----------------------------

const testersCache = new Map<string, { at: number; ids: string[] }>();

export async function loadTesters(def: EventDef): Promise<string[]> {
  if (!def.testersParam) return [];
  const hit = testersCache.get(def.testersParam);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.ids;
  let ids: string[] = [];
  try {
    ids = (await getParam(def.testersParam)).split(',').map((s) => s.trim()).filter(Boolean);
  } catch {
    ids = [];
  }
  testersCache.set(def.testersParam, { at: Date.now(), ids });
  return ids;
}

export async function deviceIsTester(def: EventDef, deviceId: string): Promise<boolean> {
  return isTester(await loadTesters(def), deviceId);
}

// ---- 限定妖怪の一覧（kodama_db を rally_key で引く。5分キャッシュ） ------------

const yokaiCache = new Map<string, { at: number; ids: string[] }>();

export async function loadEventYokaiIds(def: EventDef): Promise<string[]> {
  const hit = yokaiCache.get(def.rallyKey);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.ids;
  const items = await scanAll<{ yokai_id: string }>({
    TableName: YOUKAI_TABLE,
    FilterExpression: 'rally_key = :k',
    ExpressionAttributeValues: { ':k': def.rallyKey },
    ProjectionExpression: 'yokai_id',
  });
  const ids = items.map((i) => i.yokai_id).sort();
  yokaiCache.set(def.rallyKey, { at: Date.now(), ids });
  return ids;
}

// ---- 解放 -------------------------------------------------------------------

export async function loadPasses(deviceId: string): Promise<Map<string, PassItem>> {
  const res = await ddb.send(new QueryCommand({
    TableName: EVENT_PASSES_TABLE,
    KeyConditionExpression: 'deviceId = :d',
    ExpressionAttributeValues: { ':d': deviceId },
  }));
  const map = new Map<string, PassItem>();
  for (const it of (res.Items ?? []) as PassItem[]) map.set(it.event_id, it);
  return map;
}

export async function getPass(deviceId: string, eventId: string): Promise<PassItem | undefined> {
  const res = await ddb.send(new GetCommand({ TableName: EVENT_PASSES_TABLE, Key: { deviceId, event_id: eventId } }));
  return res.Item as PassItem | undefined;
}

/** 解放する。すでに解放済みなら何もしない（再送に対して冪等） */
async function putPass(item: Omit<PassItem, 'visited'>): Promise<void> {
  try {
    await ddb.send(new PutCommand({
      TableName: EVENT_PASSES_TABLE,
      Item: item,
      ConditionExpression: 'attribute_not_exists(event_id)',
    }));
  } catch (e) {
    if (!isCondFail(e)) throw e;
  }
}

/**
 * Stripe の決済完了で解放する。あわせて、別の端末に移すための「復元コード」を発行する。
 * Webhook の再送で二重に発行しないよう、解放済みなら何もしない。
 */
export async function grantPurchase(deviceId: string, eventId: string, sessionId: string): Promise<void> {
  if (await getPass(deviceId, eventId)) return;
  const code = await createCode(eventId, 'purchase', deviceId);
  await putPass({
    deviceId, event_id: eventId, source: 'stripe', code,
    granted_at: new Date().toISOString(), stripe_session: sessionId,
  });
}

/** コードを1つ発行して保存する。衝突したら作り直す */
export async function createCode(eventId: string, kind: CodeItem['kind'], deviceId?: string): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const code = generateCode((n) => randomBytes(n));
    const now = new Date().toISOString();
    try {
      await ddb.send(new PutCommand({
        TableName: EVENT_CODES_TABLE,
        Item: {
          code, event_id: eventId, kind, created_at: now, transfers: 0,
          ...(deviceId ? { device_id: deviceId, redeemed_at: now } : {}),
        },
        ConditionExpression: 'attribute_not_exists(code)',
      }));
      return code;
    } catch (e) {
      if (!isCondFail(e)) throw e;
    }
  }
  throw new Error('code generation collided 5 times');
}

export type RedeemResult =
  | { ok: true; eventId: string; transferred: boolean }
  | { ok: false; error: 'NOT_FOUND' | 'CLOSED' | 'TRANSFER_LIMIT' | 'RETRY' };

/**
 * 引換コードで解放する。
 *  - 未使用のコード … この端末に結びつけて解放
 *  - この端末で使用済み … そのまま成功（解放が欠けていれば補う）
 *  - 別の端末で使用済み … 端末を移す（前の端末の解放は外す。回数に上限あり）
 */
export async function redeemCode(
  deviceId: string, code: string, canRedeem: (def: EventDef) => Promise<boolean>,
): Promise<RedeemResult> {
  const res = await ddb.send(new GetCommand({ TableName: EVENT_CODES_TABLE, Key: { code } }));
  const item = res.Item as CodeItem | undefined;
  const def = item ? EVENT_BY_ID[item.event_id] : undefined;
  if (!item || !def) return { ok: false, error: 'NOT_FOUND' };
  if (!(await canRedeem(def))) return { ok: false, error: 'CLOSED' };

  const now = new Date().toISOString();
  const pass = { deviceId, event_id: def.id, source: 'code' as const, code, granted_at: now };

  if (!item.device_id) {
    try {
      await ddb.send(new UpdateCommand({
        TableName: EVENT_CODES_TABLE,
        Key: { code },
        UpdateExpression: 'SET device_id = :d, redeemed_at = :now',
        ConditionExpression: 'attribute_not_exists(device_id)',
        ExpressionAttributeValues: { ':d': deviceId, ':now': now },
      }));
    } catch (e) {
      if (isCondFail(e)) return { ok: false, error: 'RETRY' };
      throw e;
    }
    await putPass(pass);
    return { ok: true, eventId: def.id, transferred: false };
  }

  if (item.device_id === deviceId) {
    await putPass({ ...pass, source: item.kind === 'purchase' ? 'stripe' : 'code' });
    return { ok: true, eventId: def.id, transferred: false };
  }

  if ((item.transfers ?? 0) >= MAX_TRANSFERS) return { ok: false, error: 'TRANSFER_LIMIT' };
  const prev = item.device_id;
  try {
    await ddb.send(new UpdateCommand({
      TableName: EVENT_CODES_TABLE,
      Key: { code },
      UpdateExpression: 'SET device_id = :d, redeemed_at = :now ADD transfers :one',
      ConditionExpression: 'device_id = :prev',
      ExpressionAttributeValues: { ':d': deviceId, ':now': now, ':one': 1, ':prev': prev },
    }));
  } catch (e) {
    if (isCondFail(e)) return { ok: false, error: 'RETRY' };
    throw e;
  }
  // 前の端末の解放は、同じコードによるものだけ外す
  await ddb.send(new DeleteCommand({
    TableName: EVENT_PASSES_TABLE,
    Key: { deviceId: prev, event_id: def.id },
    ConditionExpression: 'code = :c',
    ExpressionAttributeValues: { ':c': code },
  })).catch((e) => { if (!isCondFail(e)) throw e; });
  await putPass({ ...pass, source: item.kind === 'purchase' ? 'stripe' : 'code' });
  return { ok: true, eventId: def.id, transferred: true };
}

/** 立ち寄りを記録する。初めての立ち寄りなら true */
export async function addVisited(deviceId: string, eventId: string, spotId: string): Promise<boolean> {
  const res = await ddb.send(new UpdateCommand({
    TableName: EVENT_PASSES_TABLE,
    Key: { deviceId, event_id: eventId },
    UpdateExpression: 'ADD visited :s',
    ConditionExpression: 'attribute_exists(event_id)',
    ExpressionAttributeValues: { ':s': new Set([spotId]) },
    ReturnValues: 'UPDATED_OLD',
  }));
  const before = res.Attributes?.visited as Set<string> | undefined;
  return !before?.has(spotId);
}

// ---- 進み具合 ---------------------------------------------------------------

/** 集めた限定妖怪（封印・契約が成立したもの）。rally_key は捕獲時にサーバーが妖怪の記録から付ける */
export async function loadCollected(deviceId: string, def: EventDef): Promise<string[]> {
  const res = await ddb.send(new QueryCommand({
    TableName: CAPTURES_TABLE,
    KeyConditionExpression: 'deviceId = :d',
    FilterExpression: 'rally_key = :k AND (actionType = :seal OR actionType = :bond)',
    ExpressionAttributeValues: { ':d': deviceId, ':k': def.rallyKey, ':seal': 'seal', ':bond': 'bond' },
    ProjectionExpression: 'youkaiId',
  }));
  return (res.Items ?? []).map((i) => i.youkaiId as string);
}

export async function loadEventProgress(deviceId: string, def: EventDef, pass: PassItem | undefined): Promise<EventProgress> {
  if (!pass) return { owned: false, visited: [], collected: [], total: 0 };
  const [collected, ids] = await Promise.all([loadCollected(deviceId, def), loadEventYokaiIds(def)]);
  return {
    owned: true,
    visited: [...(pass.visited ?? [])],
    collected,
    total: ids.filter((id) => id !== def.finaleYokaiId).length,
  };
}
