/**
 * GET /admin/events/stats?event_id=yukionna2027   催しの数字（管理者のみ・X-Admin-Key）
 *
 * 現地との報告・次の営業の実績資料に使う。返すもの:
 *  - 解放: 端末数（決済・販売コード・共用コード・テスト端末の内訳）、日ごとの推移、決済の売上
 *  - コード: 配布先（label）ごとの発行数と使われた数
 *  - 立ち寄り所ごとの人数、限定妖怪ごとに迎えた人数、全部集めた人数
 *  - 物語: 話ごとの受注・達成の人数、特典を使った人数
 * テスト端末（SSM）は数字から除き、別に数を出す。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, CAPTURES_TABLE, scanAll } from '../lib/dynamodb';
import { EVENT_BY_ID } from '../config/events';
import { QUESTS } from '../config/quests';
import { EVENT_PASSES_TABLE, EVENT_CODES_TABLE, loadEventYokaiIds, loadTesters, type PassItem } from '../lib/events/store';
import { QUEST_PROGRESS_TABLE } from '../lib/quests/store';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

const ADMIN_KEY = process.env.ADMIN_KEY!;

/** 日本時間の日付（YYYY-MM-DD） */
const jstDay = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10);

/** BatchGet を100件ずつ。読み残し（UnprocessedKeys）は読み直す */
async function batchGet(table: string, keys: Record<string, string>[], projection: string, names?: Record<string, string>) {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    let req: Record<string, string>[] | undefined = keys.slice(i, i + 100);
    for (let tries = 0; req?.length && tries < 5; tries++) {
      const r = await ddb.send(new BatchGetCommand({
        RequestItems: { [table]: { Keys: req, ProjectionExpression: projection, ...(names ? { ExpressionAttributeNames: names } : {}) } },
      }));
      out.push(...(r.Responses?.[table] ?? []));
      req = r.UnprocessedKeys?.[table]?.Keys as Record<string, string>[] | undefined;
      if (req?.length) await new Promise((ok) => setTimeout(ok, 100 * 2 ** tries));
    }
  }
  return out;
}

export const handler: APIGatewayProxyHandler = async (event) => {
  const key = event.headers['x-admin-key'] ?? event.headers['X-Admin-Key'];
  if (key !== ADMIN_KEY) return res(401, { error: 'Unauthorized' });

  const eventId = event.queryStringParameters?.event_id ?? 'yukionna2027';
  const def = EVENT_BY_ID[eventId];
  if (!def) return res(404, { error: 'NO_EVENT' });

  const [passesAll, codes, yokaiIds, testers] = await Promise.all([
    scanAll<PassItem>({
      TableName: EVENT_PASSES_TABLE,
      FilterExpression: 'event_id = :e', ExpressionAttributeValues: { ':e': eventId },
    }, 200),
    scanAll<{ code: string; kind: string; label?: string; device_id?: string; uses?: number; max_uses?: number }>({
      TableName: EVENT_CODES_TABLE,
      FilterExpression: 'event_id = :e', ExpressionAttributeValues: { ':e': eventId },
      ProjectionExpression: 'code, kind, label, device_id, uses, max_uses',
    }, 200),
    loadEventYokaiIds(def),
    loadTesters(def),
  ]);

  const testerSet = new Set(testers);
  const codeByValue = new Map(codes.map((c) => [c.code, c]));
  const passes = passesAll.filter((p) => p.source !== 'tester' && !testerSet.has(p.deviceId));

  // ---- 解放 ----
  const bySource: Record<string, number> = {};
  const byDay: Record<string, number> = {};
  let anytime = 0;
  for (const p of passes) {
    // コードでの解放は、配布先（國學院大學のチケット・試遊など）ごとに分ける。精算に使う
    const c = p.source === 'code' && p.code ? codeByValue.get(p.code) : undefined;
    const src = c ? `code:${c.kind === 'purchase' ? 'restore' : (c.label ?? c.kind)}` : p.source;
    bySource[src] = (bySource[src] ?? 0) + 1;
    if (p.granted_at) byDay[jstDay(p.granted_at)] = (byDay[jstDay(p.granted_at)] ?? 0) + 1;
    if (p.anytime) anytime++;
  }
  const paid = bySource.stripe ?? 0;

  // ---- コード（配布先ごと） ----
  const codeGroups: Record<string, { kind: string; label: string; issued: number; used: number; max_uses?: number }> = {};
  for (const c of codes) {
    const label = c.label ?? (c.kind === 'purchase' ? '（決済の復元コード）' : '（ラベルなし）');
    const g = codeGroups[`${c.kind}:${label}`] ??= { kind: c.kind, label, issued: 0, used: 0 };
    g.issued++;
    if (c.kind === 'shared') { g.used += c.uses ?? 0; if (c.max_uses) g.max_uses = (g.max_uses ?? 0) + c.max_uses; }
    else if (c.device_id) g.used++;
  }

  // ---- 立ち寄り ----
  const spots = def.spots.map((s) => ({ id: s.id, name: s.name, visitors: passes.filter((p) => p.visited?.has?.(s.id)).length }));

  // ---- 限定妖怪を迎えた人数（解放した端末 × 限定妖怪を BatchGet） ----
  const devices = passes.map((p) => p.deviceId);
  const caps = await batchGet(
    CAPTURES_TABLE,
    devices.flatMap((d) => yokaiIds.map((y) => ({ deviceId: d, youkaiId: y }))),
    'deviceId, youkaiId, actionType',
  );
  const perYokai: Record<string, number> = Object.fromEntries(yokaiIds.map((y) => [y, 0]));
  const perDevice = new Map<string, number>();
  for (const c of caps) {
    if (c.actionType === 'release') continue;
    perYokai[c.youkaiId as string] = (perYokai[c.youkaiId as string] ?? 0) + 1;
    perDevice.set(c.deviceId as string, (perDevice.get(c.deviceId as string) ?? 0) + 1);
  }
  const collectedAll = [...perDevice.values()].filter((n) => n >= yokaiIds.length).length;

  // ---- 物語 ----
  const quests = QUESTS.filter((q) => q.requires?.event === eventId);
  const progress = await batchGet(
    QUEST_PROGRESS_TABLE,
    devices.flatMap((d) => quests.map((q) => ({ deviceId: d, quest_id: q.id }))),
    'quest_id, #s, perk_used_at', { '#s': 'status' },
  );
  const questStats = quests.map((q) => {
    const rows = progress.filter((r) => r.quest_id === q.id);
    return {
      id: q.id, title: q.title,
      accepted: rows.length,
      done: rows.filter((r) => r.status === 'done').length,
      perk: q.rewards.perk?.title ?? null,
      perk_used: rows.filter((r) => r.perk_used_at).length,
    };
  });

  return res(200, {
    event: { id: def.id, title: def.title, place: def.place, startsAt: def.startsAt, endsAt: def.endsAt, priceYen: def.priceYen ?? 0 },
    generated_at: new Date().toISOString(),
    passes: {
      total: passes.length, by_source: bySource, anytime,
      by_day: Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b)).map(([day, n]) => ({ day, n })),
      testers_excluded: passesAll.length - passes.length,
    },
    revenue_yen: paid * (def.priceYen ?? 0),
    codes: Object.values(codeGroups).sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label)),
    spots,
    yokai: yokaiIds.map((id) => ({ id, collectors: perYokai[id] ?? 0 })),
    collected_all: collectedAll,
    quests: questStats,
  });
};
