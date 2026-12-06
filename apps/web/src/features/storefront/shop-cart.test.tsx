import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cartLineInput, useShopCart } from './shop-cart';

const product = {
  variant_id: '11111111-1111-4111-8111-111111111111',
  product_name: 'สินค้าทดสอบ',
  variant_name: 'Default',
  sku: 'TEST',
  unit: 'ชิ้น',
  unit_type: 'COUNT',
  unit_price: '19.99',
  available: '10.000',
  stock_policy: 'TRACKED' as const,
  saleable: true,
  published: true,
  image_url: 'https://example.com/coke.png',
};
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it('keeps the same dish with and without a topping in separate cart lines', () => {
  const cart = renderHook(() => useShopCart('configured-dish'));
  const group = '22222222-2222-4222-8222-222222222222';
  const egg = '33333333-3333-4333-8333-333333333333';
  const dish = {
    ...product,
    modifier_groups: [
      {
        id: group,
        label: 'Toppings',
        min_choices: 0,
        max_choices: 1,
        options: [{ id: egg, label: 'Fried egg', extra_price: '10.25' }],
      },
    ],
  };
  const choices = [{ group_id: group, option_ids: [egg] }];
  act(() => {
    expect(cart.result.current.add(dish, '2')).toBe(true);
    expect(cart.result.current.add(dish, '1', choices)).toBe(true);
    expect(cart.result.current.add(dish, '1', choices)).toBe(true);
  });
  expect(
    cart.result.current.items.map(({ quantity, unit_price }) => [
      quantity,
      unit_price,
    ]),
  ).toEqual([
    ['2.000', '19.99'],
    ['2.000', '30.24'],
  ]);
  expect(cart.result.current.items.map(cartLineInput)).toEqual([
    { variant_id: product.variant_id, quantity: '2.000' },
    { variant_id: product.variant_id, quantity: '2.000', choices },
  ]);
});

it('synchronizes header and catalog snapshots and preserves product image', () => {
  const first = renderHook(() => useShopCart('shared-cart'));
  const second = renderHook(() => useShopCart('shared-cart'));
  act(() => {
    first.result.current.add(product, '2.000');
    first.result.current.add(product, '3.000');
  });
  expect(first.result.current.items[0].quantity).toBe('5.000');
  expect(first.result.current.items[0].image_url).toBe(
    'https://example.com/coke.png',
  );
  expect(second.result.current.items[0].quantity).toBe('5.000');
  expect(second.result.current.items[0].image_url).toBe(
    'https://example.com/coke.png',
  );
  act(() => second.result.current.update([]));
  expect(first.result.current.items).toEqual([]);
});

it('adds menu-only items without stock but respects quantity bounds and saleability', () => {
  const cart = renderHook(() => useShopCart('menu-policy'));
  const menu = {
    ...product,
    stock_policy: 'MENU_ONLY' as const,
    available: null,
  };
  act(() => {
    expect(cart.result.current.add(menu, '2')).toBe(true);
    expect(cart.result.current.add(menu, '1000000')).toBe(false);
    expect(cart.result.current.add({ ...menu, saleable: false }, '1')).toBe(
      false,
    );
    expect(
      cart.result.current.add(
        { ...menu, stock_policy: 'TRACKED', available: null },
        '1',
      ),
    ).toBe(false);
    expect(
      cart.result.current.add(
        { ...menu, stock_policy: 'UNKNOWN' as never },
        '1',
      ),
    ).toBe(false);
    expect(
      cart.result.current.add(
        { ...menu, stock_policy: undefined as never },
        '1',
      ),
    ).toBe(false);
    expect(
      cart.result.current.add(
        { ...product, stock_policy: 'UNKNOWN' as never },
        '1',
      ),
    ).toBe(false);
    expect(
      cart.result.current.add(
        { ...product, stock_policy: undefined as never },
        '1',
      ),
    ).toBe(false);
  });
  expect(cart.result.current.items[0].quantity).toBe('2.000');
});

it('accepts exact fractional weight but rejects fractional count and excess stock', () => {
  const cart = renderHook(() => useShopCart('decimal-cart'));
  act(() => {
    expect(cart.result.current.add(product, '0.125')).toBe(false);
    expect(cart.result.current.add(product, '11.000')).toBe(false);
  });
  act(() => {
    expect(
      cart.result.current.add({ ...product, unit_type: 'WEIGHT' }, '0.125'),
    ).toBe(true);
  });
  expect(cart.result.current.items[0].quantity).toBe('0.125');
});

it('updates from matching storage events without sharing another store cart', () => {
  const first = renderHook(() => useShopCart('first-store'));
  const second = renderHook(() => useShopCart('second-store'));
  act(() => {
    localStorage.setItem(
      'shop-cart:first-store',
      JSON.stringify([{ ...product, quantity: '2.000' }]),
    );
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'shop-cart:first-store' }),
    );
  });
  expect(first.result.current.items[0].quantity).toBe('2.000');
  expect(first.result.current.items[0].image_url).toBe(
    'https://example.com/coke.png',
  );
  expect(second.result.current.items).toEqual([]);
});

it('keeps a shared in-memory cart when browser storage is unavailable', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('storage unavailable');
  });
  const first = renderHook(() => useShopCart('storage-unavailable'));
  const second = renderHook(() => useShopCart('storage-unavailable'));
  act(() => first.result.current.add(product, '2.000'));
  expect(first.result.current.items[0].quantity).toBe('2.000');
  expect(second.result.current.items[0].quantity).toBe('2.000');
});
