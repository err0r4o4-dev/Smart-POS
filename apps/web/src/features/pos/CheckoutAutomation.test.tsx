import { fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { POSCart, POSCheckout, POSItem } from '../../lib/pos-api';
import type { PricingQuote } from '../../lib/pricing-api';
import { renderInEnglish as render } from '../../test/render';
import { CheckoutPage } from './CheckoutPage';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  pricingRequest: vi.fn(),
  mutate: vi.fn(),
  refresh: vi.fn(),
  setCart: vi.fn(),
  setMessage: vi.fn(),
  cart: undefined as POSCart | undefined,
  hasShift: true,
}));
vi.mock('./POSContext', () => ({
  usePOS: () => ({
    user: 'automation-user',
    org: 'automation-org',
    branch: 'automation-branch',
    terminal: { id: 'automation-terminal' },
    shift: mocks.hasShift ? { id: 'automation-shift' } : undefined,
    cart: mocks.cart,
    busy: false,
    mutate: mocks.mutate,
    refresh: mocks.refresh,
    setCart: mocks.setCart,
    setMessage: mocks.setMessage,
    can: () => true,
  }),
}));
vi.mock('../../lib/pos-api', async (original) => ({
  ...(await original<typeof import('../../lib/pos-api')>()),
  posRequest: mocks.request,
}));
vi.mock('../../lib/pricing-api', async (original) => ({
  ...(await original<typeof import('../../lib/pricing-api')>()),
  pricingRequest: mocks.pricingRequest,
}));
vi.mock('../loyalty/LoyaltyCheckoutControls', () => ({
  LoyaltyCheckoutControls: () => null,
}));

function quote(total = '100.00', revision = 'base-pricing'): PricingQuote {
  return {
    subtotal: '100.00',
    discount: total === '90.00' ? '10.00' : total === '0.00' ? '100.00' : '0.00',
    total,
    revision,
    lines: [],
    promotions: [],
  };
}
function payment(overrides: Partial<POSCheckout> = {}): POSCheckout {
  return {
    id: 'automation-payment',
    cart_id: 'automation-cart',
    terminal_id: 'automation-terminal',
    shift_id: 'automation-shift',
    status: 'AWAITING_PAYMENT',
    method: 'CASH',
    total: '100.00',
    received: '100.00',
    change: '0.00',
    reference: '',
    failure_code: '',
    sale_id: '',
    items: [],
    ...overrides,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.hasShift = true;
  mocks.cart = {
    id: 'automation-cart',
    branch_id: 'automation-branch',
    terminal_id: 'automation-terminal',
    cashier_id: 'automation-user',
    status: 'ACTIVE',
    revision: 7,
    stock_policy: 'MENU_ONLY',
    items: [{ variant_id: 'automation-variant', stock_policy: 'MENU_ONLY' } as POSItem],
    total: '100.00',
    review_required: false,
    pricing: quote(),
  };
  mocks.request.mockResolvedValue({ items: [], total: 0 });
  mocks.mutate.mockResolvedValue(undefined);
  mocks.pricingRequest.mockImplementation(async (_org: string, path: string) => {
    if (path === '/discount-approvals') return [{
      id: 'approved-discount',
      cart_id: 'automation-cart',
      cart_revision: 7,
      status: 'APPROVED',
      amount: '10.00',
      reason: 'Synthetic approved discount',
    }];
    if (path.startsWith('/pos/carts/')) return quote('90.00', 'discounted-pricing');
    throw new Error('Unexpected pricing route');
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')));
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const tree = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CheckoutPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, rerenderCheckout: () => view.rerender(tree()) };
}
async function ready() {
  const button = screen.getByRole('button', { name: 'Review total and prepare payment' });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}
async function selectDiscount() {
  await screen.findByRole('option', { name: /Synthetic approved discount/ });
  fireEvent.change(screen.getByRole('combobox', { name: 'Approved discount' }), {
    target: { value: 'approved-discount' },
  });
  await waitFor(() => expect(screen.getByText(/^Total 90\.00/)).toBeVisible());
}

describe('Agentic POS checkout regression', () => {
  it.each([
    ['0.30', '1.00', /Change/, '0.70'],
    ['19.99', '20.00', /Change/, '0.01'],
    ['10.00', '9.99', /Still due/, '0.01'],
    ['10.00', '10.00', /Change/, '0.00'],
  ])('PAY-01 calculates total %s received %s exactly', async (total, received, label, amount) => {
    mocks.cart!.total = total;
    setup();
    await ready();
    fireEvent.change(screen.getByLabelText('Amount received', { exact: true }), { target: { value: received } });
    expect(screen.getByRole('status')).toHaveTextContent(label);
    expect(screen.getByRole('status')).toHaveTextContent(amount);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it('PAY-02 uses the exact-amount preset without floating point conversion', async () => {
    mocks.cart!.total = '19.99';
    setup();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Exact amount \(19\.99\)/ }));
    expect(screen.getByLabelText('Amount received', { exact: true })).toHaveValue('19.99');
    expect(screen.getByRole('status')).toHaveTextContent('0.00');
  });

  it('PAY-03 binds cash checkout to cart revision and displayed server total', async () => {
    setup();
    const prepare = await ready();
    fireEvent.change(screen.getByLabelText('Amount received', { exact: true }), { target: { value: '200.00' } });
    fireEvent.click(prepare);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      '/pos/checkout',
      {
        cart_id: 'automation-cart', revision: 7, method: 'CASH', expected_total: '100.00',
        received: '200.00', pricing_revision: 'base-pricing', approval_id: '', loyalty_points: 0,
      },
      'POST', expect.any(String),
    ));
  });

  it('PAY-04 applies an approved server quote and sends its revision and approval identity', async () => {
    setup();
    const prepare = await ready();
    await selectDiscount();
    fireEvent.change(screen.getByLabelText('Amount received', { exact: true }), { target: { value: '100.00' } });
    expect(screen.getByRole('status')).toHaveTextContent('10.00');
    fireEvent.click(prepare);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(
      '/pos/checkout',
      expect.objectContaining({ expected_total: '90.00', pricing_revision: 'discounted-pricing', approval_id: 'approved-discount' }),
      'POST', expect.any(String),
    ));
    expect(screen.getByRole('combobox', { name: 'Approved discount' })).toBeDisabled();
  });

  it('PAY-05 discards an approved quote when the cart revision changes', async () => {
    const view = setup();
    await ready();
    await selectDiscount();
    mocks.cart = { ...mocks.cart!, revision: 8, total: '120.00', pricing: quote('120.00', 'new-base') };
    view.rerenderCheckout();
    await waitFor(() => expect(screen.getByText(/^Total 120\.00/)).toBeVisible());
    fireEvent.change(screen.getByLabelText('Amount received', { exact: true }), { target: { value: '120.00' } });
    fireEvent.click(await ready());
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(
      '/pos/checkout',
      expect.objectContaining({ revision: 8, expected_total: '120.00', pricing_revision: 'new-base', approval_id: '' }),
      'POST', expect.any(String),
    ));
  });

  it('PAY-06 does not invent a discount when quote loading fails', async () => {
    mocks.pricingRequest.mockImplementation(async (_org: string, path: string) => {
      if (path === '/discount-approvals') return [{ id: 'approved-discount', cart_id: 'automation-cart', cart_revision: 7, status: 'APPROVED', amount: '10.00', reason: 'Synthetic approved discount' }];
      throw new Error('Synthetic quote unavailable');
    });
    setup();
    await ready();
    await screen.findByRole('option', { name: /Synthetic approved discount/ });
    fireEvent.change(screen.getByRole('combobox', { name: 'Approved discount' }), { target: { value: 'approved-discount' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Synthetic quote unavailable');
    expect(screen.getByText(/^Total 100\.00/)).toBeVisible();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it('PAY-07 retries an uncertain prepare with exactly the same body and idempotency key', async () => {
    setup();
    const prepare = await ready();
    fireEvent.change(screen.getByLabelText('Amount received', { exact: true }), { target: { value: '100.00' } });
    fireEvent.click(prepare);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1));
    const [path, body, method, key] = mocks.mutate.mock.calls[0];
    expect(key).toMatch(/^[0-9a-f-]{36}$/i);
    expect(screen.getByLabelText('Amount received', { exact: true })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Payment method' })).toBeDisabled();
    fireEvent.click(prepare);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(2));
    expect(mocks.mutate.mock.calls[1]).toEqual([path, body, method, key]);
    expect(mocks.setCart).not.toHaveBeenCalled();
  });

  it.each(['QR_MANUAL', 'BANK_TRANSFER_MANUAL'])('PAY-08 prepares %s using the exact payable amount', async (method) => {
    setup();
    const prepare = await ready();
    fireEvent.change(screen.getByRole('combobox', { name: 'Payment method' }), { target: { value: method } });
    expect(screen.queryByLabelText('Amount received', { exact: true })).not.toBeInTheDocument();
    fireEvent.click(prepare);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(
      '/pos/checkout', expect.objectContaining({ method, received: '100.00', expected_total: '100.00' }), 'POST', expect.any(String),
    ));
  });

  it('PAY-09 records a zero-net sale with NONE and no new funds', async () => {
    mocks.cart!.total = '0.00';
    mocks.cart!.pricing = quote('0.00');
    setup();
    fireEvent.click(await ready());
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(
      '/pos/checkout', expect.objectContaining({ method: 'NONE', received: '0.00', expected_total: '0.00' }), 'POST', expect.any(String),
    ));
  });

  it.each(['QR_MANUAL', 'BANK_TRANSFER_MANUAL'] as const)('PAY-10 requires both funds acknowledgement and reference for %s', async (method) => {
    mocks.request.mockResolvedValue({ items: [payment({ method })], total: 1 });
    setup();
    const confirm = await screen.findByRole('button', { name: 'Confirm actual funds received' });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I verified that actual funds were received' }));
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Payment reference', { exact: true }), { target: { value: '   ' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Payment reference', { exact: true }), { target: { value: 'SYNTHETIC-REFERENCE' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      '/pos/payments/automation-payment/confirm', { acknowledged: true, reference: 'SYNTHETIC-REFERENCE' }, 'POST', expect.any(String),
    ));
  });

  it('PAY-11 completes a confirmed sale and clears its cart only after success', async () => {
    mocks.request.mockResolvedValue({ items: [payment({ status: 'CONFIRMED' })], total: 1 });
    mocks.mutate.mockResolvedValue(payment({ status: 'COMPLETED', sale_id: 'automation-sale' }));
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Save sale' }));
    expect(await screen.findByRole('link', { name: 'View sale and print receipt' })).toHaveAttribute('href', '/sales/automation-sale');
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith('/pos/checkouts/automation-payment/complete', {});
    expect(mocks.setCart).toHaveBeenCalledWith('');
  });

  it('PAY-12 retries only completion for a reconciliation-required payment without collecting funds again', async () => {
    mocks.request.mockResolvedValue({ items: [payment({ status: 'RECONCILIATION_REQUIRED', failure_code: 'SYNTHETIC_STOCK_CONFLICT' })], total: 1 });
    setup();
    const retry = await screen.findByRole('button', { name: 'Retry saving the same sale' });
    expect(screen.queryByRole('button', { name: 'Confirm actual funds received' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Review total and prepare payment' })).not.toBeInTheDocument();
    fireEvent.click(retry);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith('/pos/checkouts/automation-payment/complete', {}));
    expect(mocks.setCart).not.toHaveBeenCalled();
    expect(retry).toBeInTheDocument();
  });

  it.each(['empty cart', 'missing shift'])('PAY-13 prevents preparing checkout with %s', async (condition) => {
    if (condition === 'empty cart') mocks.cart!.items = [];
    else mocks.hasShift = false;
    setup();
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    const prepare = screen.getByRole('button', { name: 'Review total and prepare payment' });
    expect(prepare).toBeDisabled();
    fireEvent.click(prepare);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});
