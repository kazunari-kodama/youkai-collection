/**
 * GET /admin/contacts   受け付けた不具合・感想・ご相談の一覧（管理者のみ・X-Admin-Key）
 *
 * 通知メールが届かなかったときでも、youkai-contacts に保存された内容をここで読み出せる。
 * ?since=2026-12-01 で受付日時がそれ以降のものだけ。新しい順に最大 500 件。
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { scanAll } from '../lib/dynamodb';
import { resolveRole } from '../lib/auth';

const TABLE = process.env.CONTACTS_TABLE!;
const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };
const res = (status: number, body: unknown) => ({ statusCode: status, headers: HEADERS, body: JSON.stringify(body) });

type Contact = { id: string; created_at?: string; [k: string]: unknown };

/** 連投制限の記録（rate#…）を除き、新しい順に並べる */
export function pickContacts(items: Contact[], since?: string, limit = 500): Contact[] {
  return items
    .filter((c) => typeof c.id === 'string' && !c.id.startsWith('rate#'))
    .filter((c) => !since || (c.created_at ?? '') >= since)
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
    .slice(0, limit);
}

export const handler: APIGatewayProxyHandler = async (event) => {
  if (!resolveRole(event)) return res(401, { error: 'UNAUTHORIZED' });
  const since = event.queryStringParameters?.since;
  const items = await scanAll<Contact>({ TableName: TABLE }, 50);
  const contacts = pickContacts(items, since);
  return res(200, { count: contacts.length, contacts });
};
