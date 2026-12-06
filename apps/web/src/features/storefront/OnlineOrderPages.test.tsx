import { render } from '../../test/render';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import {
  OnlineOrderPage,
  OnlineOrdersPage,
  StorefrontSettingsPage,
} from './OnlineOrderPages';

const mocks = vi.hoisted(() => ({
  manage: true,
  denied: [] as string[],
  request: vi.fn(),
}));
vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: { session: { user: { id: 'user' }, csrf_token: 'csrf' } },
  }),
}));
vi.mock('../../app/OrganizationProvider', () => ({
  useOrganization: () => ({
    context: { organization: { id: 'org', name: 'ร้านทดสอบ' } },
    branchID: 'branch',
    can: (permission: string) =>
      permission === 'online_orders.read' ||
      (mocks.manage && !mocks.denied.includes(permission)),
  }),
}));
vi.mock('../../lib/pos-api', async (original) => ({
  ...(await original<typeof import('../../lib/pos-api')>()),
  posRequest: mocks.request,
}));
const terminal = {
  id: 'terminal',
  name: 'เครื่องขายหลัก',
  code: 'POS',
  branch_id: 'branch',
  stock_location_id: 'shelf',
  status: 'ACTIVE',
};
const order = {
  id: 'order',
  number: 'WEB-TEST',
  status: 'PENDING',
  payment_status: 'UNPAID',
  customer_name: 'ลูกค้าทดสอบ',
  contact_phone: '0812345678',
  store_name: 'ร้านทดสอบ',
  store_phone: '020000000',
  pickup_instructions: 'รับหน้าเคาน์เตอร์',
  estimated_total: '2.00',
  final_total: null,
  receipt_number: null,
  revision: 1,
  created_at: '2026-10-11T00:00:00Z',
  expires_at: '2026-10-13T00:00:00Z',
  items: [],
  events: [],
};
function view(settings = false, orderList = false, listingsOnly = false) {
  return render(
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
      <MemoryRouter
        initialEntries={[
          settings
            ? '/settings/storefront'
            : orderList
              ? '/orders'
              : '/orders/order',
        ]}
      >
        <Routes>
          <Route
            path="/settings/storefront"
            element={<StorefrontSettingsPage listingsOnly={listingsOnly} />}
          />
          <Route path="/orders/:orderId" element={<OnlineOrderPage />} />
          <Route path="/orders" element={<OnlineOrdersPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  mocks.manage = true;
  mocks.denied = [];
  mocks.request.mockReset();
  mocks.request.mockImplementation(async (_org: string, path: string) =>
    path.startsWith('/pos/terminals') ? { items: [terminal] } : order,
  );
});
it('filters the order table through a single status dropdown', async () => {
  mocks.request.mockResolvedValue({ items: [order], total: 1, page_size: 20 });
  view(false, true);

  expect(await screen.findByRole('link', { name: 'WEB-TEST' })).toBeVisible();
  expect(screen.getByRole('table')).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', { name: 'กรองสถานะ' }), {
    target: { value: 'READY' },
  });
  await waitFor(() =>
    expect(mocks.request).toHaveBeenLastCalledWith(
      'org',
      '/online-orders?branch_id=branch&status=READY&page=1',
      expect.anything(),
    ),
  );
});
it('shows the same paid ticket in the order list and order detail', async () => {
  const paid = {
    ...order,
    payment_status: 'PAID_AT_STORE',
    queue_number: '003',
  };
  mocks.request.mockImplementation(async (_org: string, path: string) => {
    if (path.startsWith('/pos/terminals')) return { items: [terminal] };
    if (path === '/online-orders/order') return paid;
    return {
      items: [paid, { ...order, id: 'unpaid', queue_number: '002' }],
      total: 2,
      page_size: 20,
    };
  });
  view(false, true);
  expect(await screen.findByText('เลขคิว: 003')).toBeVisible();
  expect(screen.queryByText('เลขคิว: 002')).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('link', { name: 'WEB-TEST' })[0]);
  expect(await screen.findByText('เลขคิว: 003')).toBeVisible();
});
it('allows initial store setup when settings do not exist', async () => {
  mocks.request.mockImplementation(
    async (_org: string, path: string, options: { method?: string }) => {
      if (path.startsWith('/pos/terminals')) return { items: [terminal] };
      if (path === '/storefront' && options.method !== 'PUT')
        throw new ApiError(404, 'Not configured');
      return {};
    },
  );
  view(true);
  const save = await screen.findByRole('button', { name: 'บันทึกการตั้งค่า' });
  expect(
    screen.getAllByText(/ออเดอร์ใหม่จะกันจำนวนสินค้าไว้จนหมดอายุ/)[0],
  ).toBeVisible();
  expect(save).toBeEnabled();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByLabelText('URL หน้าร้าน')).toHaveAttribute('readonly');
  fireEvent.change(screen.getByLabelText(/เครื่องขาย \/ สาขา/), {
    target: { value: 'terminal' },
  });
  fireEvent.click(screen.getByRole('checkbox', { name: 'ก๋วยเตี๋ยว' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'เครื่องดื่ม' }));
  fireEvent.click(save);
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/storefront',
      expect.objectContaining({
        method: 'PUT',
        csrf: 'csrf',
        body: expect.objectContaining({
          terminal_id: 'terminal',
          category_codes: ['noodles', 'drinks'],
          revision: 0,
        }),
      }),
    ),
  );
});
it('omits slug so the server can generate it', async () => {
  mocks.request.mockImplementation(
    async (_org: string, path: string, options: { method?: string }) => {
      if (path.startsWith('/pos/terminals')) return { items: [terminal] };
      if (path === '/storefront' && options.method !== 'PUT')
        throw new ApiError(404, 'Not configured');
      return {};
    },
  );
  view(true);
  const save = await screen.findByRole('button', { name: 'บันทึกการตั้งค่า' });
  fireEvent.change(screen.getByLabelText(/เครื่องขาย \/ สาขา/), {
    target: { value: 'terminal' },
  });
  fireEvent.click(save);
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/storefront',
      expect.objectContaining({
        method: 'PUT',
        body: expect.not.objectContaining({ slug: expect.anything() }),
      }),
    ),
  );
});

it('loads categories and can clear them without publishing a restaurant draft', async () => {
  mocks.request.mockImplementation(async (_org: string, path: string) =>
    path.startsWith('/pos/terminals') || path.startsWith('/storefront/products')
      ? { items: [] }
      : {
          slug: 'draft',
          name: 'Draft',
          revision: 2,
          category_codes: ['noodles'],
        },
  );
  view(true);
  const noodles = await screen.findByRole('checkbox', { name: 'ก๋วยเตี๋ยว' });
  expect(noodles).toBeChecked();
  fireEvent.click(noodles);
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/storefront',
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          category_codes: [],
          published: false,
          revision: 2,
        }),
      }),
    ),
  );
});
it('round-trips delivery settings including explicit disabled and zero fee values', async () => {
  mocks.request.mockImplementation(
    async (_org: string, path: string, options: { method?: string }) => {
      if (path.startsWith('/pos/terminals')) return { items: [terminal] };
      if (path === '/storefront' && options.method === 'PUT') return {};
      if (path === '/storefront')
        return {
          slug: 'test-shop',
          name: 'ร้านทดสอบ',
          description: '',
          contact_phone: '',
          pickup_instructions: '',
          delivery_enabled: true,
          shipping_fee: '25.00',
          terminal_id: 'terminal',
          published: true,
          accepting_orders: true,
          revision: 2,
        };
      return { items: [] };
    },
  );
  view(true);
  const delivery = await screen.findByLabelText('เปิดรับออเดอร์จัดส่ง');
  expect(delivery).toBeChecked();
  fireEvent.click(delivery);
  fireEvent.change(screen.getByDisplayValue('25.00'), {
    target: { value: '0.00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/storefront',
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          delivery_enabled: false,
          shipping_fee: '0.00',
        }),
      }),
    ),
  );
  expect(await screen.findByText('บันทึกการตั้งค่าหน้าร้านแล้ว')).toBeVisible();
});
it('lets staff mark a published menu item sold out', async () => {
  mocks.request.mockImplementation(
    async (_org: string, path: string, options: { method?: string }) => {
      if (path.startsWith('/pos/terminals')) return { items: [terminal] };
      if (path.startsWith('/storefront/products?'))
        return {
          items: [
            {
              variant_id: 'variant-1',
              product_name: 'กาแฟ',
              variant_name: 'ร้อน',
              sku: 'COFFEE-1',
              unit: 'แก้ว',
              unit_type: 'COUNT',
              unit_price: '50.00',
              available: null,
              stock_policy: 'MENU_ONLY',
              saleable: true,
              published: true,
              is_sold_out: false,
            },
          ],
          total: 1,
          page: 1,
          page_size: 24,
        };
      if (path === '/storefront' && options.method === 'PUT') return {};
      if (path === '/storefront')
        return {
          slug: 'test-shop',
          name: 'ร้านทดสอบ',
          description: '',
          contact_phone: '',
          pickup_instructions: '',
          delivery_enabled: false,
          shipping_fee: '0.00',
          terminal_id: 'terminal',
          published: true,
          accepting_orders: true,
          revision: 2,
        };
      return {};
    },
  );
  view(true, false, true);
  await screen.findByText('กาแฟ');
  fireEvent.click(screen.getByRole('button', { name: 'ทำเครื่องหมายหมด' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/storefront/products/variant-1',
      expect.objectContaining({
        method: 'PUT',
        body: { published: true, is_sold_out: true, revision: 2 },
      }),
    ),
  );
});
it('does not show a saved status when storefront settings fail to save', async () => {
  mocks.request.mockImplementation(
    async (_org: string, path: string, options: { method?: string }) => {
      if (path.startsWith('/pos/terminals')) return { items: [terminal] };
      if (path === '/storefront' && options.method === 'PUT')
        throw new ApiError(500, 'บันทึกไม่สำเร็จ');
      if (path === '/storefront')
        return {
          slug: 'test-shop',
          name: 'ร้านทดสอบ',
          description: '',
          contact_phone: '',
          pickup_instructions: '',
          delivery_enabled: false,
          shipping_fee: '0.00',
          terminal_id: 'terminal',
          published: false,
          accepting_orders: false,
          revision: 2,
        };
      return { items: [] };
    },
  );
  view(true);
  fireEvent.click(
    await screen.findByRole('button', { name: 'บันทึกการตั้งค่า' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('บันทึกไม่สำเร็จ');
  expect(
    screen.queryByText('บันทึกการตั้งค่าหน้าร้านแล้ว'),
  ).not.toBeInTheDocument();
});
it('does not turn settings permission failure into a create form', async () => {
  mocks.request.mockImplementation(async (_org: string, path: string) => {
    if (path === '/storefront') throw new ApiError(403, 'ไม่มีสิทธิ์');
    return { items: [terminal] };
  });
  view(true);
  expect(await screen.findByRole('alert')).toHaveTextContent('ไม่มีสิทธิ์');
  expect(
    screen.queryByRole('button', { name: 'บันทึกการตั้งค่า' }),
  ).not.toBeInTheDocument();
});
it('saves a separate online terminal without replacing the front terminal', async () => {
  const backTerminal = {
    ...terminal,
    id: 'back-terminal',
    name: 'เครื่องขายหลังร้าน',
    code: 'ONLINE',
    stock_location_id: 'warehouse',
  };
  mocks.request.mockImplementation(
    async (_org: string, path: string, options: { method?: string }) => {
      if (path.startsWith('/pos/terminals'))
        return { items: [terminal, backTerminal] };
      if (path === '/storefront' && options.method !== 'PUT')
        throw new ApiError(404, 'Not configured');
      return {};
    },
  );
  view(true);
  await screen.findByRole('button', { name: 'บันทึกการตั้งค่า' });
  expect(screen.getByLabelText('URL หน้าร้าน')).toHaveAttribute('readonly');
  fireEvent.change(screen.getByLabelText(/เครื่องขาย \/ สาขา/), {
    target: { value: 'terminal' },
  });
  fireEvent.change(screen.getByLabelText(/เครื่องขายออนไลน์จากคลังหลังร้าน/), {
    target: { value: 'back-terminal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/storefront',
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          terminal_id: 'terminal',
          online_terminal_id: 'back-terminal',
        }),
      }),
    ),
  );
});
it('loads the stored online source and clears it when the front terminal changes', async () => {
  const backTerminal = {
    ...terminal,
    id: 'back-terminal',
    name: 'เครื่องขายหลังร้าน',
    stock_location_id: 'warehouse',
  };
  mocks.request.mockImplementation(async (_org: string, path: string) => {
    if (path.startsWith('/pos/terminals'))
      return { items: [terminal, backTerminal] };
    if (path === '/storefront')
      return {
        slug: 'test-shop',
        name: 'ร้านทดสอบ',
        terminal_id: 'terminal',
        online_terminal_id: 'back-terminal',
        revision: 2,
      };
    return { items: [] };
  });
  view(true);
  const selector = await screen.findByRole('combobox', {
    name: /เครื่องขายออนไลน์จากคลังหลังร้าน/,
  });
  expect(selector).toHaveValue('back-terminal');
  expect(
    within(selector).queryByRole('option', { name: /เครื่องขายหลัก/ }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/เครื่องขาย \/ สาขา/), {
    target: { value: 'back-terminal' },
  });
  expect(selector).toHaveValue('');
  expect(
    within(selector).queryByRole('option', { name: /เครื่องขายหลังร้าน/ }),
  ).not.toBeInTheDocument();
});
it('sends an explicit shared source and preserves the choice after a conflict', async () => {
  const backTerminal = {
    ...terminal,
    id: 'back-terminal',
    name: 'เครื่องขายหลังร้าน',
    stock_location_id: 'warehouse',
  };
  mocks.request.mockImplementation(
    async (_org: string, path: string, options: { method?: string }) => {
      if (path.startsWith('/pos/terminals'))
        return { items: [terminal, backTerminal] };
      if (path === '/storefront' && options.method === 'PUT')
        throw new ApiError(409, 'ยังมีออเดอร์ค้างอยู่');
      if (path === '/storefront')
        return {
          slug: 'test-shop',
          name: 'ร้านทดสอบ',
          terminal_id: 'terminal',
          online_terminal_id: 'back-terminal',
          revision: 2,
        };
      return { items: [] };
    },
  );
  view(true);
  const selector = await screen.findByRole('combobox', {
    name: /เครื่องขายออนไลน์จากคลังหลังร้าน/,
  });
  fireEvent.change(selector, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกการตั้งค่า' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'ยังมีออเดอร์ค้างอยู่',
  );
  expect(selector).toHaveValue('');
  expect(mocks.request).toHaveBeenCalledWith(
    'org',
    '/storefront',
    expect.objectContaining({
      method: 'PUT',
      body: expect.objectContaining({
        terminal_id: 'terminal',
        online_terminal_id: '',
      }),
    }),
  );
});
it('requires a visible reason to reject and sends the current order revision', async () => {
  view();
  const reject = await screen.findByRole('button', { name: 'ปฏิเสธออเดอร์' });
  expect(reject).toBeDisabled();
  fireEvent.change(screen.getByLabelText('ข้อความถึงลูกค้า (ลูกค้ามองเห็น)'), {
    target: { value: 'สินค้าไม่พร้อม' },
  });
  fireEvent.click(reject);
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/online-orders/order/status',
      expect.objectContaining({
        body: { status: 'REJECTED', message: 'สินค้าไม่พร้อม', revision: 1 },
      }),
    ),
  );
  expect(
    screen.queryByRole('button', { name: /สำเร็จ/ }),
  ).not.toBeInTheDocument();
});
it('keeps read-only access without mutation controls', async () => {
  mocks.manage = false;
  view();
  expect(await screen.findByText('WEB-TEST')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'เริ่มเตรียมสินค้า' }),
  ).not.toBeInTheDocument();
});
it.each([
  ['PENDING', 'เริ่มเตรียมสินค้า'],
  ['PREPARING', 'แจ้งพร้อมรับสินค้า'],
])('requires verified payment before advancing %s', async (status, label) => {
  mocks.request.mockResolvedValue({ ...order, status });
  view();
  const advance = await screen.findByRole('button', { name: label });
  expect(advance).toBeDisabled();
  fireEvent.change(screen.getByLabelText('ข้อความถึงลูกค้า (ลูกค้ามองเห็น)'), {
    target: { value: 'ขอยกเลิก' },
  });
  expect(screen.getByRole('button', { name: 'ยกเลิกออเดอร์' })).toBeEnabled();
});
it('allows preparing an order with verified payment', async () => {
  mocks.request.mockResolvedValue({
    ...order,
    payment_status: 'PAID_AT_STORE',
  });
  view();
  expect(
    await screen.findByRole('button', { name: 'เริ่มเตรียมสินค้า' }),
  ).toBeEnabled();
});
it.each([
  ['PENDING', 'เริ่มเตรียมสินค้า'],
  ['PREPARING', 'แจ้งพร้อมรับสินค้า'],
])('lets staff advance an unpaid cash order from %s', async (status, label) => {
  mocks.request.mockResolvedValue({
    ...order,
    status,
    payment_method: 'CASH',
  });
  view();
  expect(await screen.findByRole('button', { name: label })).toBeEnabled();
  expect(screen.getByText('ชำระเงินสดตอนรับอาหาร')).toBeVisible();
});
const readyCash = {
  ...order,
  status: 'READY',
  fulfillment: 'PICKUP',
  payment_method: 'CASH',
  estimated_total: '80.00',
  revision: 6,
};
it('collects cash with the received amount and change, then refreshes', async () => {
  let settled = false;
  mocks.request.mockImplementation(async (_org: string, path: string) => {
    if (path.endsWith('/settle-cash')) {
      settled = true;
      return { change: '20.00' };
    }
    return settled
      ? {
          ...readyCash,
          status: 'COMPLETED',
          payment_status: 'PAID_AT_STORE',
          revision: 7,
        }
      : readyCash;
  });
  view();
  const received = await screen.findByLabelText('รับเงินสด (บาท)');
  const collect = screen.getByRole('button', {
    name: 'รับเงินสดและปิดยอด',
  });
  fireEvent.change(received, { target: { value: '50' } });
  expect(collect).toBeDisabled();
  expect(screen.getByText('รับเงินไม่พอ')).toBeVisible();
  fireEvent.change(received, { target: { value: '100' } });
  expect(screen.getByText('เงินทอน ฿20.00')).toBeVisible();
  fireEvent.click(collect);
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/online-orders/order/settle-cash',
      expect.objectContaining({
        method: 'POST',
        csrf: 'csrf',
        body: { revision: 6, received: '100.00' },
      }),
    ),
  );
  expect(await screen.findByText('สำเร็จ')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'รับเงินสดและปิดยอด' }),
  ).not.toBeInTheDocument();
});
it('never sends a cash order to the repricing POS recovery page', async () => {
  mocks.request.mockResolvedValue(readyCash);
  view();
  await screen.findByRole('button', { name: 'รับเงินสดและปิดยอด' });
  expect(screen.queryByRole('link', { name: /POS/ })).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'ส่งมอบและปิดยอด' }),
  ).not.toBeInTheDocument();
});
it('sends existing unpaid pickup orders to their own recovery page', async () => {
  mocks.request.mockResolvedValue({
    ...order,
    status: 'READY',
    fulfillment: 'PICKUP',
  });
  view();
  expect(
    await screen.findByRole('link', { name: 'ลูกค้ามารับ · เปิดเข้า POS' }),
  ).toHaveAttribute('href', '/pos/recovery/online-order/order');
  expect(
    screen.queryByRole('button', { name: /สำเร็จ/ }),
  ).not.toBeInTheDocument();
});

const paidPickup = {
  ...order,
  status: 'READY',
  payment_status: 'PAID_AT_STORE',
  fulfillment: 'PICKUP',
  revision: 4,
};
it.each([
  ['paid pickup', paidPickup],
  [
    'unpaid delivery',
    { ...paidPickup, payment_status: 'UNPAID', fulfillment: 'DELIVERY' },
  ],
  [
    'unknown fulfillment',
    { ...paidPickup, payment_status: 'UNPAID', fulfillment: undefined },
  ],
])('hides the legacy POS link for %s', async (_name, fixture) => {
  mocks.request.mockResolvedValue(fixture);
  view();
  await screen.findByText('WEB-TEST');
  expect(screen.queryByRole('link', { name: /POS/ })).not.toBeInTheDocument();
});
it('settles a paid pickup using its revision and refreshes the order', async () => {
  let settled = false;
  mocks.request.mockImplementation(async (_org: string, path: string) => {
    if (path.endsWith('/settle-prepaid')) {
      settled = true;
      return {};
    }
    return settled
      ? { ...paidPickup, status: 'COMPLETED', revision: 5 }
      : paidPickup;
  });
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'ส่งมอบและปิดยอด' }),
  );
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      'org',
      '/online-orders/order/settle-prepaid',
      expect.objectContaining({
        method: 'POST',
        csrf: 'csrf',
        body: { revision: 4 },
      }),
    ),
  );
  expect(await screen.findByText('สำเร็จ')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'ส่งมอบและปิดยอด' }),
  ).not.toBeInTheDocument();
});
it('completes a paid delivery in one click and refreshes the order', async () => {
  const delivery = { ...paidPickup, fulfillment: 'DELIVERY' };
  let completed = false;
  mocks.request.mockImplementation(async (_org: string, path: string) => {
    if (path.endsWith('/settle-prepaid')) {
      completed = true;
      return {};
    }
    return completed
      ? { ...delivery, status: 'COMPLETED', revision: 5 }
      : delivery;
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: 'สำเร็จ' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'สำเร็จ' })).toBeNull(),
  );
  expect(await screen.findByText('สำเร็จ')).toBeVisible();
  expect(mocks.request).toHaveBeenCalledWith(
    'org',
    '/online-orders/order/settle-prepaid',
    expect.objectContaining({ method: 'POST', body: { revision: 4 } }),
  );
});
it('shows a settlement failure and allows retry after refreshing the order', async () => {
  mocks.request.mockImplementation(async (_org: string, path: string) => {
    if (path.endsWith('/settle-prepaid'))
      throw new ApiError(409, 'กรุณาเปิดกะก่อน');
    return paidPickup;
  });
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'ส่งมอบและปิดยอด' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('กรุณาเปิดกะก่อน');
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'ส่งมอบและปิดยอด' }),
    ).toBeEnabled(),
  );
  expect(
    mocks.request.mock.calls.filter(
      ([, path]) => path === '/online-orders/order',
    ).length,
  ).toBeGreaterThan(1);
});
it('prevents duplicate settlement while the request is pending', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  mocks.request.mockImplementation(async (_org: string, path: string) =>
    path.endsWith('/settle-prepaid') ? pending : paidPickup,
  );
  view();
  const settle = await screen.findByRole('button', { name: 'ส่งมอบและปิดยอด' });
  fireEvent.click(settle);
  await waitFor(() => expect(settle).toBeDisabled());
  fireEvent.click(settle);
  expect(
    mocks.request.mock.calls.filter(([, path]) =>
      path.endsWith('/settle-prepaid'),
    ),
  ).toHaveLength(1);
  finish({});
  await waitFor(() => expect(settle).toBeEnabled());
});
it.each([
  ['unpaid', { payment_status: 'UNPAID' }],
  ['unpaid delivery', { fulfillment: 'DELIVERY', payment_status: 'UNPAID' }],
  ['unknown fulfillment', { fulfillment: undefined }],
  ['not ready', { status: 'PREPARING' }],
  ['linked cart', { cart_id: 'cart' }],
])('does not offer settlement for %s', async (_name, overrides) => {
  mocks.request.mockResolvedValue({ ...paidPickup, ...overrides });
  view();
  await screen.findByText('WEB-TEST');
  expect(
    screen.queryByRole('button', { name: /^(ส่งมอบและปิดยอด|สำเร็จ)$/ }),
  ).not.toBeInTheDocument();
});
it.each(['online_orders.manage', 'pos.cart.manage', 'pos.checkout'])(
  'requires %s to offer settlement',
  async (permission) => {
    mocks.denied = [permission];
    mocks.request.mockResolvedValue(paidPickup);
    view();
    await screen.findByText('WEB-TEST');
    expect(
      screen.queryByRole('button', { name: 'ส่งมอบและปิดยอด' }),
    ).not.toBeInTheDocument();
  },
);
