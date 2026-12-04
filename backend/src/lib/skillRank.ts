/**
 * スキルの解放ランク。ランクが上がるほど使えるスキルが増える。
 * 画面側の SKILL_MIN_RANK（frontend/app.js）と揃える。
 *
 *   C（はじめ）: 真名を解くスキル
 *   B（経験100）: 各職業の2つ目
 *   A（経験500）: 各職業の3つ目
 *   SS（別枠）  : 百鬼夜行（skillYojutsushiHyakkiYagyo.ts で別に判定）
 */
import type { APIGatewayProxyHandler, APIGatewayProxyResult } from 'aws-lambda';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, PLAYER_PROFILE_TABLE } from './dynamodb';
import { rankAtLeast } from './rank';
import { deviceIdOf } from './ownerGuard';

export const SKILL_MIN_RANK: Record<string, string> = {
  reveal: 'C',
  kekkai: 'B', inori: 'B', omikuji: 'B', noroi: 'B', yamabushi_stone: 'B', tamafuri: 'B',
  shikigami: 'A', takusen: 'A', chinkon: 'A', shoujutsu: 'A', yamabushi_traversal: 'A', utsushidori: 'A',
  hyakki_yagyo: 'SS',
};

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

/** そのスキルを使えるランクに達していなければ 403 を返す */
export function withSkillRank(skillId: string, inner: APIGatewayProxyHandler): APIGatewayProxyHandler {
  const need = SKILL_MIN_RANK[skillId] ?? 'C';
  return async (event, context, callback) => {
    if (need !== 'C') {
      const deviceId = deviceIdOf(event);
      if (deviceId) {
        const prof = await ddb.send(new GetCommand({
          TableName: PLAYER_PROFILE_TABLE, Key: { deviceId },
          ProjectionExpression: '#r', ExpressionAttributeNames: { '#r': 'rank' },
        }));
        const rank = (prof.Item?.rank as string | undefined) ?? 'C';
        if (!rankAtLeast(rank, need)) {
          return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'SKILL_LOCKED', skill: skillId, required_rank: need, rank }) } as APIGatewayProxyResult;
        }
      }
    }
    return inner(event, context, callback) as Promise<APIGatewayProxyResult>;
  };
}
