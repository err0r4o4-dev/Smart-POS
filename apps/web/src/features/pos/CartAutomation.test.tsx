import { fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { POSCart, POSItem } from '../../lib/pos-api';
import { renderInEnglish as render } from '../../test/render';
import { POSTerminalPage } from './POSTerminalPage';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  mutate: vi.fn(),
  refresh: vi.fn(),
  setMessage: vi.fn(),
  setCart: vi.fn(),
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
    loading: false,
    error: '',
    mutate: mocks.mutate,
    refresh: mocks.refresh,
    setMessage: mocks.setMessage,
    setCart: mocks.setCart,
  }),
}));
vi.mock('../../lib/pos-api', async (original) => ({
  ...(await original<typeof import('../../lib/pos-api')>()),
  posRequest: mocks.request,
}));
vi.mock('../customers/CustomerPicker', () => ({ CustomerPicker: () => null }));
vi.mock('../quality/BatchPicker', () => ({ CartBatchPicker: () => null }));

const dish: POSItem = {
  variant_id: 'dish-variant',
  product_name: 'Automation Soup',
  variant_name: 'Regular',
  sku: 'AUTO-SOUP',
  barcode: 'AUTO-001',
  unit: 'bowl',
  unit_type: 'COUNT',
  unit_price: '19.99',
  quantity: '1',
  line_total: '19.99',
  available: null,
  stock_policy: 'MENU_ONLY',
  product_status: 'ACTIVE',
  variant_status: 'ACTIVE',
  unit_status: 'ACTIVE',
  saleable: true,
  price_changed: false,
  previous_price: '19.99',
};
const tea: POSItem = {
  ...dish,
  variant_id: 'tea-variant',
  product_name: 'Automation Tea',
  sku: 'AUTO-TEA',
  barcode: 'AUTO-002',
};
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
    items: [{ ...dish }],
    total: '19.99',
    review_required: false,
  };
  mocks.mutate.mockResolvedValue(undefined);
  mocks.request.mockImplementation(async (_org: string, path: string) => ({
    items: path.startsWith('/pos/products') ? [{ ...dish }, { ...tea }] : [],
    total: path.startsWith('/pos/products') ? 2 : 0,
  }));
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')));
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <POSTerminalPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Agentic POS catalog and cart regression', () => {
  it('CART-01 adds the same variant by incrementing quantity without duplicate lines', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Add AUTO-SOUP' }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      '/pos/carts/automation-cart',
      { revision: 7, items: [{ variant_id: dish.variant_id, quantity: '2.000', batch_id: undefined, batch_verified: undefined }] },
      'PATCH',
    ));
  });

  it('CART-02 adds another menu item with no stock balance', async () => {
    setup();
    const add = await screen.findByRole('button', { name: 'Add AUTO-TEA' });
    expect(add).toBeEnabled();
    fireEvent.click(add);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(
      '/pos/carts/automation-cart',
      {
        revision: 7,
        items: [
          { variant_id: dish.variant_id, quantity: '1', batch_id: undefined, batch_verified: undefined },
          { variant_id: tea.variant_id, quantity: '1', batch_id: null, batch_verified: false },
        ],
      },
      'PATCH',
    ));
  });

  it('CART-03 deletes only the selected line and preserves the other line batch data', async () => {
    mocks.cart!.items.push({ ...tea, batch_id: null, batch_verified: false });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Delete AUTO-SOUP' }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      '/pos/carts/automation-cart',
      { revision: 7, items: [{ variant_id: tea.variant_id, quantity: '1', batch_id: null, batch_verified: false }] },
      'PATCH',
    ));
  });

  it('CART-04 clears all lines using the current cart revision', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Clear cart' }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      '/pos/carts/automation-cart', { revision: 7, items: [] }, 'PATCH',
    ));
  });

  it.each(['0', '-1', '0.5', '1.0001', '1e2', 'NaN', '', '1000001'])(
    'CART-05 rejects invalid COUNT quantity "%s" without writing',
    (quantity) => {
      setup();
      const input = screen.getByRole('textbox', { name: 'Quantity for AUTO-SOUP' });
      fireEvent.change(input, { target: { value: quantity } });
      fireEvent.blur(input);
      expect(mocks.mutate).not.toHaveBeenCalled();
      expect(mocks.setMessage).toHaveBeenCalledTimes(1);
    });

  it('CART-06 accepts exact fractional quantity for a weight-based item', async () => {
    mocks.cart!.items[0].unit_type = 'WEIGHT';
    setup();
    const input = screen.getByRole('textbox', { name: 'Quantity for AUTO-SOUP' });
    fireEvent.change(input, { target: { value: '1.125' } });
    fireEvent.blur(input);
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledWith(
      '/pos/carts/automation-cart',
      { revision: 7, items: [expect.objectContaining({ variant_id: dish.variant_id, quantity: '1.125' })] },
      'PATCH',
    ));
  });

  it('CART-07 blocks checkout and cart mutations when empty', () => {
    mocks.cart!.items = [];
    mocks.cart!.total = '0.00';
    setup();
    for (const name of ['Go to checkout', 'Clear cart', 'Hold cart']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it('CART-08 blocks item entry and checkout without an open shift', async () => {
    mocks.hasShift = false;
    setup();
    expect(await screen.findByRole('button', { name: 'Add AUTO-SOUP' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add by barcode' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Go to checkout' })).toBeDisabled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it('CART-09 reports an unknown barcode without adding a fabricated product', async () => {
    mocks.request.mockImplementation(async (_org: string, path: string) => {
      if (path.startsWith('/pos/barcodes/')) throw new Error('Synthetic not found');
      return { items: [], total: 0 };
    });
    setup();
    fireEvent.change(screen.getByRole('textbox', { name: 'Scan barcode' }), {
      target: { value: 'UNKNOWN-CODE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add by barcode' }));
    await waitFor(() => expect(mocks.setMessage).toHaveBeenCalledWith(expect.stringMatching(/barcode not found/i)));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it('CART-10 URL-encodes a submitted product search', async () => {
    setup();
    const search = screen.getByRole('textbox', { name: 'Search products' });
    fireEvent.change(search, { target: { value: 'soup & tea' } });
    fireEvent.submit(search.closest('form')!);
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(
      'automation-org',
      '/pos/products?terminal_id=automation-terminal&search=soup%20%26%20tea&category_id=',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
  });

  it('CART-11 detaches the active cart only after a successful hold', async () => {
    mocks.mutate.mockResolvedValue({ id: 'automation-cart', status: 'HELD' });
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Hold cart' }));
    await waitFor(() => expect(mocks.setCart).toHaveBeenCalledWith(''));
    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith('/pos/carts/automation-cart/hold', { revision: 7 });
    expect(mocks.setMessage).toHaveBeenCalled();
  });

  it('CART-12 retains the active cart when hold result is uncertain', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Hold cart' }));
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1));
    expect(mocks.setCart).not.toHaveBeenCalled();
    expect(mocks.setMessage).not.toHaveBeenCalled();
  });

  it('CART-13 prevents adding a currently unavailable product', async () => {
    mocks.request.mockResolvedValue({ items: [{ ...dish, saleable: false }], total: 1 });
    setup();
    expect(await screen.findByRole('button', { name: 'Add AUTO-SOUP' })).toBeDisabled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
});
