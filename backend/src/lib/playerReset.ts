/**
 * 記録（端末ID）のこれまでの歩みをすべて消す。輪廻の数珠で生まれ変わるとき（POST /shop/rebirth）に使う。
 *
 * 消すもの: 封印した妖怪・結界石と結界・積んだ石・祈祷・召術・依頼の進み・プレイヤー記録（ランク・経験値・職業・術の状態）。
 * 残すもの: 端末に溜めた魄（haku_pending）と還り札（rebirth_charms。店で買えるので）。アカウントの財布と持ち物は、そもそも別のテーブルにある。
 */
import { QueryCommand, BatchWriteCommand, DeleteCommand, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  ddb,
  CAPTURES_TABLE,
  KEKKAI_STONES_TABLE,
  KEKKAI_BARRIERS_TABLE,
  YAMABUSHI_STONES_TABLE,
  KITOSHI_PRAYERS_TABLE,
  SHOUJUTSU_TABLE,
  PLAYER_PROFILE_TABLE,
} from './dynamodb';
import { QUEST_PROGRESS_TABLE } from './quests/store';

/** deviceId(PK) のレコードを全削除。skAttr はソートキー属性名 */
async function deleteAllByDevice(table: string, deviceId: string, skAttr: string): Promise<number> {
  let n = 0;
  let start: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(new QueryCommand({
      TableName: table,
      KeyConditionExpression: 'deviceId = :d',
      ExpressionAttributeValues: { ':d': deviceId },
      ProjectionExpression: `deviceId, ${skAttr}`,
      ExclusiveStartKey: start,
    }));
    const items = res.Items ?? [];
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      let req: Record<string, unknown[]> | undefined = {
        [table]: chunk.map((it) => ({ DeleteRequest: { Key: { deviceId: it.deviceId, [skAttr]: it[skAttr] } } })),
      };
      // 書ききれなかった分は少し待って書き直す
      for (let t = 0; req && Object.keys(req).length && t < 5; t++) {
        if (t) await new Promise((r) => setTimeout(r, 100 * 2 ** t));
        const out = await ddb.send(new BatchWriteCommand({ RequestItems: req as never }));
        req = out.UnprocessedItems as Record<string, unknown[]> | undefined;
      }
    }
    n += items.length;
    start = res.LastEvaluatedKey;
  } while (start);
  return n;
}

export async function resetPlayerRecords(deviceId: string) {
  const [captures, stones, barriers, yamaStones, prayers, summons, quests] = await Promise.all([
    deleteAllByDevice(CAPTURES_TABLE,         deviceId, 'youkaiId'),
    deleteAllByDevice(KEKKAI_STONES_TABLE,    deviceId, 'stone_id'),
    deleteAllByDevice(KEKKAI_BARRIERS_TABLE,  deviceId, 'barrier_id'),
    deleteAllByDevice(YAMABUSHI_STONES_TABLE, deviceId, 'stone_id'),
    deleteAllByDevice(KITOSHI_PRAYERS_TABLE,  deviceId, 'prayer_id'),
    deleteAllByDevice(SHOUJUTSU_TABLE,        deviceId, 'shoujutsu_id'),
    deleteAllByDevice(QUEST_PROGRESS_TABLE,   deviceId, 'quest_id'),
  ]);

  // プレイヤー記録は消すが、端末に溜めた魄と還り札は残す
  const prof = await ddb.send(new GetCommand({
    TableName: PLAYER_PROFILE_TABLE, Key: { deviceId }, ProjectionExpression: 'haku_pending, rebirth_charms',
  }));
  const keep: Record<string, number> = {};
  for (const k of ['haku_pending', 'rebirth_charms']) {
    const v = Number(prof.Item?.[k] ?? 0);
    if (v > 0) keep[k] = v;
  }
  if (Object.keys(keep).length) {
    await ddb.send(new PutCommand({ TableName: PLAYER_PROFILE_TABLE, Item: { deviceId, ...keep } }));
  } else {
    await ddb.send(new DeleteCommand({ TableName: PLAYER_PROFILE_TABLE, Key: { deviceId } }));
  }
  return { captures, stones, barriers, yamaStones, prayers, summons, quests };
}
