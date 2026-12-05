import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderInEnglish } from '../../test/render';
import { ShopSavedOrders } from './ShopSavedOrders';
import { rememberShopOrder } from './shop-saved-orders';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../lib/storefront-api', async (original) => ({
  ...(await original<typeof import('../../lib/storefront-api')>()),
  storefrontRequest: request,
}));

const currentId = '7d54ec3a-ac2a-45ce-9de2-36036d3b4c98';
const pastId = 'cfd687b8-ff03-4388-a9d1-e55b3d090f8d';
const token = 'a'.repeat(64);

function view() {
  return renderInEnglish(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ShopSavedOrders />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  request.mockReset();
});

it('previews the selected order and keeps its private full-detail link', async () => {
  rememberShopOrder('test-shop', currentId, token, true);
  rememberShopOrder('past-shop', pastId, 'b'.repeat(64), false);
  const savedOrders = localStorage.getItem('shop-saved-orders:v1');
  request.mockImplementation(async (path: string) => ({
    number: path === '/test-shop/track' ? 'WEB-CURRENT' : 'WEB-PAST',
    store_name: path === '/test-shop/track' ? 'Current shop' : 'Past shop',
    status: path === '/test-shop/track' ? 'PENDING' : 'COMPLETED',
    payment_status: 'UNPAID',
    created_at: '2026-12-01T10:00:00Z',
    estimated_total: '10.00',
    final_total: path === '/test-shop/track' ? null : '12.00',
    items: [],
    events: [],
  }));

  view();
  const current = await screen.findByRole('region', { name: 'WEB-CURRENT' });
  expect(
    within(current).getByRole('link', { name: 'Check payment' }),
  ).toHaveAttribute('href', `/shop/test-shop/orders/${currentId}?saved=1`);
  fireEvent.click(await screen.findByRole('button', { name: /WEB-PAST/ }));
  const past = screen.getByRole('region', { name: 'WEB-PAST' });
  expect(within(past).getByText('฿12.00')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Order history' }));
  expect(
    screen.queryByRole('button', { name: /WEB-CURRENT/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /WEB-PAST/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(request).toHaveBeenCalledWith('/test-shop/track', {
    body: { order_id: currentId, access_token: token },
    signal: expect.any(AbortSignal),
  });

  expect(
    screen.queryByRole('button', { name: 'Remove orders from this browser' }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/Shows up to 20 orders/)).not.toBeInTheDocument();
  expect(localStorage.getItem('shop-saved-orders:v1')).toBe(savedOrders);
  expect(request).toHaveBeenCalledTimes(2);
});
