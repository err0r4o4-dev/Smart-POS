import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, renderInEnglish } from '../../test/render';
import { StorefrontError } from '../../lib/storefront-api';
import { ShopCartPage } from './ShopCartPage';

const request = vi.hoisted(() => vi.fn());
const leafletMock = vi.hoisted(() => {
  let clickHandler:
    | ((event: {
        latlng: { wrap: () => { lat: number; lng: number } };
      }) => void)
    | undefined;
  const mapInstance = {
    setView: vi.fn(() => mapInstance),
    on: vi.fn((event: string, handler: typeof clickHandler) => {
      if (event === 'click') clickHandler = handler;
      return mapInstance;
    }),
    panTo: vi.fn(),
    remove: vi.fn(),
  };
  const markerInstance = {
    setLatLng: vi.fn(() => markerInstance),
    setOpacity: vi.fn(() => markerInstance),
    addTo: vi.fn(() => markerInstance),
  };
  const tileLayerInstance = {
    on: vi.fn(() => tileLayerInstance),
    addTo: vi.fn(() => tileLayerInstance),
  };
  return {
    map: vi.fn(() => mapInstance),
    marker: vi.fn(() => markerInstance),
    tileLayer: vi.fn(() => tileLayerInstance),
    divIcon: vi.fn(),
    triggerClick: (lat: number, lng: number) =>
      clickHandler?.({ latlng: { wrap: () => ({ lat, lng }) } }),
  };
});
vi.mock('leaflet', () => leafletMock);
vi.mock('../../lib/storefront-api', async (original) => ({
  ...(await original<typeof import('../../lib/storefront-api')>()),
  storefrontRequest: request,
}));
const product = {
  variant_id: 'item',
  product_name: 'กาแฟ',
  variant_name: '',
  sku: 'A',
  unit: 'แก้ว',
  unit_type: 'COUNT',
  unit_price: '10.00',
  quantity: '1.000',
};
function view(
  search = '',
  english = false,
  initialPath = '/shop/test-shop/cart',
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  }),
) {
  return (english ? renderInEnglish : render)(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`${initialPath}${search}`]}>
        <Routes>
          <Route path="/shop/:slug/cart" element={<ShopCartPage />} />
          <Route path="/shop/:slug/checkout" element={<ShopCartPage />} />
          <Route
            path="/shop/:slug/orders/:orderId"
            element={<h1>Order tracking</h1>}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
async function chooseDelivery() {
  const delivery = await screen.findByRole('button', { name: 'จัดส่ง' });
  await waitFor(() => expect(delivery).toBeEnabled());
  fireEvent.click(delivery);
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  request.mockReset();
  localStorage.setItem('shop-cart:test-shop', JSON.stringify([product]));
  request.mockImplementation(async (path: string) =>
    path.endsWith('/quote')
      ? {
          quote_id: 'quote',
          items: [],
          estimated_total: '10.00',
          currency: 'THB',
          table_code: 'T01',
        }
      : { accepting_orders: true, delivery_enabled: true },
  );
});
it('shows the invalid table-link warning in English', async () => {
  view('?table=invalid', true);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Invalid table link. Scan the QR code at your table again.',
  );
});

it('hides the default variant and clearly labels item removal', async () => {
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([{ ...product, variant_name: 'Default' }]),
  );
  view();
  expect(
    await screen.findByRole('heading', { name: product.product_name }),
  ).toBeVisible();
  expect(screen.queryByText('Default')).not.toBeInTheDocument();
  expect(screen.queryByText('เพิ่มลงตะกร้าแล้ว')).not.toBeInTheDocument();
  const remove = screen.getByRole('button', {
    name: `ลบสินค้า ${product.product_name}`,
  });
  expect(remove).toHaveTextContent('ลบสินค้า');
  fireEvent.click(remove);
  expect(
    screen.queryByRole('heading', { name: product.product_name }),
  ).not.toBeInTheDocument();
});

it('keeps meaningful variants and quantity controls available', async () => {
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([{ ...product, variant_name: 'เย็น' }]),
  );
  view();
  expect(await screen.findByText('เย็น')).toBeVisible();
  const quantity = screen.getByRole('textbox', {
    name: `จำนวน ${product.product_name}`,
  });
  expect(quantity).toHaveValue('1');
  fireEvent.click(
    screen.getByRole('button', { name: `เพิ่มจำนวน: ${product.product_name}` }),
  );
  expect(quantity).toHaveValue('2');
  fireEvent.click(
    screen.getByRole('button', { name: `ลดจำนวน: ${product.product_name}` }),
  );
  expect(quantity).toHaveValue('1');
});

it('hides table selection for takeaway carts', async () => {
  view();
  expect(
    await screen.findByRole('button', { name: 'รับที่ร้าน' }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByLabelText('โต๊ะ')).not.toBeInTheDocument();
});

it('titles the cart with the store name and a way back to add more', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/quote')
      ? { quote_id: 'quote', items: [], estimated_total: '10.00' }
      : { name: 'กะเพราพี่ต้น', accepting_orders: true },
  );
  const token = 'b'.repeat(64);
  view(`?table=${token}`);
  expect(
    screen.getByRole('heading', { level: 1, name: 'ตะกร้าของคุณ' }),
  ).toBeVisible();
  expect(await screen.findByText('กะเพราพี่ต้น')).toBeVisible();
  expect(
    screen.getByRole('link', { name: '+ เพิ่มเมนูจากร้านนี้' }),
  ).toHaveAttribute('href', `/shop/test-shop?table=${token}`);
});

it('offers pickup and delivery for online orders without a table', async () => {
  view();
  const group = within(
    await screen.findByRole('group', { name: 'วิธีรับอาหาร' }),
  );
  expect(group.getByRole('button', { name: 'รับที่ร้าน' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(await group.findByRole('button', { name: 'จัดส่ง' })).toBeEnabled();
  expect(group.queryByRole('button', { name: 'ทานที่ร้าน' })).toBeNull();
  expect(
    screen.queryByText('สแกน QR ที่โต๊ะเพื่อเลือกทานที่ร้าน'),
  ).not.toBeInTheDocument();
});

it('locks a table QR cart to dine-in and hides delivery', async () => {
  view(`?table=${'a'.repeat(64)}`);
  const group = within(
    await screen.findByRole('group', { name: 'วิธีรับอาหาร' }),
  );
  expect(group.getByRole('button', { name: 'ทานที่ร้าน' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(group.getByRole('button', { name: 'รับที่ร้าน' })).toBeDisabled();
  await screen.findByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' });
  expect(group.queryByRole('button', { name: 'จัดส่ง' })).toBeNull();
});

it('disables delivery with a reason when the store does not deliver', async () => {
  request.mockImplementation(async () => ({
    accepting_orders: true,
    delivery_enabled: false,
  }));
  view();
  const group = within(
    await screen.findByRole('group', { name: 'วิธีรับอาหาร' }),
  );
  await waitFor(() => expect(request).toHaveBeenCalled());
  const delivery = group.getByRole('button', { name: 'จัดส่ง' });
  expect(delivery).toBeDisabled();
  expect(delivery).toHaveAccessibleDescription('ร้านนี้ยังไม่เปิดบริการจัดส่ง');
});

it('navigates to checkout and allows returning to cart', async () => {
  view();
  const steps = screen.getByRole('navigation', { name: 'ขั้นตอนการสั่งซื้อ' });
  expect(steps.querySelector('[aria-current="step"]')).toHaveTextContent(
    'ตะกร้าสินค้า',
  );
  expect(steps.querySelector('ol')).toBeInTheDocument();
  const review = await screen.findByRole('button', {
    name: 'ตรวจสอบรายการและยอดล่าสุด',
  });
  await waitFor(() => expect(review).toBeEnabled());
  fireEvent.click(review);
  await screen.findByRole('heading', {
    level: 1,
    name: 'ตรวจสอบและยืนยันคำสั่งซื้อ',
  });
  const visibleSteps = screen.getByRole('navigation', {
    name: 'ขั้นตอนการสั่งซื้อ',
  });
  expect(visibleSteps.querySelector('[aria-current="step"]')).toHaveTextContent(
    'ยืนยันคำสั่งซื้อ',
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'กลับไปตะกร้า' })[0]);
  expect(
    screen.getByRole('heading', { level: 1, name: 'ตะกร้าของคุณ' }),
  ).toBeVisible();
});

it('allows QR dine-in review and preserves the token in the quote and order', async () => {
  const token = 'a'.repeat(64);
  view(`?table=${token}`);
  fireEvent.click(screen.getByRole('button', { name: 'ทานที่ร้าน' }));
  const review = await screen.findByRole('button', {
    name: 'ตรวจสอบรายการและยอดล่าสุด',
  });
  await waitFor(() => expect(review).toBeEnabled());
  fireEvent.click(review);
  expect(await screen.findByText('โต๊ะ T01')).toBeVisible();
  fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
    target: { value: 'Guest' },
  });
  fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
    target: { value: '0800000000' },
  });
  fireEvent.click(screen.getByRole('radio', { name: 'ชำระเงินที่ร้าน' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(
    screen.getByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
  );
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/test-shop/orders',
      expect.objectContaining({
        body: expect.objectContaining({
          fulfillment: 'PICKUP',
          table_token: token,
        }),
      }),
    ),
  );
  expect(request).toHaveBeenCalledWith(
    '/test-shop/quote',
    expect.objectContaining({
      body: expect.objectContaining({
        fulfillment: 'PICKUP',
        table_token: token,
      }),
    }),
  );
});
it('requires a map pin before submitting a delivery order', async () => {
  view();
  await chooseDelivery();
  fireEvent.click(
    screen.getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' }),
  );
  const submit = await screen.findByRole('button', {
    name: 'ยืนยันและส่งคำสั่งซื้อ',
  });
  expect(
    screen.getByRole('group', { name: 'ปักหมุดตำแหน่งจัดส่ง *' }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
    target: { value: 'Guest' },
  });
  fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
    target: { value: '0800000000' },
  });
  fireEvent.change(screen.getByLabelText('ที่อยู่จัดส่งโดยละเอียด'), {
    target: { value: '123 Bangkok' },
  });
  fireEvent.click(screen.getByRole('radio', { name: 'ชำระเงินที่ร้าน' }));
  fireEvent.click(screen.getByRole('checkbox'));
  expect(submit).toBeDisabled();
  expect(
    screen.getByText('กรุณาปักหมุดตำแหน่งจัดส่งบนแผนที่ก่อนยืนยันคำสั่งซื้อ'),
  ).toBeInTheDocument();
  fireEvent.submit(submit.closest('form')!);
  expect(request).not.toHaveBeenCalledWith(
    '/test-shop/orders',
    expect.anything(),
  );
  await waitFor(() => expect(leafletMock.map).toHaveBeenCalled());
  act(() => leafletMock.triggerClick(13.8, 100.6));
  expect(submit).toBeEnabled();
  expect(request).toHaveBeenCalledWith(
    '/test-shop/quote',
    expect.objectContaining({
      body: expect.objectContaining({ fulfillment: 'DELIVERY' }),
    }),
  );
});

it('attaches the pinned map location to the delivery address', async () => {
  view();
  await chooseDelivery();
  fireEvent.click(
    screen.getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' }),
  );
  await screen.findByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' });
  expect(screen.getByLabelText('แผนที่ตำแหน่งจัดส่ง')).toBeInTheDocument();
  await waitFor(() => expect(leafletMock.map).toHaveBeenCalled());
  act(() => leafletMock.triggerClick(13.8, 100.6));
  expect(
    screen.getByText('ปักหมุดแล้ว 13.800000, 100.600000'),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
    target: { value: 'Guest' },
  });
  fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
    target: { value: '0800000000' },
  });
  fireEvent.change(screen.getByLabelText('ที่อยู่จัดส่งโดยละเอียด'), {
    target: { value: '123 Bangkok' },
  });
  fireEvent.click(screen.getByRole('radio', { name: 'ชำระเงินที่ร้าน' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(
    screen.getByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
  );
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/test-shop/orders',
      expect.objectContaining({
        body: expect.objectContaining({
          delivery_address: '123 Bangkok',
          delivery_latitude: 13.8,
          delivery_longitude: 100.6,
        }),
      }),
    ),
  );
});

it('uses the device location only after the customer asks', async () => {
  const getCurrentPosition = vi.fn(
    (success: (position: GeolocationPosition) => void) =>
      success({
        coords: { latitude: 13.7, longitude: 100.5 },
      } as GeolocationPosition),
  );
  vi.stubGlobal('navigator', {
    ...navigator,
    geolocation: { getCurrentPosition },
  });
  try {
    view();
    await chooseDelivery();
    fireEvent.click(
      screen.getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' }),
    );
    const useCurrent = await screen.findByRole('button', {
      name: 'ใช้ตำแหน่งปัจจุบัน',
    });
    expect(getCurrentPosition).not.toHaveBeenCalled();
    fireEvent.click(useCurrent);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText('ปักหมุดแล้ว 13.700000, 100.500000'),
    ).toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('opens payment for the saved order and keeps its identity if payment cannot start', async () => {
  request.mockImplementation(async (path: string, options) => {
    if (path.endsWith('/quote'))
      return {
        quote_id: 'quote',
        items: [],
        estimated_total: '10.00',
        currency: 'THB',
      };
    if (path.endsWith('/orders')) return { id: options.key };
    if (path.endsWith('/payment/checkout')) throw new Error('Payment offline');
    return {
      accepting_orders: true,
      customer_checkout_enabled: true,
      promptpay_available: true,
    };
  });
  view('', false, '/shop/test-shop/checkout');
  const confirm = await screen.findByRole('button', {
    name: 'ยืนยันและส่งคำสั่งซื้อ',
  });
  fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
    target: { value: 'Guest' },
  });
  fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
    target: { value: '0800000000' },
  });
  fireEvent.click(screen.getByRole('radio', { name: /พร้อมเพย์/ }));
  fireEvent.click(confirm);
  await screen.findByText('Payment offline');
  const order = request.mock.calls.find(([path]) =>
    path.endsWith('/orders'),
  )?.[1];
  expect(request).toHaveBeenCalledWith('/test-shop/payment/checkout', {
    body: { order_id: order.key, access_token: order.body.access_token },
  });
  const saved = JSON.parse(
    localStorage.getItem('shop-saved-orders:v1') ?? '[]',
  );
  expect(saved).toEqual([
    {
      slug: 'test-shop',
      orderId: order.key,
      token: order.body.access_token,
      onlinePayment: true,
      savedAt: expect.any(Number),
    },
  ]);
  fireEvent.click(
    screen.getByRole('button', { name: 'ลองเปิดหน้าชำระเงินอีกครั้ง' }),
  );
  await waitFor(() =>
    expect(
      request.mock.calls.filter(([path]) => path.endsWith('/payment/checkout')),
    ).toHaveLength(2),
  );
  expect(
    request.mock.calls.filter(([path]) => path.endsWith('/orders')),
  ).toHaveLength(1);
});

it('waits for the checkout rate limit without resubmitting the order', async () => {
  const key = '7d54ec3a-ac2a-45ce-9de2-36036d3b4c98';
  const token = 'ab'.repeat(32);
  sessionStorage.setItem(
    'shop-pending:test-shop',
    JSON.stringify({ key, token }),
  );
  let checkouts = 0;
  request.mockImplementation(async (path: string) => {
    if (path === '/test-shop')
      return { accepting_orders: true, customer_checkout_enabled: true };
    if (path === '/test-shop/track')
      return { id: key, payment_status: 'UNPAID' };
    if (path === '/test-shop/payment/checkout') {
      if (++checkouts === 1) {
        throw new StorefrontError(429, 'RATE_LIMITED', 'Too many requests', 2);
      }
      throw new Error('Payment offline');
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  view('', true, '/shop/test-shop/checkout');
  const check = screen.getByRole('button', { name: 'Check order result' });
  await waitFor(() => expect(check).toBeEnabled());
  vi.useFakeTimers();
  try {
    fireEvent.click(check);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('alert')).toHaveTextContent('0:02');
    const retry = screen.getByRole('button', {
      name: 'Try opening checkout again',
    });
    expect(retry).toBeDisabled();
    fireEvent.click(retry);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(retry).toBeEnabled();
    expect(checkouts).toBe(1);
    fireEvent.click(retry);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole('alert')).toHaveTextContent('Payment offline');
    expect(checkouts).toBe(2);
    expect(request).toHaveBeenLastCalledWith('/test-shop/payment/checkout', {
      body: { order_id: key, access_token: token },
    });
    expect(
      request.mock.calls.some(([path]) => path === '/test-shop/orders'),
    ).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it('waits for shop settings before recovering an unpaid order', async () => {
  const key = '7d54ec3a-ac2a-45ce-9de2-36036d3b4c98';
  const token = 'ab'.repeat(32);
  const pending = JSON.stringify({ key, token });
  sessionStorage.setItem('shop-pending:test-shop', pending);

  let settingsAvailable = false;
  request.mockImplementation(async (path: string) => {
    switch (path) {
      case '/test-shop':
        if (!settingsAvailable) throw new Error('Shop settings unavailable');
        return { accepting_orders: true, customer_checkout_enabled: true };
      case '/test-shop/track':
        return { id: key, payment_status: 'UNPAID' };
      case '/test-shop/payment/checkout':
        throw new Error('Payment offline');
      default:
        throw new Error(`Unexpected request: ${path}`);
    }
  });

  view('', true, '/shop/test-shop/checkout');
  const check = screen.getByRole('button', { name: 'Check order result' });
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Shop settings unavailable');
  expect(check).toBeDisabled();
  fireEvent.click(check);
  expect(request.mock.calls.map(([path]) => path)).toEqual(['/test-shop']);
  expect(sessionStorage.getItem('shop-pending:test-shop')).toBe(pending);

  settingsAvailable = true;
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(check).toBeEnabled());
  fireEvent.click(check);

  expect(await screen.findByText('Payment offline')).toBeVisible();
  const body = { order_id: key, access_token: token };
  expect(request).toHaveBeenCalledWith('/test-shop/track', { body });
  expect(request).toHaveBeenCalledWith('/test-shop/payment/checkout', { body });
  expect(screen.queryByRole('heading', { name: 'Order tracking' })).toBeNull();
  expect(sessionStorage.getItem('shop-pending:test-shop')).toBe(pending);
});

it('keeps an unpaid order pending if settings fail during recovery', async () => {
  const key = '7d54ec3a-ac2a-45ce-9de2-36036d3b4c98';
  const pending = JSON.stringify({ key, token: 'ab'.repeat(32) });
  sessionStorage.setItem('shop-pending:test-shop', pending);
  const client = new QueryClient();
  const settingsKey = ['storefront', 'test-shop', 'settings'];
  let settingsAvailable = true;
  let finishTracking!: () => void;
  const tracking = new Promise((resolve) => {
    finishTracking = () => resolve({ id: key, payment_status: 'UNPAID' });
  });
  request.mockImplementation(async (path: string) => {
    if (path === '/test-shop/track') return tracking;
    if (path === '/test-shop') {
      if (!settingsAvailable) throw new Error('Shop settings unavailable');
      return { accepting_orders: true };
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  view('', true, '/shop/test-shop/checkout', client);
  const check = screen.getByRole('button', { name: 'Check order result' });
  await waitFor(() => expect(check).toBeEnabled());
  fireEvent.click(check);
  await waitFor(() => expect(client.isMutating()).toBe(1));
  settingsAvailable = false;
  await act(() => client.invalidateQueries({ queryKey: settingsKey }));
  expect(await screen.findByText('Shop settings unavailable')).toBeVisible();

  await act(async () => finishTracking());
  await waitFor(() => expect(client.isMutating()).toBe(0));
  expect(screen.queryByRole('heading', { name: 'Order tracking' })).toBeNull();
  expect(check).toBeDisabled();
  expect(sessionStorage.getItem('shop-pending:test-shop')).toBe(pending);
});

it('keeps the quoted delivery total as a heading', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/quote')
      ? {
          quote_id: 'quote',
          items: [],
          estimated_total: '15.00',
          shipping_fee: '5.00',
          currency: 'THB',
        }
      : { accepting_orders: true, delivery_enabled: true },
  );
  view();
  await chooseDelivery();
  fireEvent.click(
    screen.getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' }),
  );
  expect(await screen.findByRole('heading', { name: /15\.00/ })).toBeVisible();
});

it('shows delivery fee copy without the pickup-only disclaimer', async () => {
  request.mockImplementation(async (path: string) =>
    path.endsWith('/quote')
      ? {
          quote_id: 'quote',
          items: [],
          estimated_total: '15.00',
          shipping_fee: '5.00',
          currency: 'THB',
        }
      : { accepting_orders: true, delivery_enabled: true },
  );
  view();
  await chooseDelivery();
  fireEvent.click(
    screen.getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' }),
  );
  expect(await screen.findByText('ค่าจัดส่ง ฿5.00')).toBeVisible();
  expect(
    screen.queryByText(/ไม่มีค่าจัดส่ง เพราะรับที่ร้านเท่านั้น/),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(
      'ยอดรวมรวมค่าจัดส่งแล้ว ยังไม่รวมส่วนลด/รางวัลที่อาจใช้ได้ที่ POS',
    ),
  ).toBeVisible();
});

it('requires a QR token for dine-in and never submits an example table', async () => {
  view();
  await screen.findByRole('group', { name: 'วิธีรับอาหาร' });
  expect(
    screen.queryByRole('button', { name: 'ทานที่ร้าน' }),
  ).not.toBeInTheDocument();
  expect(request).not.toHaveBeenCalledWith(
    '/test-shop/quote',
    expect.objectContaining({
      body: expect.objectContaining({ table_token: expect.anything() }),
    }),
  );
});

describe('checkout payment mode wording', () => {
  function mode(settings: Record<string, unknown>) {
    request.mockImplementation(async (path: string) => {
      if (path.endsWith('/quote'))
        return {
          quote_id: 'quote',
          items: [],
          estimated_total: '10.00',
          currency: 'THB',
        };
      return { accepting_orders: true, ...settings };
    });
  }

  it('requires the available shop payment method before sending an order', async () => {
    mode({ payment_mode: 'test', promptpay_available: true });
    view('', false, '/shop/test-shop/checkout');
    const submit = await screen.findByRole('button', {
      name: 'ยืนยันและส่งคำสั่งซื้อ',
    });
    fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
      target: { value: 'Guest' },
    });
    fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
      target: { value: '0800000000' },
    });
    const group = screen.getByRole('group', { name: 'ช่องทางชำระเงิน' });
    const promptpay = within(group).getByRole('radio', { name: /พร้อมเพย์/ });
    expect(within(group).getAllByRole('radio')).toEqual([promptpay]);
    expect(promptpay).not.toBeChecked();
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest('form')!);
    expect(request.mock.calls.some(([path]) => path.endsWith('/orders'))).toBe(
      false,
    );
    fireEvent.click(promptpay);
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() =>
      expect(
        request.mock.calls.some(([path]) => path.endsWith('/orders')),
      ).toBe(true),
    );
  });

  it('lets the customer choose cash at pickup and skips online payment', async () => {
    mode({
      payment_mode: 'test',
      promptpay_available: true,
      cash_available: true,
    });
    request.mockImplementation(async (path: string, options) => {
      if (path.endsWith('/quote'))
        return {
          quote_id: 'quote',
          items: [],
          estimated_total: '10.00',
          currency: 'THB',
        };
      if (path.endsWith('/orders'))
        return {
          id: options.key,
          payment_status: 'UNPAID',
          payment_method: 'CASH',
        };
      return {
        accepting_orders: true,
        payment_mode: 'test',
        promptpay_available: true,
        cash_available: true,
      };
    });
    view('', false, '/shop/test-shop/checkout');
    const submit = await screen.findByRole('button', {
      name: 'ยืนยันและส่งคำสั่งซื้อ',
    });
    fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
      target: { value: 'Guest' },
    });
    fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
      target: { value: '0800000000' },
    });
    const group = screen.getByRole('group', { name: 'ช่องทางชำระเงิน' });
    expect(within(group).getAllByRole('radio')).toHaveLength(2);
    expect(submit).toBeDisabled();
    fireEvent.click(
      within(group).getByRole('radio', { name: 'เงินสด (ชำระตอนรับอาหาร)' }),
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(submit);
    expect(await screen.findByText('Order tracking')).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith(
      '/test-shop/orders',
      expect.objectContaining({
        body: expect.objectContaining({ payment_method: 'CASH' }),
      }),
    );
    expect(
      request.mock.calls.some(([path]) => String(path).includes('/payment/')),
    ).toBe(false);
  });

  it('sends PromptPay as the method when PromptPay is chosen', async () => {
    mode({
      payment_mode: 'test',
      promptpay_available: true,
      cash_available: true,
    });
    view('', false, '/shop/test-shop/checkout');
    const submit = await screen.findByRole('button', {
      name: 'ยืนยันและส่งคำสั่งซื้อ',
    });
    fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
      target: { value: 'Guest' },
    });
    fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
      target: { value: '0800000000' },
    });
    fireEvent.click(screen.getByRole('radio', { name: /พร้อมเพย์/ }));
    fireEvent.click(submit);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        '/test-shop/orders',
        expect.objectContaining({
          body: expect.objectContaining({ payment_method: 'PROMPTPAY' }),
        }),
      ),
    );
  });

  it('offers cash alone when the shop takes no online payment', async () => {
    mode({
      payment_mode: 'live',
      promptpay_available: false,
      cash_available: true,
    });
    view('', false, '/shop/test-shop/checkout');
    const group = await screen.findByRole('group', {
      name: 'ช่องทางชำระเงิน',
    });
    expect(
      await within(group).findByRole('radio', {
        name: 'เงินสด (ชำระตอนรับอาหาร)',
      }),
    ).toBeInTheDocument();
    expect(within(group).getAllByRole('radio')).toHaveLength(1);
  });

  it('never offers cash for delivery', async () => {
    request.mockImplementation(async (path: string) =>
      path.endsWith('/quote')
        ? {
            quote_id: 'quote',
            items: [],
            estimated_total: '10.00',
            currency: 'THB',
            fulfillment: 'DELIVERY',
            shipping_fee: '20.00',
          }
        : {
            accepting_orders: true,
            delivery_enabled: true,
            payment_mode: 'test',
            promptpay_available: true,
            cash_available: true,
          },
    );
    view('?fulfillment=DELIVERY', false, '/shop/test-shop/checkout');
    const group = await screen.findByRole('group', {
      name: 'ช่องทางชำระเงิน',
    });
    expect(
      within(group).queryByRole('radio', { name: /เงินสด/ }),
    ).not.toBeInTheDocument();
    expect(within(group).getAllByRole('radio')).toHaveLength(1);
  });

  it('blocks order submission before checkout when the shop cannot take PromptPay', async () => {
    mode({ payment_mode: 'live', promptpay_available: false });
    view('', false, '/shop/test-shop/checkout');
    expect(
      await screen.findByText('ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์'),
    ).toBeVisible();
    expect(
      screen.queryByRole('radio', { name: /พร้อมเพย์/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
    ).toBeDisabled();
  });

  it('asks for real PromptPay consent in live mode', async () => {
    mode({
      customer_checkout_enabled: true,
      payment_mode: 'live',
      promptpay_available: true,
    });
    view('', false, '/shop/test-shop/checkout');
    expect(
      await screen.findByRole('checkbox', {
        name: 'ฉันยืนยันคำสั่งซื้อและจะชำระด้วยพร้อมเพย์',
      }),
    ).toBeRequired();
  });

  it('submits an order in test mode without requiring a confirmation checkbox', async () => {
    mode({
      customer_checkout_enabled: true,
      payment_mode: 'test',
      promptpay_available: true,
    });
    view('', false, '/shop/test-shop/checkout');
    const submit = await screen.findByRole('button', {
      name: 'ยืนยันและส่งคำสั่งซื้อ',
    });
    fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
      target: { value: 'Guest' },
    });
    fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
      target: { value: '0800000000' },
    });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /พร้อมเพย์/ }));
    fireEvent.click(submit);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        '/test-shop/orders',
        expect.objectContaining({
          body: expect.objectContaining({ quote_id: 'quote' }),
        }),
      ),
    );
  });

  it('explains when the restaurant cannot take online payment', async () => {
    request.mockImplementation(async (path: string, options) => {
      if (path.endsWith('/quote'))
        return {
          quote_id: 'quote',
          items: [],
          estimated_total: '10.00',
          currency: 'THB',
        };
      if (path.endsWith('/orders')) return { id: options.key };
      if (path.endsWith('/payment/checkout'))
        throw new StorefrontError(
          409,
          'PAYMENTS_UNAVAILABLE',
          'restaurant payments are not ready',
        );
      return {
        accepting_orders: true,
        customer_checkout_enabled: true,
        payment_mode: 'live',
        promptpay_available: true,
      };
    });
    view('', false, '/shop/test-shop/checkout');
    const confirm = await screen.findByRole('button', {
      name: 'ยืนยันและส่งคำสั่งซื้อ',
    });
    fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
      target: { value: 'Guest' },
    });
    fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
      target: { value: '0800000000' },
    });
    fireEvent.click(screen.getByRole('radio', { name: 'พร้อมเพย์' }));
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(confirm);
    expect(
      await screen.findByText('ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์'),
    ).toBeVisible();
  });
});

describe('remembered checkout contact details', () => {
  const guestKey = 'shop-contact:v1:guest';
  const settings = {
    accepting_orders: true,
    payment_mode: 'off',
    cash_available: true,
    delivery_enabled: true,
  };
  function cashShop() {
    request.mockImplementation(async (path: string, options) => {
      if (path.endsWith('/quote'))
        return {
          quote_id: 'quote',
          items: [],
          estimated_total: '10.00',
          currency: 'THB',
        };
      if (path.endsWith('/orders'))
        return {
          id: options.key,
          payment_status: 'UNPAID',
          payment_method: 'CASH',
        };
      return settings;
    });
  }
  async function fillAndSubmit(name: string, phone: string) {
    const submit = await screen.findByRole('button', {
      name: 'ยืนยันและส่งคำสั่งซื้อ',
    });
    fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
      target: { value: name },
    });
    fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
      target: { value: phone },
    });
    fireEvent.click(
      screen.getByRole('radio', { name: 'เงินสด (ชำระตอนรับอาหาร)' }),
    );
    return submit;
  }

  it('remembers details automatically after a successful order', async () => {
    cashShop();
    view('', false, '/shop/test-shop/checkout');
    const submit = await fillAndSubmit('Guest', '0800000000');
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(localStorage.getItem(guestKey)).toBeNull();
    fireEvent.click(submit);
    expect(await screen.findByText('Order tracking')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(guestKey)!)).toMatchObject({
      customer_name: 'Guest',
      contact_phone: '0800000000',
    });
  });

  it('prefills saved details and keeps them editable', async () => {
    cashShop();
    localStorage.setItem(
      guestKey,
      JSON.stringify({
        customer_name: 'สมชาย',
        contact_phone: '0811111111',
        delivery_address: '1 ถนนสุขุมวิท',
      }),
    );
    view('', false, '/shop/test-shop/checkout');
    const name = await screen.findByLabelText(
      'ชื่อผู้สั่งซื้อหรือผู้รับสินค้า',
    );
    await waitFor(() => expect(name).toHaveValue('สมชาย'));
    expect(screen.getByLabelText('เบอร์ติดต่อ')).toHaveValue('0811111111');
    fireEvent.change(name, { target: { value: 'สมหญิง' } });
    expect(name).toHaveValue('สมหญิง');
    expect(
      screen.queryByRole('button', { name: 'ลบข้อมูลที่จำไว้' }),
    ).not.toBeInTheDocument();
  });

  it('prefills the remembered delivery address for delivery orders', async () => {
    cashShop();
    localStorage.setItem(
      guestKey,
      JSON.stringify({
        customer_name: 'สมชาย',
        contact_phone: '0811111111',
        delivery_address: '1 ถนนสุขุมวิท',
      }),
    );
    view('?fulfillment=DELIVERY', false, '/shop/test-shop/checkout');
    expect(await screen.findByLabelText('ที่อยู่จัดส่งโดยละเอียด')).toHaveValue(
      '1 ถนนสุขุมวิท',
    );
  });
});
