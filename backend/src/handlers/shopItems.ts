/**
 * GET /shop/items   妖怪屋で売っている品の一覧（認証不要。docs/shop.md §6-2）
 */
import type { APIGatewayProxyHandler } from 'aws-lambda';
import { itemsOnSale } from '../config/shopItems';

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'max-age=60' };

export const handler: APIGatewayProxyHandler = async () => ({
  statusCode: 200,
  headers: HEADERS,
  body: JSON.stringify({ items: itemsOnSale() }),
});
