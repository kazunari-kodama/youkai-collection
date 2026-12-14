/**
 * GET /quests?deviceId=  妖怪屋の依頼帳。すべての依頼と、いまの状態・受けられない理由を返す。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { isValidDeviceId } from '../lib/deviceId';
import { QUESTS, QUEST_BY_ID } from '../config/quests';
import { activeLimit, countActive, isVisible, toQuestView } from '../lib/quests/logic';
import { loadPlayerSnapshot, loadQuestRecords } from '../lib/quests/store';
import { guarded } from '../lib/ownerGuard';
import { jstDate } from '../lib/haku';
import { toDailyView, type DailyRecord } from '../lib/quests/daily';
import { dailyKey } from '../lib/quests/dailyStore';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

const _handler: APIGatewayProxyHandler = async (event) => {
  const deviceId = event.queryStringParameters?.deviceId;
  if (!isValidDeviceId(deviceId)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'deviceId required' }) };
  }

  const [player, records] = await Promise.all([loadPlayerSnapshot(deviceId), loadQuestRecords(deviceId)]);
  // 今日のおつとめ（依頼の記録と同じテーブルの daily#<日付> の行。上の Query で一緒に読めている）
  const today = jstDate(Date.now());
  const daily = toDailyView(deviceId, today, player.faction, records.get(dailyKey(today)) as unknown as DailyRecord | undefined);
  const quests = QUESTS.filter((def) => isVisible(def, player)).map((def) => toQuestView(def, player, records));
  const activeCount = countActive(records);

  // 品の棚: 報告を済ませた依頼の品と特典（いまは依頼帳に出ない依頼の分も含める）
  const shelf = [...records.values()]
    .filter((r) => r.status === 'done')
    .map((r) => ({ rec: r, def: QUEST_BY_ID[r.quest_id] }))
    .filter(({ def }) => def && (def.rewards.item || def.rewards.perk))
    .sort((a, b) => (a.rec.reported_at ?? '').localeCompare(b.rec.reported_at ?? ''))
    .map(({ rec, def }) => ({
      quest_id: def.id,
      quest_title: def.title,
      chapter: def.chapter ?? null,
      item: def.rewards.item ?? null,
      perk: def.rewards.perk ?? null,
      perk_used_at: rec.perk_used_at ?? null,
      reported_at: rec.reported_at ?? null,
    }));

  // 称号: プロフィールに記録されたものと、報告済みの依頼の称号を合わせる
  const titles = [...new Set([
    ...player.titles,
    ...[...records.values()].filter((r) => r.status === 'done')
      .map((r) => QUEST_BY_ID[r.quest_id]?.rewards.title).filter((t): t is string => !!t),
  ])];

  return {
    statusCode: 200,
    headers: HEADERS,
    body: JSON.stringify({
      rank: player.rank,
      exp: player.exp,
      title: player.title ?? null,
      titles,
      shelf,
      active_count: activeCount,
      active_limit: activeLimit(player.rank),
      quests,
      daily,
    }),
  };
};

// アカウント連携した記録は、持ち主のログインが無いと読み書きできない（lib/ownerGuard.ts）
export const handler = guarded(_handler);
