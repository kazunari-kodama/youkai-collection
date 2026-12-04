/**
 * GET /quests?deviceId=  妖怪屋の依頼帳。すべての依頼と、いまの状態・受けられない理由を返す。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { isValidDeviceId } from '../lib/deviceId';
import { QUESTS } from '../config/quests';
import { activeLimit, isVisible, toQuestView } from '../lib/quests/logic';
import { loadPlayerSnapshot, loadQuestRecords } from '../lib/quests/store';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

export const handler: APIGatewayProxyHandler = async (event) => {
  const deviceId = event.queryStringParameters?.deviceId;
  if (!isValidDeviceId(deviceId)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'deviceId required' }) };
  }

  const [player, records] = await Promise.all([loadPlayerSnapshot(deviceId), loadQuestRecords(deviceId)]);
  const quests = QUESTS.filter((def) => isVisible(def, player)).map((def) => toQuestView(def, player, records));
  const activeCount = quests.filter((q) => q.state === 'active' || q.state === 'ready').length;

  return {
    statusCode: 200,
    headers: HEADERS,
    body: JSON.stringify({
      rank: player.rank,
      exp: player.exp,
      title: player.title ?? null,
      active_count: activeCount,
      active_limit: activeLimit(player.rank),
      quests,
    }),
  };
};
