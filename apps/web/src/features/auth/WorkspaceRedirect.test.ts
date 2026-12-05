import { expect, it } from 'vitest';
import { safeReturnTo } from './auth-destination';

it.each([
  null,
  '',
  '/dashboard',
  '/staff',
  '/manage/dashboard',
  '/work/products',
  '//example.test',
  'https://example.test',
  '/dashboard?role=OWNER',
])(
  'resolves the server-provided role instead of trusting returnTo=%s',
  (destination) => {
    expect(safeReturnTo(destination)).toBe('/');
  },
);

it('returns to setup after signing in from verification and keeps plan parameters safely', () => {
  expect(safeReturnTo('/setup')).toBe('/setup');
  expect(
    safeReturnTo('/setup?plan=pro&billing=yearly&next=//example.test'),
  ).toBe('/setup?plan=pro&billing=yearly');
  expect(safeReturnTo('/setup?next=//example.test')).toBe('/setup');
});

it('allows the exact account security destination after signing in again', () => {
  expect(safeReturnTo('/security')).toBe('/security');
  expect(safeReturnTo('/security?next=//example.test')).toBe('/');
});

it('retains cart options without putting table or tracking credentials in login URLs', () => {
  expect(
    safeReturnTo(
      '/shop/bistro/cart?fulfillment=PICKUP&table=private#access=private',
    ),
  ).toBe('/shop/bistro/cart?fulfillment=PICKUP');
  expect(safeReturnTo('/shop/bistro/orders/123#access=private')).toBe('/');
});

it('keeps the directory page and all selected public filters', () => {
  const directory = '/shop?q=noodles&filter=open&filter=delivery&page=2';
  expect(safeReturnTo(directory)).toBe(directory);
});
it('allows returning to the public merchant onboarding and pricing pages with plan selection', () => {
  expect(safeReturnTo('/merchants')).toBe('/merchants');
  expect(safeReturnTo('/merchants?next=//example.test')).toBe('/merchants');
  expect(safeReturnTo('/merchants/pricing')).toBe('/merchants/pricing');
  expect(
    safeReturnTo('/merchants?plan=pro&billing=yearly&next=//example.test'),
  ).toBe('/merchants?plan=pro&billing=yearly');
});
