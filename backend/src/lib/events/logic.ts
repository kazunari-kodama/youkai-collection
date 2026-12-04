/**
 * 催しの判定（純粋関数）。DynamoDB に触らないのでテストしやすい。
 */
import { distanceMeters } from '../distance';
import { eventPhase, type EventDef, type EventSpot } from '../../config/events';

/** 1端末の、1つの催しの進み具合 */
export interface EventProgress {
  owned:     boolean;
  /** 立ち寄った所の ID */
  visited:   string[];
  /** 集めた限定妖怪の ID（結びの妖怪を含む） */
  collected: string[];
  /** 結びの妖怪を除いた、限定妖怪の総数 */
  total:     number;
}

/** 引換コードに使う文字（0/O・1/I/L など見間違えやすい字を除く） */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const CODE_LENGTH = 12;

/** 入力されたコードを正規化する（全角→半角、空白・ハイフン除去、大文字化）。形が違えば null */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.normalize('NFKC').toUpperCase().replace(/[\s\-_ー]/g, '');
  if (s.length !== CODE_LENGTH) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** 引換コードを1つ作る（crypto の乱数。31^12 ≒ 7.9e17 通り） */
export function generateCode(randomBytes: (n: number) => Uint8Array): string {
  let out = '';
  while (out.length < CODE_LENGTH) {
    for (const b of randomBytes(CODE_LENGTH)) {
      // 剰余の偏りを避けるため、31 の倍数（248）以上は捨てる
      if (b < 248 && out.length < CODE_LENGTH) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
    }
  }
  return out;
}

/** 表示用に 4 文字ずつ区切る（例: YUKI-ABCD-EFGH） */
export function formatCode(code: string): string {
  return code.match(/.{1,4}/g)!.join('-');
}

/** 期間外でも遊べる端末か */
export function isTester(testers: string[], deviceId: string): boolean {
  return testers.includes(deviceId);
}

/** 限定妖怪・立ち寄り所が反応する状態か（期間内、またはテスト端末） */
export function isPlayable(def: EventDef, tester: boolean, now: Date = new Date()): boolean {
  return tester || eventPhase(def, now) === 'open';
}

/** 解放（購入・コード引換）を受け付ける状態か */
export function isPurchasable(def: EventDef, tester: boolean, now: Date = new Date()): boolean {
  if (tester) return true;
  const p = eventPhase(def, now);
  return p === 'upcoming' || p === 'open';
}

/** 結びの妖怪が出てくる条件：結び以外の限定妖怪をすべて集めた */
export function finaleUnlocked(def: EventDef, eventYokaiIds: string[], collected: Iterable<string>): boolean {
  const have = new Set(collected);
  const others = eventYokaiIds.filter((id) => id !== def.finaleYokaiId);
  return others.length > 0 && others.every((id) => have.has(id));
}

/** 会場の範囲内にいるか */
export function insideArea(def: EventDef, lat: number, lon: number): boolean {
  return distanceMeters(lat, lon, def.area.lat, def.area.lon) <= def.area.radiusM;
}

/** 立ち寄りの判定。届いていなければ距離（m）を返す */
export function checkSpot(spot: EventSpot, lat: number, lon: number): { ok: true } | { ok: false; distance: number } {
  const d = distanceMeters(lat, lon, spot.lat, spot.lon);
  return d <= spot.radius ? { ok: true } : { ok: false, distance: Math.round(d) };
}
