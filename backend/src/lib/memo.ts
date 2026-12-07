/**
 * Lambda のコンテナ内で、読み取り結果を短い時間だけ使い回す。
 * 同じ時に何本も来た読み取りは1本にまとめる（キャッシュ切れの瞬間に Scan が殺到しないように）。
 * 失敗したときは、古い結果があればそれを返す。
 */
const store = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

export async function memo<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  let p = inflight.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load()
      .then((value) => { store.set(key, { at: Date.now(), value }); return value; })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  try {
    return await p;
  } catch (e) {
    if (hit) { console.error(`[memo] ${key}: 読み直しに失敗したので古い結果を返します`, e); return hit.value as T; }
    throw e;
  }
}
