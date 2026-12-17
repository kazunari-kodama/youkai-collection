/**
 * 魄（ハク）— 妖怪屋のゲーム内のお金の財布（docs/haku.md）。
 *
 * 財布はアカウント（Cognito の sub）ごとに1つ。テーブル youkai-haku（pk + sk）に次の行を置く:
 *   pk=sub#<sub>            sk=wallet                       paid（有償の残高）, free（無償の残高）, updated_at
 *   pk=sub#<sub>            sk=tx#<ISO時刻>#<乱数>          取引の記録（kind, paid_delta, free_delta, source, reason, ...）
 *   pk=grant#<冪等キー>     sk=-                            同じ付与を二度しないための記録
 *   pk=daily#<持ち主>#<日付> sk=<reason>                     上限つきの付与の、その日の合計（ttl で消える）
 *
 * ログインしていない（アカウント連携していない）記録で手に入れた魄は、プレイヤー記録の
 * haku_pending に溜めておき（上限 PENDING_MAX）、連携のときに財布へ移す（movePendingHaku）。
 *
 * 付与は失敗してもゲームの本筋（封印・依頼の報告など）を止めない。呼び出し側は結果を見るだけでよい。
 */
import crypto from 'node:crypto';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from './dynamodb';

export const HAKU_TABLE = process.env.HAKU_TABLE ?? '';
const LINKS_TABLE = process.env.ACCOUNT_LINKS_TABLE ?? '';

/** 端末の記録に溜めておける上限（ログインを促すため。docs/haku.md §5） */
export const PENDING_MAX = 1000;
/** 上限つき付与の記録を残す日数 */
const DAILY_TTL_DAYS = 3;

/** 付与の理由と額・1日の上限（docs/haku.md §4） */
export const HAKU_REWARDS = {
  capture:       { amount: 5,   dailyCap: 100 },  // 封印・縁結び 1回5魄、1日20回分
  first_yokai:   { amount: 20 },                  // 初めて迎えた妖怪
  zukan_10:      { amount: 100 },                 // 図鑑の節目（10体ごと）
  quest:         { amount: 0 },                   // 依頼ごとに定める（questHaku）
  daily:         { amount: 0 },                   // 今日のおつとめ（lib/quests/daily.ts の rewards.haku）
  magaku:        { amount: 0 },                   // 禍工の討伐に加わった（magakuHaku・削った分に応じて 10〜100）
  kekkai_stone:  { amount: 10,  dailyCap: 50 },   // 結界石を置く 1回10魄、1日5回分
  errand:        { amount: 0 },                   // 使いから帰った（errandHaku・まれに 10〜30）
  walk:          { amount: 5,   dailyCap: 30 },   // 歩いた距離 1kmごとに5魄、1日30魄まで
  signup:        { amount: 100 },                 // アカウントを作った（最初の連携）
  feedback:      { amount: 20,  dailyCap: 20 },   // 不具合・感想を送った（βの間・1日1回）
  checkin:       { amount: 300 },                 // 逢魔ヶ関：催しの当日にチェックインした（/internal/haku/grant）
  survey:        { amount: 50 },                  // 逢魔ヶ関：催しのアンケートに答えた（/internal/haku/grant）
} as const;
export type HakuReason = keyof typeof HAKU_REWARDS | 'link_pending';

/** 禍工の討伐：削った穢れ値に応じて 10〜100 魄（1削り10魄） */
export function magakuHaku(damage: number): number {
  return Math.min(100, Math.max(10, Math.floor(damage) * 10));
}

/** 使いの帰り：ERRAND_HAKU_CHANCE の確率で 10〜30 魄（10刻み）。外れは 0 */
export const ERRAND_HAKU_CHANCE = 0.3;
export function errandHaku(rand: () => number = Math.random): number {
  if (rand() >= ERRAND_HAKU_CHANCE) return 0;
  return 10 * (1 + Math.floor(rand() * 3));
}

/** 歩いた距離：before→after で新しく越えた km の番号（1km目=1）。1回の記録で増えるのは高々 1 つ */
export function walkKmCrossed(beforeM: number, afterM: number): number[] {
  const out: number[] = [];
  for (let k = Math.floor(beforeM / 1000) + 1; k <= Math.floor(afterM / 1000); k++) out.push(k);
  return out;
}

/** 依頼の魄。定義に rewards.haku があればそれ、無ければ経験値から 50〜300 魄 */
export function questHaku(rewards: { exp: number; haku?: number }): number {
  if (typeof rewards.haku === 'number') return Math.max(0, Math.floor(rewards.haku));
  return Math.min(300, Math.max(50, Math.round(rewards.exp / 10) * 10));
}

/** 日本時間の日付（YYYY-MM-DD）。1日の上限はこの日付で区切る */
export function jstDate(nowMs: number): string {
  return new Date(nowMs + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export interface GrantInput {
  /** ゲームの記録（端末ID＝プレイヤーID）。sub が無ければ、連携先のアカウントを引く */
  deviceId: string;
  /** 分かっていれば渡す（逢魔ヶ関などからの付与） */
  sub?: string;
  amount: number;
  reason: HakuReason;
  /** 同じ付与を二度しないためのキー（例 `cap#<deviceId>#<youkaiId>`） */
  key: string;
  /** 1日の上限（同じ reason の合計） */
  dailyCap?: number;
  /** 取引の記録に残す補足 */
  detail?: Record<string, string | number>;
  /** デバッグモードの操作。魄は付けない（docs/haku.md §7） */
  debug?: boolean;
  nowMs?: number;
}

export type GrantResult =
  | { granted: true; amount: number; to: 'wallet' | 'pending' }
  | { granted: false; why: 'debug' | 'zero' | 'duplicate' | 'daily_cap' | 'pending_cap' | 'error' };

/** その記録が結びついているアカウント（無ければ undefined） */
export async function ownerSubOf(deviceId: string): Promise<string | undefined> {
  if (!LINKS_TABLE) return undefined;
  const r = await ddb.send(new GetCommand({ TableName: LINKS_TABLE, Key: { pk: `player#${deviceId}` } }));
  return r.Item?.sub as string | undefined;
}

/** 取引の記録の行 */
function txItem(sub: string, nowMs: number, fields: Record<string, unknown>) {
  const at = new Date(nowMs).toISOString();
  return {
    pk: `sub#${sub}`,
    sk: `tx#${at}#${crypto.randomBytes(4).toString('hex')}`,
    at,
    ...fields,
  };
}

/** 無償の魄を付ける。連携済みの記録ならアカウントの財布へ、そうでなければ記録に溜める */
export async function grantHaku(input: GrantInput): Promise<GrantResult> {
  const amount = Math.floor(input.amount);
  if (input.debug) return { granted: false, why: 'debug' };
  if (!(amount > 0)) return { granted: false, why: 'zero' };
  if (!HAKU_TABLE) { console.error('HAKU_TABLE is not set'); return { granted: false, why: 'error' }; }
  const nowMs = input.nowMs ?? Date.now();

  try {
    const sub = input.sub ?? await ownerSubOf(input.deviceId);
    const owner = sub ? `sub#${sub}` : `player#${input.deviceId}`;
    const items: Record<string, unknown>[] = [];
    const roles: string[] = []; // 取り消しの理由を見分けるため、各行の役割を控える

    items.push({ Put: {
      TableName: HAKU_TABLE,
      Item: { pk: `grant#${input.key}`, sk: '-', owner, amount, reason: input.reason, at: new Date(nowMs).toISOString(),
        ttl: Math.floor(nowMs / 1000) + 400 * 86400 },
      ConditionExpression: 'attribute_not_exists(pk)',
    } });
    roles.push('duplicate');

    if (input.dailyCap) {
      items.push({ Update: {
        TableName: HAKU_TABLE,
        Key: { pk: `daily#${owner}#${jstDate(nowMs)}`, sk: input.reason },
        UpdateExpression: 'ADD #t :a SET #ttl = :ttl',
        ConditionExpression: 'attribute_not_exists(#t) OR #t <= :lim',
        ExpressionAttributeNames: { '#t': 'total', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':a': amount, ':lim': input.dailyCap - amount, ':ttl': Math.floor(nowMs / 1000) + DAILY_TTL_DAYS * 86400 },
      } });
      roles.push('daily_cap');
    }

    if (sub) {
      items.push({ Update: {
        TableName: HAKU_TABLE,
        Key: { pk: `sub#${sub}`, sk: 'wallet' },
        UpdateExpression: 'ADD #f :a SET updated_at = :now',
        ExpressionAttributeNames: { '#f': 'free' },
        ExpressionAttributeValues: { ':a': amount, ':now': new Date(nowMs).toISOString() },
      } });
      roles.push('wallet');
      items.push({ Put: {
        TableName: HAKU_TABLE,
        Item: txItem(sub, nowMs, { kind: 'earn', paid_delta: 0, free_delta: amount, source: 'collection',
          reason: input.reason, player_id: input.deviceId, ...(input.detail ?? {}) }),
      } });
      roles.push('tx');
    } else {
      items.push({ Update: {
        TableName: PLAYER_PROFILE_TABLE,
        Key: { deviceId: input.deviceId },
        UpdateExpression: 'ADD haku_pending :a',
        ConditionExpression: 'attribute_not_exists(haku_pending) OR haku_pending <= :lim',
        ExpressionAttributeValues: { ':a': amount, ':lim': PENDING_MAX - amount },
      } });
      roles.push('pending_cap');
    }

    await ddb.send(new TransactWriteCommand({ TransactItems: items as never }));
    console.info('HAKU_GRANT', JSON.stringify({
      to: sub ? 'wallet' : 'pending', sub: sub ?? null, player_id: input.deviceId, amount, reason: input.reason, key: input.key,
    }));
    return { granted: true, amount, to: sub ? 'wallet' : 'pending' };
  } catch (e) {
    const why = cancelReason(e, input);
    if (why) return { granted: false, why };
    console.error('haku grant failed', input.reason, input.key, e);
    return { granted: false, why: 'error' };
  }
}

/** トランザクションが条件で止まったとき、どの条件かを返す */
function cancelReason(e: unknown, input: GrantInput): 'duplicate' | 'daily_cap' | 'pending_cap' | undefined {
  const err = e as { name?: string; CancellationReasons?: { Code?: string }[] };
  if (err.name !== 'TransactionCanceledException') return undefined;
  const reasons = err.CancellationReasons ?? [];
  // 並びは grantHaku で積んだ順: grant# → (daily#) → wallet/pending
  const order: ('duplicate' | 'daily_cap' | 'pending_cap')[] = ['duplicate'];
  if (input.dailyCap) order.push('daily_cap');
  order.push('pending_cap');
  for (let i = 0; i < reasons.length && i < order.length; i++) {
    if (reasons[i]?.Code === 'ConditionalCheckFailed') return order[i];
  }
  return undefined; // 競合など条件以外の取り消しは、ただの失敗として扱う
}

/**
 * アカウント連携のとき、記録に溜めた魄をアカウントの財布へ移す（無償の魄として）。
 * 移した額を返す。溜めていなければ 0。
 */
export async function movePendingHaku(deviceId: string, sub: string, nowMs = Date.now()): Promise<number> {
  if (!HAKU_TABLE) return 0;
  const r = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'haku_pending',
  }));
  const n = Number(r.Item?.haku_pending ?? 0);
  if (!(n > 0)) return 0;
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: [
      { Update: {
        TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
        UpdateExpression: 'SET haku_pending = :z',
        // 読んだあとに増えていたら、やり直してもらう（二重に移さない）
        ConditionExpression: 'haku_pending = :n',
        ExpressionAttributeValues: { ':z': 0, ':n': n },
      } },
      { Update: {
        TableName: HAKU_TABLE, Key: { pk: `sub#${sub}`, sk: 'wallet' },
        UpdateExpression: 'ADD #f :a SET updated_at = :now',
        ExpressionAttributeNames: { '#f': 'free' },
        ExpressionAttributeValues: { ':a': n, ':now': new Date(nowMs).toISOString() },
      } },
      { Put: {
        TableName: HAKU_TABLE,
        Item: txItem(sub, nowMs, { kind: 'earn', paid_delta: 0, free_delta: n, source: 'collection', reason: 'link_pending', player_id: deviceId }),
      } },
    ] }));
    console.info('HAKU_GRANT', JSON.stringify({ to: 'wallet', sub, player_id: deviceId, amount: n, reason: 'link_pending' }));
    return n;
  } catch (e) {
    console.error('haku pending move failed', deviceId, e);
    return 0;
  }
}
