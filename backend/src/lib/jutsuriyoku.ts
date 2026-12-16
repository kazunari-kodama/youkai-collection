import { UpdateCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from './dynamodb';
import {
  JUTSU_BASE_MAX,
  JUTSU_PER_RANK,
  JUTSU_RECOVERY_PER_MIN,
  JUTSU_RECOVERY_PER_50M,
  RANK_JUTSU_MAX,
} from '../types/skill';
import { activeDebuff } from './magaku';

// 本番では debug を許可しない（術力消費スキップの不正利用を防止）。
// ローカル開発時のみ ALLOW_DEBUG=true を設定する。
const ALLOW_DEBUG = process.env.ALLOW_DEBUG === 'true';

export interface JutsuProfile {
  jutsuriyoku: number;
  jutsuriyoku_max: number;
  jutsu_updated_at: string;
  distance_walked_m: number;
  distance_at_last_jutsu_update: number;
  rank: string;
  job?: string;
  /** 禍工の穢れ（lib/magaku.ts が位置を受け取ったときに書く） */
  magaku_debuff?: string;
  magaku_until?: string;
}

/** ランクから術力最大値を返す */
export function maxJutsu(rank: string): number {
  return RANK_JUTSU_MAX[rank] ?? JUTSU_BASE_MAX;
}

/** 保存値と現在時刻・距離から術力現在値を計算 */
export function calcCurrentJutsu(profile: Partial<JutsuProfile>): number {
  const max      = maxJutsu(profile.rank ?? 'C');
  // jutsuriyoku が未設定（初回）は満タン扱い
  const stored   = profile.jutsuriyoku !== undefined ? profile.jutsuriyoku : max;
  const lastAt   = profile.jutsu_updated_at ? new Date(profile.jutsu_updated_at).getTime() : Date.now();
  const distNow  = profile.distance_walked_m ?? 0;
  const distLast = profile.distance_at_last_jutsu_update ?? distNow;

  // 禍工の穢れ（regen）の中では回復が半分
  const multiplier    = (profile.job === 'yamabushi' ? 1.5 : 1) * (activeDebuff(profile) === 'regen' ? 0.5 : 1);
  const elapsedMin    = (Date.now() - lastAt) / 60_000;
  const distSince     = Math.max(0, distNow - distLast);
  const timeRecovery  = Math.floor(elapsedMin * JUTSU_RECOVERY_PER_MIN * multiplier);
  const distRecovery  = Math.floor((distSince / 50) * JUTSU_RECOVERY_PER_50M * multiplier);

  return Math.min(max, stored + timeRecovery + distRecovery);
}

/** 術力を current に更新してコストを引き、DynamoDB に保存する。
 *  足りなければ false を返す（引かない）。debug=true のとき消費をスキップ。 */
export async function deductJutsu(
  deviceId: string,
  cost: number,
  debug = false,
): Promise<{ ok: boolean; current: number; max: number; curse_triggered?: boolean }> {
  const res = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
  }));
  const profile = (res.Item ?? {}) as Partial<JutsuProfile> & { curse_expires_at?: string };
  const current = calcCurrentJutsu(profile);
  const max     = maxJutsu(profile.rank ?? 'C');

  if (debug && ALLOW_DEBUG) return { ok: true, current, max };

  // 禍工の穢れ（cost）の中では、術に使う術力が 1.5 倍
  if (cost > 0 && activeDebuff(profile) === 'cost') cost = Math.ceil(cost * 1.5);

  if (current < cost) return { ok: false, current, max };

  // 呪い判定: 呪われている場合は全消費
  const nowIso       = new Date().toISOString();
  const isCursed     = !!(profile.curse_expires_at && profile.curse_expires_at > nowIso);
  const effectiveCost = isCursed ? current : cost;

  const newValue = current - effectiveCost;
  const now      = new Date().toISOString();
  await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression:
      'SET jutsuriyoku = :v, jutsu_updated_at = :now, distance_at_last_jutsu_update = :dist',
    ExpressionAttributeValues: {
      ':v':    newValue,
      ':now':  now,
      ':dist': profile.distance_walked_m ?? 0,
    },
  }));

  return { ok: true, current: newValue, max, ...(isCursed ? { curse_triggered: true } : {}) };
}

/** 歩行距離を加算し DynamoDB を更新する。術力の再計算は次回アクセス時に遅延計算。 */
/** 歩いた距離を足し、足す前と後の累計（m）を返す */
export async function addWalkedDistance(deviceId: string, meters: number): Promise<{ before: number; after: number }> {
  const r = await ddb.send(new UpdateCommand({
    TableName: PLAYER_PROFILE_TABLE,
    Key: { deviceId },
    UpdateExpression:
      'SET distance_walked_m = if_not_exists(distance_walked_m, :zero) + :m',
    ExpressionAttributeValues: { ':m': Math.round(meters), ':zero': 0 },
    ReturnValues: 'UPDATED_NEW',
  }));
  const after = Number(r.Attributes?.distance_walked_m ?? 0);
  return { before: after - Math.round(meters), after };
}
