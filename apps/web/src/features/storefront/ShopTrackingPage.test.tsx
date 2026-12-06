import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontError } from '../../lib/storefront-api';
import { render, renderInEnglish } from '../../test/render';
import { ShopTrackingPage } from './ShopTrackingPage';
import { rememberShopOrder, savedOrderPath } from './shop-saved-orders';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../lib/storefront-api', async (original) => ({
  ...(await original<typeof import('../../lib/storefront-api')>()),
  storefrontRequest: request,
}));
const token = 'a'.repeat(64);
const order = {
  id: 'order',
  number: 'WEB-TEST',
  status: 'PENDING',
  payment_status: 'UNPAID',
  estimated_total: '10.00',
  final_total: null,
  receipt_number: null,
  store_name: 'ร้าน',
  store_phone: '',
  pickup_instructions: '',
  expires_at: '2026-12-01T00:00:00Z',
  items: [],
  events: [],
};
const attempt = {
  state: 'OPEN',
  amount_minor: 1000,
  currency: 'thb',
  stock_hold_released: false,
};
function view(
  path = `/shop/shop/orders/order#access=${token}`,
  english = false,
) {
  return (english ? renderInEnglish : render)(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/shop/:slug/orders/:orderId"
            element={<ShopTrackingPage />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  request.mockReset();
  request.mockImplementation(async (path: string) =>
    path.endsWith('/track')
      ? order
      : { attempt, url: 'https://checkout.stripe.com/c/pay/cs_test_123' },
  );
});

it('shows a newer order status when the live watch signals an update', async () => {
  let status = 'PENDING';
  let notify: (value: { changed: boolean }) => void = () => {};
  const update = new Promise<{ changed: boolean }>((resolve) => {
    notify = resolve;
  });
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/track/watch')) return update;
    if (path.endsWith('/track')) {
      return { ...order, status, revision: 1, payment_method: 'CASH' };
    }
    throw new Error('Unexpected request');
  });
  view(undefined, true);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith('/shop/track/watch', {
      body: {
        order_id: 'order',
        access_token: token,
        revision: 1,
        status: 'PENDING',
        payment_status: 'UNPAID',
      },
      signal: expect.any(AbortSignal),
    }),
  );
  status = 'CANCELLED';
  notify({ changed: true });
  const timeline = screen.getByRole('list', { name: 'Order status' });
  expect(await within(timeline).findByText('Cancelled')).toBeVisible();
});

it('shows the paid ticket and opens the scoped store queue on demand', async () => {
  request.mockImplementation(async (path: string, options) => {
    if (!path.endsWith('/track')) throw new Error('Unexpected request');
    return {
      ...order,
      payment_status: 'PAID_AT_STORE',
      payment_method: 'CASH',
      queue_number: '003',
      ...(options.body.include_store_queue
        ? { store_queue: [{ queue_number: '002', status: 'PREPARING' }] }
        : {}),
    };
  });
  view(undefined, true);
  expect(await screen.findByText('Queue number: 003')).toBeVisible();
  expect(screen.queryByText('002')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('View store queue'));
  expect(await screen.findByText('002')).toBeVisible();
});

it('shows cash collection instructions without offering online payment', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/track')
      ? { ...order, payment_method: 'CASH' }
      : { payment_mode: 'test', promptpay_available: true },
  );
  view(undefined, true);
  expect(await screen.findByText('Cash on collection')).toBeVisible();
  for (const name of [
    'Start payment',
    'Recover checkout',
    'Check payment status',
  ]) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  }
  expect(request.mock.calls.some(([path]) => path.includes('/payment/'))).toBe(
    false,
  );
});

const savedOrderId = '7d54ec3a-ac2a-45ce-9de2-36036d3b4c98';
const savedOrderUrl = savedOrderPath({
  slug: 'test-shop',
  orderId: savedOrderId,
});

it.each([
  ['OPEN', 'Awaiting payment'],
  ['PROCESSING', 'Processing payment'],
  ['PAID', 'Payment verified'],
  ['EXPIRED', 'Payment session expired'],
] as const)(
  'reopens a saved order without a payment return and handles %s',
  async (state, label) => {
    rememberShopOrder('test-shop', savedOrderId, token, true);
    let resolvePayment: (value: unknown) => void = () => {};
    const pendingPayment = new Promise((resolve) => {
      resolvePayment = resolve;
    });
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/track')) return order;
      if (path.endsWith('/payment/status')) return pendingPayment;
      return {
        attempt: { ...attempt, state },
        ...(state === 'OPEN' && {
          url: 'https://checkout.stripe.com/c/pay/cs_test_123',
        }),
      };
    });
    view(savedOrderUrl, true);
    await screen.findByText('WEB-TEST');
    expect(
      screen.queryByRole('link', { name: 'Continue payment' }),
    ).not.toBeInTheDocument();
    resolvePayment({ ...attempt, state });
    expect(await screen.findByText(label, { exact: true })).toBeVisible();
    if (state === 'OPEN') {
      expect(
        await screen.findByRole('link', { name: 'Continue payment' }),
      ).toHaveAttribute(
        'href',
        'https://checkout.stripe.com/c/pay/cs_test_123',
      );
    } else {
      expect(
        screen.queryByRole('link', { name: 'Continue payment' }),
      ).not.toBeInTheDocument();
    }
    expect(
      screen.queryByRole('button', { name: 'Open payment' }),
    ).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('/test-shop/payment/status', {
      body: { order_id: savedOrderId, access_token: token },
      signal: expect.any(AbortSignal),
    });
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/test-shop/track',
      '/test-shop/payment/status',
      ...(state === 'OPEN' || state === 'PROCESSING'
        ? ['/test-shop/payment/recover']
        : []),
    ]);
  },
);

it.each([false, true])(
  'lets a saved order start payment without recovering a missing session (attempt exists: %s)',
  async (attemptExists) => {
    rememberShopOrder('test-shop', savedOrderId, token, true);
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/track')) return order;
      if (path.endsWith('/payment/status')) {
        if (attemptExists) return { ...attempt, state: 'REQUESTED' };
        throw new StorefrontError(404, 'NOT_FOUND', 'No payment attempt');
      }
      throw new StorefrontError(409, 'CONFLICT', 'No provider session');
    });

    view(savedOrderUrl, true);
    expect(
      await screen.findByRole('button', { name: 'Open payment' }),
    ).toBeEnabled();
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/test-shop/track',
      '/test-shop/payment/status',
    ]);
  },
);

it('never reads a saved proof for a different storefront', async () => {
  rememberShopOrder('other-shop', savedOrderId, token, true);
  view(savedOrderUrl, true);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});

it('submits a rating with the existing tracking proof and displays the saved rating', async () => {
  const completed = { ...order, status: 'COMPLETED', review_eligible: true };
  request.mockImplementation(async (path: string) =>
    path.endsWith('/review') ? { rating: 4 } : completed,
  );
  view(undefined, true);
  const score = await screen.findByRole('radio', { name: '4 out of 5' });
  const submit = screen.getByRole('button', { name: 'Submit rating' });
  expect(submit).toBeDisabled();
  fireEvent.click(score);
  expect(score).toBeChecked();
  fireEvent.click(submit);
  expect(await screen.findByText('Your rating: 4 / 5')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/shop/review', {
    body: { order_id: 'order', access_token: token, rating: 4 },
  });
  expect(
    screen.queryByRole('button', { name: 'Submit rating' }),
  ).not.toBeInTheDocument();
});

it('keeps a written review after a failed submit and restores it from tracking after reload', async () => {
  const completed = { ...order, status: 'COMPLETED', review_eligible: true };
  const comment = 'อาหารยังอุ่นและรับง่าย';
  let saved: { rating: number; comment: string } | undefined;
  let attempts = 0;
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/track')) return { ...completed, review: saved };
    if (++attempts === 1) throw new Error('Temporarily unavailable');
    saved = { rating: 5, comment };
    return saved;
  });
  const first = view(undefined, true);
  const field = await screen.findByRole('textbox', {
    name: 'Write your review (optional)',
  });
  fireEvent.change(field, { target: { value: '  ' + comment + '  ' } });
  const send = screen.getByRole('button', { name: 'Submit review' });
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: '5 out of 5' }));
  fireEvent.click(send);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not submit your review',
  );
  expect(field).toHaveValue('  ' + comment + '  ');
  fireEvent.click(send);
  const confirmation = await screen.findByText('Your rating: 5 / 5');
  expect(within(confirmation.parentElement!).getByText(comment)).toBeVisible();
  expect(request).toHaveBeenLastCalledWith('/shop/review', {
    body: { order_id: 'order', access_token: token, rating: 5, comment },
  });
  first.unmount();
  view(undefined, true);
  expect(await screen.findByText(comment)).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('does not offer a rating before completion and shows an existing rating without an edit action', async () => {
  const original = view(undefined, true);
  await screen.findByText('WEB-TEST');
  expect(
    screen.queryByRole('button', { name: 'Submit rating' }),
  ).not.toBeInTheDocument();
  original.unmount();
  request.mockResolvedValue({
    ...order,
    status: 'COMPLETED',
    review_eligible: true,
    review: { rating: 5 },
  });
  view(undefined, true);
  expect(await screen.findByText('Your rating: 5 / 5')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Submit rating' }),
  ).not.toBeInTheDocument();
});

it('shows tracking as the third step without starting a payment', async () => {
  view(undefined, true);
  const steps = screen.getByRole('navigation', { name: 'Order steps' });
  expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent(
    'Track order',
  );
  expect(steps.querySelectorAll('li')).toHaveLength(3);
  await screen.findByText('WEB-TEST');
  expect(
    request.mock.calls.every(([path]) => String(path).endsWith('/track')),
  ).toBe(true);
});

it.each([
  ['REQUESTED', 'Payment requested'],
  ['OPEN', 'Awaiting payment'],
  ['PROCESSING', 'Processing payment'],
  ['EXPIRED', 'Payment session expired'],
  ['PAID', 'Payment verified'],
])(
  'shows a readable English label for payment state %s',
  async (state, label) => {
    request.mockImplementation(async (path: string) =>
      path.endsWith('/track') ? order : { ...attempt, state },
    );
    view(undefined, true);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Check payment status' }),
    );
    expect(await screen.findByText(label, { exact: false })).toBeVisible();
  },
);

it.each(['PROCESSING', 'CONFLICT', 'STATUS_UNAVAILABLE'])(
  'keeps loading after checkout recovery returns %s and opens tracking when payment is verified',
  async (recovery) => {
    sessionStorage.setItem(
      'shop-payment-return:shop:order',
      JSON.stringify({
        slug: 'shop',
        orderId: 'order',
        token,
        savedAt: Date.now(),
        verifyBeforeTracking: true,
      }),
    );
    let state = 'CHECKING';
    let statusCalls = 0;
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/payment/recover')) {
        if (recovery === 'CONFLICT')
          throw new StorefrontError(
            409,
            'CONFLICT',
            'Checkout recovery conflict',
          );
        return { attempt: { ...attempt, state: 'PROCESSING' } };
      }
      if (path.endsWith('/payment/status')) {
        statusCalls++;
        if (recovery === 'STATUS_UNAVAILABLE' && statusCalls === 1)
          throw new StorefrontError(503, 'UNAVAILABLE', 'Temporary error');
        return { ...attempt, state };
      }
      return { ...order, payment_status: 'PAID_AT_STORE' };
    });
    view('/shop/shop/orders/order?payment_return=1', true);
    expect(screen.getByRole('status')).toHaveTextContent('Checking payment');
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        '/shop/payment/status',
        expect.objectContaining({
          body: { order_id: 'order', access_token: token },
        }),
      ),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Checking payment');
    expect(
      screen.queryByRole('button', { name: 'Check payment status' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('WEB-TEST')).not.toBeInTheDocument();
    expect(request.mock.calls.some(([path]) => path.endsWith('/track'))).toBe(
      false,
    );
    state = 'PAID';
    expect(
      await screen.findByText('WEB-TEST', {}, { timeout: 4500 }),
    ).toBeVisible();
    expect(
      request.mock.calls.filter(([path]) => path.endsWith('/payment/recover')),
    ).toHaveLength(1);
  },
);

it('verifies payment before tracking after checkout returns without its fragment', async () => {
  const first = view();
  fireEvent.click(await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }));
  const link = await screen.findByRole('link', { name: 'ไปหน้าชำระเงิน' });
  link.addEventListener('click', (event) => event.preventDefault(), {
    once: true,
  });
  fireEvent.click(link);
  expect(link.getAttribute('href')).not.toContain(token);
  first.unmount();
  request.mockReset();
  let paid = false;
  let release: () => void = () => {};
  const recovered = new Promise<void>((resolve) => {
    release = resolve;
  });
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/payment/recover')) {
      await recovered;
      return { attempt: { ...attempt, state: 'CHECKING' } };
    }
    if (path.endsWith('/payment/status'))
      return { ...attempt, state: paid ? 'PAID' : 'CHECKING' };
    return order;
  });
  view('/shop/shop/orders/order?payment_return=1');
  expect(screen.getByRole('status')).toHaveTextContent(
    'กำลังตรวจสอบผลชำระเงิน',
  );
  expect(screen.queryByText(/รับที่:/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'ตรวจสอบสถานะชำระเงิน' }),
  ).not.toBeInTheDocument();
  release();
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/shop/payment/status',
      expect.anything(),
    ),
  );
  expect(request.mock.calls.some(([path]) => path.endsWith('/track'))).toBe(
    false,
  );
  paid = true;
  await waitFor(
    () =>
      expect(request).toHaveBeenCalledWith(
        '/shop/track',
        expect.objectContaining({
          body: { order_id: 'order', access_token: token },
        }),
      ),
    { timeout: 4500 },
  );
});

describe('payment return waiting screen', () => {
  const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_123';
  function saveReturn() {
    sessionStorage.setItem(
      'shop-payment-return:shop:order',
      JSON.stringify({
        slug: 'shop',
        orderId: 'order',
        token,
        savedAt: Date.now(),
        verifyBeforeTracking: true,
      }),
    );
  }
  const statusCalls = () =>
    request.mock.calls.filter(([path]) => path.endsWith('/payment/status'))
      .length;

  it('keeps checking an OPEN attempt briefly and opens tracking once paid', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      saveReturn();
      let state = 'OPEN';
      request.mockImplementation(async (path: string) => {
        if (path.endsWith('/payment/recover'))
          return { attempt, url: checkoutUrl };
        if (path.endsWith('/payment/status')) return { ...attempt, state };
        return { ...order, payment_status: 'PAID_AT_STORE' };
      });
      view('/shop/shop/orders/order?payment_return=1', true);
      await waitFor(() => expect(statusCalls()).toBe(1));
      await vi.advanceTimersByTimeAsync(3100);
      expect(statusCalls()).toBe(2);
      expect(screen.getByRole('status')).toHaveTextContent('Checking payment');
      expect(
        screen.queryByRole('link', { name: 'Go to payment' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Awaiting payment')).not.toBeInTheDocument();
      state = 'PAID';
      await vi.advanceTimersByTimeAsync(3100);
      expect(await screen.findByText('WEB-TEST')).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the loader and keeps checking while the attempt stays OPEN', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      saveReturn();
      request.mockImplementation(async (path: string) =>
        path.endsWith('/payment/recover')
          ? { attempt, url: checkoutUrl }
          : { ...attempt },
      );
      view('/shop/shop/orders/order?payment_return=1', true);
      await waitFor(() => expect(statusCalls()).toBe(1));
      await vi.advanceTimersByTimeAsync(16000);
      const calls = statusCalls();
      await vi.advanceTimersByTimeAsync(9000);
      expect(statusCalls()).toBeGreaterThan(calls);
      expect(screen.getByRole('status')).toHaveTextContent('Checking payment');
      expect(
        screen.queryByRole('link', { name: 'Go to payment' }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText('Awaiting payment')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the payment loader until the verified order has loaded', async () => {
    saveReturn();
    let release: (value: unknown) => void = () => {};
    const tracked = new Promise((resolve) => {
      release = resolve;
    });
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/payment/recover'))
        return { attempt: { ...attempt, state: 'PAID' } };
      if (path.endsWith('/track')) return tracked;
      return { ...attempt, state: 'PAID' };
    });
    view('/shop/shop/orders/order?payment_return=1', true);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/shop/track', expect.anything()),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Checking payment');
    expect(
      screen.queryByRole('navigation', { name: 'Order steps' }),
    ).not.toBeInTheDocument();
    release({ ...order, payment_status: 'PAID_AT_STORE' });
    expect(await screen.findByText('WEB-TEST')).toBeVisible();
    expect(screen.queryByText('Checking payment…')).not.toBeInTheDocument();
  });

  it('shows the money-taken help only after a long wait', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      saveReturn();
      request.mockImplementation(async (path: string) =>
        path.endsWith('/payment/recover')
          ? { attempt: { ...attempt, state: 'CHECKING' } }
          : { ...attempt, state: 'CHECKING' },
      );
      view('/shop/shop/orders/order?payment_return=1', true);
      await waitFor(() => expect(statusCalls()).toBe(1));
      const help =
        'If money was taken but the order is not confirmed, contact the restaurant with your order number';
      expect(screen.queryByText(help)).not.toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(61000);
      expect(await screen.findByText(help)).toBeVisible();
      expect(screen.getByRole('status')).toHaveTextContent('Checking payment');
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops and offers the storefront when the attempt expires while checking', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      saveReturn();
      let state = 'CHECKING';
      request.mockImplementation(async (path: string) =>
        path.endsWith('/payment/recover')
          ? { attempt: { ...attempt, state: 'CHECKING' } }
          : { ...attempt, state },
      );
      view('/shop/shop/orders/order?payment_return=1', true);
      await waitFor(() => expect(statusCalls()).toBe(1));
      state = 'EXPIRED';
      await vi.advanceTimersByTimeAsync(3100);
      expect(await screen.findByText('Payment session expired')).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'Back to storefront' }),
      ).toHaveAttribute('href', '/shop/shop');
      expect(screen.queryByText('Checking payment…')).not.toBeInTheDocument();
      const calls = statusCalls();
      await vi.advanceTimersByTimeAsync(9000);
      expect(statusCalls()).toBe(calls);
      expect(request.mock.calls.some(([path]) => path.endsWith('/track'))).toBe(
        false,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

it('returns a paid table order to its table orders view', async () => {
  const tablePath = `/table/11111111-1111-4111-8111-111111111111?orders=1#${'b'.repeat(64)}`;
  sessionStorage.setItem(
    'shop-payment-return:shop:order',
    JSON.stringify({
      slug: 'shop',
      orderId: 'order',
      token,
      savedAt: Date.now(),
      verifyBeforeTracking: true,
      tableReturn: tablePath,
    }),
  );
  request.mockImplementation(async (path: string) =>
    path.endsWith('/payment/recover')
      ? { attempt: { ...attempt, state: 'PAID' } }
      : order,
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter
        initialEntries={['/shop/shop/orders/order?payment_return=1']}
      >
        <Routes>
          <Route
            path="/shop/:slug/orders/:orderId"
            element={<ShopTrackingPage />}
          />
          <Route path="/table/:restaurantId" element={<TableProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByTestId('table-probe')).toHaveTextContent(tablePath);
  expect(sessionStorage.getItem('shop-payment-return:shop:order')).toBeNull();
});

it('ignores a table return path outside the table route', async () => {
  sessionStorage.setItem(
    'shop-payment-return:shop:order',
    JSON.stringify({
      slug: 'shop',
      orderId: 'order',
      token,
      savedAt: Date.now(),
      verifyBeforeTracking: true,
      tableReturn: 'https://evil.example/table/x',
    }),
  );
  request.mockImplementation(async (path: string) =>
    path.endsWith('/payment/recover')
      ? { attempt: { ...attempt, state: 'PAID' } }
      : order,
  );
  view('/shop/shop/orders/order?payment_return=1');
  expect(await screen.findByText('WEB-TEST')).toBeVisible();
});

function TableProbe() {
  const { pathname, search, hash } = useLocation();
  return <div data-testid="table-probe">{pathname + search + hash}</div>;
}

it.each([
  [
    'expired',
    { slug: 'shop', orderId: 'order', token, savedAt: Date.now() - 3600001 },
    '/shop/shop/orders/order?payment_return=1',
  ],
  [
    'future',
    { slug: 'shop', orderId: 'order', token, savedAt: Date.now() + 3600000 },
    '/shop/shop/orders/order?payment_return=1',
  ],
  [
    'mismatched shop',
    { slug: 'other', orderId: 'order', token, savedAt: Date.now() },
    '/shop/shop/orders/order?payment_return=1',
  ],
  [
    'mismatched order',
    { slug: 'shop', orderId: 'other', token, savedAt: Date.now() },
    '/shop/shop/orders/order?payment_return=1',
  ],
  [
    'missing return marker',
    { slug: 'shop', orderId: 'order', token, savedAt: Date.now() },
    '/shop/shop/orders/order',
  ],
  [
    'duplicate return marker',
    { slug: 'shop', orderId: 'order', token, savedAt: Date.now() },
    '/shop/shop/orders/order?payment_return=1&payment_return=1',
  ],
  [
    'invalid token',
    { slug: 'shop', orderId: 'order', token: 'bad', savedAt: Date.now() },
    '/shop/shop/orders/order?payment_return=1',
  ],
])('rejects %s return state', async (_name, saved, path) => {
  sessionStorage.setItem(
    'shop-payment-return:shop:order',
    JSON.stringify(saved),
  );
  view(path);
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});

it('blocks provider navigation if session storage cannot save the tracking token', async () => {
  view();
  fireEvent.click(await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }));
  const link = await screen.findByRole('link', { name: 'ไปหน้าชำระเงิน' });
  const write = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new Error('blocked');
    });
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  fireEvent(link, event);
  expect(event.defaultPrevented).toBe(true);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'ไม่สามารถบันทึกลิงก์ติดตาม',
  );
  write.mockRestore();
});

it.each(['/c/pay/', '/pay/c/', '/g/pay/'])(
  'rejects a %s provider link containing the private tracking token',
  async (pathPrefix) => {
    request.mockImplementation(async (path: string) =>
      path.endsWith('/track')
        ? order
        : {
            attempt,
            url: `https://checkout.stripe.com${pathPrefix}cs_test_123?access=${token}`,
          },
    );
    view();
    fireEvent.click(
      await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }),
    );
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'ไปหน้าชำระเงิน' }),
    ).not.toBeInTheDocument();
  },
);
it.each(['/c/pay/', '/pay/c/', '/g/pay/'])(
  'starts checkout only on request and offers a validated %s provider link',
  async (pathPrefix) => {
    const url = `https://checkout.stripe.com${pathPrefix}cs_test_123#provider%2Ffragment`;
    request.mockImplementation(async (path: string) =>
      path.endsWith('/track') ? order : { attempt, url },
    );
    view();
    const start = await screen.findByRole('button', { name: 'เริ่มชำระเงิน' });
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(start);
    expect(
      await screen.findByRole('link', { name: 'ไปหน้าชำระเงิน' }),
    ).toHaveAttribute('href', url);
    expect(request).toHaveBeenCalledWith(
      '/shop/payment/checkout',
      expect.objectContaining({
        body: { order_id: 'order', access_token: token },
      }),
    );
  },
);
it('rejects an unsafe checkout URL', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/track')
      ? order
      : { attempt, url: 'https://attacker.invalid/c/pay/cs_test_123' },
  );
  view();
  fireEvent.click(await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'ไปหน้าชำระเงิน' }),
  ).not.toBeInTheDocument();
});
it('checks payment status explicitly and refreshes the order after verified payment', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/track') ? order : { ...attempt, state: 'PAID' },
  );
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'ตรวจสอบสถานะชำระเงิน' }),
  );
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/shop/payment/status',
      expect.objectContaining({
        body: { order_id: 'order', access_token: token },
      }),
    ),
  );
  await waitFor(() =>
    expect(
      request.mock.calls.filter(([path]) => path.endsWith('/track')),
    ).toHaveLength(2),
  );
  expect(screen.getByText('ยืนยันการชำระเงินแล้ว')).toBeVisible();
});
it('offers explicit recovery and shows server errors', async () => {
  request.mockImplementation(async (path: string) => {
    if (path.endsWith('/track')) return order;
    throw new Error('ชำระเงินยังไม่พร้อม');
  });
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'กู้คืนหน้าชำระเงิน' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'ชำระเงินยังไม่พร้อม',
  );
  expect(request).toHaveBeenCalledWith(
    '/shop/payment/recover',
    expect.anything(),
  );
});
it('does not expose a checkout link after the stock hold is released', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/track')
      ? order
      : {
          attempt: { ...attempt, stock_hold_released: true },
          url: 'https://checkout.stripe.com/c/pay/cs_test_123',
        },
  );
  view();
  fireEvent.click(await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'ไปหน้าชำระเงิน' }),
  ).not.toBeInTheDocument();
});

describe('order tracking reference layout', () => {
  const line = {
    variant_id: 'v1',
    product_name: 'กะเพราหมูสับ',
    variant_name: '',
    sku: 'K',
    unit: 'จาน',
    quantity: '1.000',
    unit_price: '65.00',
    line_total: '65.00',
  };
  const tracked = {
    ...order,
    store_name: 'กะเพราพี่ต้น',
    number: 'VP-240115-0001',
    estimated_total: '80.00',
    items: [line, { ...line, variant_id: 'v2', product_name: 'ไข่ดาว' }],
    events: [
      {
        status: 'PENDING',
        message: 'received',
        created_at: '2026-11-26T03:24:00Z',
      },
      {
        status: 'PREPARING',
        message: 'cooking',
        created_at: '2026-11-26T03:26:00Z',
      },
    ],
    status: 'PREPARING',
  };

  function respond(value: unknown) {
    request.mockImplementation(async (path: string) =>
      path.endsWith('/track') ? value : attempt,
    );
  }

  it('summarises the order card with store, number, item count and total', async () => {
    respond(tracked);
    view();
    expect(
      screen.getByRole('heading', { level: 1, name: 'คำสั่งซื้อของฉัน' }),
    ).toBeVisible();
    const card = await screen.findByRole('region', {
      name: 'กะเพราพี่ต้น',
    });
    const scope = within(card);
    expect(scope.getByText('เลขที่คำสั่งซื้อ VP-240115-0001')).toBeVisible();
    expect(scope.getByText('2 รายการ')).toBeVisible();
    expect(scope.getAllByText('฿80.00')[0]).toBeVisible();
  });

  it('draws the full status timeline with text cues and times', async () => {
    respond(tracked);
    view();
    const timeline = await screen.findByRole('list', {
      name: 'สถานะคำสั่งซื้อ',
    });
    const steps = within(timeline).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    expect(steps[0]).toHaveTextContent('ได้รับคำสั่งซื้อ');
    expect(steps[0]).toHaveTextContent('เสร็จแล้ว');
    expect(steps[0].querySelector('time')).toHaveAttribute(
      'datetime',
      '2026-11-26T03:24:00Z',
    );
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(steps[1]).toHaveTextContent('สถานะปัจจุบัน');
    expect(steps[1].querySelector('time')).toHaveAttribute(
      'datetime',
      '2026-11-26T03:26:00Z',
    );
    for (const pending of steps.slice(2)) {
      expect(pending).toHaveTextContent('รอดำเนินการ');
      expect(pending.querySelector('time')).toBeNull();
    }
  });

  it('ends the timeline with the cancellation instead of pending steps', async () => {
    respond({
      ...tracked,
      status: 'CANCELLED',
      events: [
        ...tracked.events.slice(0, 1),
        {
          status: 'CANCELLED',
          message: 'cancelled',
          created_at: '2026-11-26T03:30:00Z',
        },
      ],
    });
    view();
    const timeline = await screen.findByRole('list', {
      name: 'สถานะคำสั่งซื้อ',
    });
    const steps = within(timeline).getAllByRole('listitem');
    expect(steps).toHaveLength(2);
    expect(steps[1]).toHaveTextContent('ยกเลิกแล้ว');
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(timeline).not.toHaveTextContent('รอดำเนินการ');
  });

  it('shows the store reason when an order is rejected', async () => {
    respond({
      ...tracked,
      status: 'REJECTED',
      events: [
        ...tracked.events.slice(0, 1),
        {
          status: 'REJECTED',
          message: 'วัตถุดิบหมด ขออภัยค่ะ',
          created_at: '2026-11-26T03:28:00Z',
        },
      ],
    });
    view();
    const timeline = await screen.findByRole('list', {
      name: 'สถานะคำสั่งซื้อ',
    });
    const steps = within(timeline).getAllByRole('listitem');
    expect(steps.at(-1)).toHaveTextContent('วัตถุดิบหมด ขออภัยค่ะ');
  });

  it('places a clearly labelled test-mode payment row before the order card', async () => {
    respond({
      ...tracked,
      status: 'PENDING',
      events: tracked.events.slice(0, 1),
    });
    view();
    const payment = await screen.findByRole('region', { name: 'ชำระเงิน' });
    const scope = within(payment);
    expect(scope.getByText('โหมดทดสอบ')).toBeVisible();
    expect(
      scope.getByText(
        'ระบบนี้ใช้การชำระเงินทดสอบ ยังไม่ใช่ PromptPay จริง และจะไม่มีการตัดเงินจริง',
      ),
    ).toBeVisible();
    expect(scope.getByText('ยอดชำระเงิน')).toBeVisible();
    for (const name of [
      'เริ่มชำระเงิน',
      'กู้คืนหน้าชำระเงิน',
      'ตรวจสอบสถานะชำระเงิน',
    ])
      expect(scope.getByRole('button', { name })).toBeVisible();
    const card = screen.getByRole('region', { name: 'กะเพราพี่ต้น' });
    expect(
      payment.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByRole('img', { name: /QR|PromptPay/i })).toBeNull();
    expect(document.body.textContent).not.toMatch(
      /ตรวจสอบอัตโนมัติ|verified automatically/i,
    );
  });

  it('hides payment once the order is being prepared', async () => {
    respond(tracked);
    view();
    await screen.findByRole('region', { name: 'กะเพราพี่ต้น' });
    expect(screen.queryByRole('region', { name: 'ชำระเงิน' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'อัปเดตสถานะ' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'เก็บลิงก์นี้เป็นส่วนตัว ผู้ที่มีลิงก์สามารถดูออเดอร์ได้',
      ),
    ).toBeVisible();
  });
});

it('accepts the current server DTO when the hold flag is omitted', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/track')
      ? order
      : {
          attempt: { state: 'OPEN', amount_minor: 1000, currency: 'thb' },
          url: 'https://checkout.stripe.com/c/pay/cs_test_123',
        },
  );
  view();
  fireEvent.click(await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }));
  expect(
    await screen.findByRole('link', { name: 'ไปหน้าชำระเงิน' }),
  ).toBeVisible();
});

describe('connected PromptPay status', () => {
  it('counts down to pay_by while the QR is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date('2026-12-04T03:05:00Z'));
      request.mockImplementation(async (path: string) =>
        path.endsWith('/track')
          ? order
          : {
              attempt: { ...attempt, pay_by: '2026-12-04T03:15:00Z' },
              url: 'https://checkout.stripe.com/x/pay/cs_test_123',
            },
      );
      view();
      fireEvent.click(
        await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }),
      );
      expect(await screen.findByText('เหลือเวลา 10:00')).toBeVisible();
      await vi.advanceTimersByTimeAsync(1000);
      expect(await screen.findByText('เหลือเวลา 09:59')).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'ไปหน้าชำระเงิน' }),
      ).toHaveAttribute(
        'href',
        'https://checkout.stripe.com/x/pay/cs_test_123',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows CHECKING without a new payment action and with support help', async () => {
    request.mockImplementation(async (path: string) =>
      path.endsWith('/track')
        ? order
        : { ...attempt, state: 'CHECKING', pay_by: '2026-12-04T03:15:00Z' },
    );
    view();
    fireEvent.click(
      await screen.findByRole('button', { name: 'ตรวจสอบสถานะชำระเงิน' }),
    );
    expect(
      await screen.findByText('สถานะชำระเงิน: กำลังตรวจสอบการชำระเงิน'),
    ).toBeVisible();
    expect(
      screen.getByText(
        'ถ้าถูกตัดเงินแล้วแต่สถานะยังไม่ยืนยัน กรุณาติดต่อร้านพร้อมเลขออเดอร์',
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'เริ่มชำระเงิน' }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'กู้คืนหน้าชำระเงิน' }),
    ).toBeDisabled();
    expect(screen.queryByText(/เหลือเวลา/)).toBeNull();
  });

  it('shows the restaurant-unavailable message for PAYMENTS_UNAVAILABLE', async () => {
    const { StorefrontError } = await import('../../lib/storefront-api');
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/track')) return order;
      throw new StorefrontError(
        409,
        'PAYMENTS_UNAVAILABLE',
        'restaurant payments are not ready',
      );
    });
    view();
    fireEvent.click(
      await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์',
    );
  });

  it('never offers a live checkout URL to a test-mode attempt', async () => {
    request.mockImplementation(async (path: string) =>
      path.endsWith('/track')
        ? order
        : { attempt, url: 'https://checkout.stripe.com/c/pay/cs_live_123' },
    );
    view();
    fireEvent.click(
      await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }),
    );
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'ไปหน้าชำระเงิน' }),
    ).not.toBeInTheDocument();
  });
});

describe('payment mode wording on tracking', () => {
  // Tracking reuses the storefront settings already in the query cache.
  function respondMode(mode: 'test' | 'live', url: string) {
    request.mockImplementation(async (path: string) =>
      path.endsWith('/track') ? order : { attempt, url },
    );
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    client.setQueryData(['storefront', 'shop', 'settings'], {
      accepting_orders: true,
      payment_mode: mode,
    });
    return render(
      <QueryClientProvider client={client}>
        <MemoryRouter
          initialEntries={[`/shop/shop/orders/order#access=${token}`]}
        >
          <Routes>
            <Route
              path="/shop/:slug/orders/:orderId"
              element={<ShopTrackingPage />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('drops the test badge and accepts a live checkout URL in live mode', async () => {
    respondMode('live', 'https://checkout.stripe.com/c/pay/cs_live_123');
    const payment = await screen.findByRole('region', { name: 'ชำระเงิน' });
    await waitFor(() =>
      expect(within(payment).queryByText('โหมดทดสอบ')).toBeNull(),
    );
    expect(
      within(payment).queryByText(
        'ระบบนี้ใช้การชำระเงินทดสอบ ยังไม่ใช่ PromptPay จริง และจะไม่มีการตัดเงินจริง',
      ),
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'เริ่มชำระเงิน' }));
    expect(
      await screen.findByRole('link', { name: 'ไปหน้าชำระเงิน' }),
    ).toHaveAttribute('href', 'https://checkout.stripe.com/c/pay/cs_live_123');
  });

  it('loads live settings before trusting a live URL from a direct tracking link', async () => {
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/track')) return order;
      if (path === '/shop')
        return { accepting_orders: true, payment_mode: 'live' };
      return {
        attempt,
        url: 'https://checkout.stripe.com/c/pay/cs_live_123',
      };
    });
    view();
    fireEvent.click(
      await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }),
    );
    expect(
      await screen.findByRole('link', { name: 'ไปหน้าชำระเงิน' }),
    ).toHaveAttribute('href', 'https://checkout.stripe.com/c/pay/cs_live_123');
  });

  it('never offers a test checkout URL to a live storefront', async () => {
    respondMode('live', 'https://checkout.stripe.com/c/pay/cs_test_123');
    fireEvent.click(
      await screen.findByRole('button', { name: 'เริ่มชำระเงิน' }),
    );
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(
      screen.queryByRole('link', { name: 'ไปหน้าชำระเงิน' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the test badge in test mode', async () => {
    respondMode('test', 'https://checkout.stripe.com/c/pay/cs_test_123');
    const payment = await screen.findByRole('region', { name: 'ชำระเงิน' });
    expect(await within(payment).findByText('โหมดทดสอบ')).toBeVisible();
  });
});
