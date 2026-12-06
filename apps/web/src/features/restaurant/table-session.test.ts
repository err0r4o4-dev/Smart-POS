import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  readTableCart,
  readTableOrders,
  rememberTableOrder,
  tableSessionScope,
  writeTableCart,
} from './table-session';

const restaurant = '11111111-1111-4111-8111-111111111111';
const scope = tableSessionScope(restaurant, 'a'.repeat(64));
const line = {
  variant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  product_name: 'Basil rice',
  variant_name: 'Regular',
  sku: '',
  unit: '',
  unit_type: 'COUNT',
  unit_price: '65.50',
  quantity: '1.000',
};
const order = {
  slug: 'baan-khao',
  orderId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  token: 'c'.repeat(64),
  online: false,
};

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.useRealTimers());

it('keeps a table cart per restaurant and table in this tab only', () => {
  writeTableCart(scope, [line]);
  expect(readTableCart(scope)).toEqual([line]);
  expect(readTableCart(tableSessionScope(restaurant, 'b'.repeat(64)))).toEqual(
    [],
  );
  expect(localStorage.length).toBe(0);
  expect(JSON.stringify(sessionStorage)).not.toContain('a'.repeat(64));
  writeTableCart(scope, []);
  expect(readTableCart(scope)).toEqual([]);
});

it('drops a table session after three hours and ignores invalid data', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-06T10:00:00Z'));
  writeTableCart(scope, [line]);
  rememberTableOrder(scope, order);
  vi.setSystemTime(new Date('2026-12-06T13:00:01Z'));
  expect(readTableCart(scope)).toEqual([]);
  expect(readTableOrders(scope)).toEqual([]);

  sessionStorage.setItem(`table-session:${scope}`, '{"cart":[{"bad":1}]');
  expect(readTableCart(scope)).toEqual([]);
  expect(readTableOrders(scope)).toEqual([]);
});

it('lists this device orders for the table, newest first, without duplicates', () => {
  rememberTableOrder(scope, order);
  rememberTableOrder(scope, {
    ...order,
    orderId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    online: true,
  });
  rememberTableOrder(scope, order);
  expect(readTableOrders(scope).map((entry) => entry.orderId)).toEqual([
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    order.orderId,
  ]);
  expect(
    readTableOrders(tableSessionScope(restaurant, 'b'.repeat(64))),
  ).toEqual([]);
});

it('rejects malformed order references', () => {
  rememberTableOrder(scope, { ...order, token: 'short' });
  rememberTableOrder(scope, { ...order, slug: 'Bad Slug' });
  expect(readTableOrders(scope)).toEqual([]);
});
