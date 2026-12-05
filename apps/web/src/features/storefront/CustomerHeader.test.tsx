import { fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { render } from '../../test/render';
import { CustomerHeader } from './CustomerHeader';

const mocks = vi.hoisted(() => ({ status: 'anonymous' }));
vi.mock('../../app/AuthProvider', () => ({
  useOptionalAuth: () =>
    mocks.status === 'none' ? null : { state: { status: mocks.status } },
}));

function header(
  props: Partial<Parameters<typeof CustomerHeader>[0]> = {},
  entry = '/shop',
) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <CustomerHeader tableQuery="" cartCount={0} {...props} />
    </MemoryRouter>,
  );
}

function customerNavigation() {
  return screen.getByRole('navigation', { name: 'เมนูหน้าร้านลูกค้า' });
}

beforeEach(() => {
  mocks.status = 'anonymous';
});

it('links to real customer pages and marks the orders view as current', () => {
  header({}, '/shop?view=orders');
  expect(screen.getByRole('link', { name: 'หน้าร้านออนไลน์' })).toHaveAttribute(
    'href',
    '/shop',
  );
  const nav = within(customerNavigation());
  expect(nav.getByRole('link', { name: 'หน้าแรก' })).toHaveAttribute(
    'href',
    '/',
  );
  expect(nav.getByRole('link', { name: 'ค้นหาร้าน' })).toHaveAttribute(
    'href',
    '/shop',
  );
  expect(nav.getByRole('link', { name: 'คำสั่งซื้อของฉัน' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(nav.queryByRole('link', { name: 'ร้านโปรด' })).toBeNull();
});

it.each(['anonymous', 'authenticated', 'loading', 'none'])(
  'omits merchant account actions in the %s session state',
  (status) => {
    mocks.status = status;
    header();
    const nav = within(customerNavigation());
    expect(
      nav.queryByRole('link', { name: /เข้าสู่ระบบ|เข้าพื้นที่ทำงาน/ }),
    ).toBeNull();
    expect(nav.queryByRole('button', { name: 'กำลังตรวจสอบ…' })).toBeNull();
  },
);

it.each(['/', '/shop', '/shop?view=orders', '/shop?view=cart'])(
  'hides the cart link outside a store at %s',
  (entry) => {
    header({ home: entry === '/' }, entry);
    expect(screen.queryByRole('link', { name: /ตะกร้า/ })).toBeNull();
  },
);

it('links to the current store cart even when it is empty', () => {
  header({ slug: 'noodle' }, '/shop/noodle');
  expect(screen.getByRole('link', { name: 'ตะกร้า (0)' })).toHaveAttribute(
    'href',
    '/shop/noodle/cart',
  );
});

it('keeps the dine-in table on the store cart and brand links', () => {
  header(
    { slug: 'noodle', tableQuery: '?table=T1', cartCount: 2 },
    '/shop/noodle?table=T1',
  );
  expect(screen.getByRole('link', { name: 'ตะกร้า (2)' })).toHaveAttribute(
    'href',
    '/shop/noodle/cart?table=T1',
  );
  expect(screen.getByRole('link', { name: 'หน้าร้านออนไลน์' })).toHaveAttribute(
    'href',
    '/shop/noodle?table=T1',
  );
  expect(screen.queryByRole('link', { name: 'คำสั่งซื้อของฉัน' })).toBeNull();
});

it('keeps customer navigation directly available without a menu button', () => {
  header();
  expect(customerNavigation()).toBeVisible();
  expect(screen.queryByRole('button', { name: 'เมนู' })).toBeNull();
});

it('opens order tracking from the notification panel and returns focus on Escape', () => {
  header();
  const summary = screen.getByRole('button', { name: 'การแจ้งเตือน' });
  expect(summary).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('link', { name: 'ติดตามออเดอร์' })).toBeNull();
  const details = summary.closest('details')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(summary).toHaveAttribute('aria-expanded', 'true');
  const tracking = screen.getByRole('link', { name: 'ติดตามออเดอร์' });
  expect(tracking).toHaveAttribute('href', '/shop?view=orders');
  tracking.focus();
  fireEvent.keyDown(tracking, { key: 'Escape' });
  expect(details.open).toBe(false);
  expect(summary).toHaveFocus();
});
