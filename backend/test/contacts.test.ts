import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickContacts } from '../src/handlers/adminListContacts';

test('pickContacts: 連投制限の記録を除き新しい順・since で絞る', () => {
  const items = [
    { id: 'a', created_at: '2026-12-01T00:00:00Z' },
    { id: 'rate#x#2026-12-02T01', n: 3 },
    { id: 'b', created_at: '2026-12-03T00:00:00Z' },
    { id: 'c', created_at: '2026-11-30T00:00:00Z' },
  ];
  assert.deepEqual(pickContacts(items).map((c) => c.id), ['b', 'a', 'c']);
  assert.deepEqual(pickContacts(items, '2026-12-01').map((c) => c.id), ['b', 'a']);
});
