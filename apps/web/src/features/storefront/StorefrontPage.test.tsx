import { render, renderInEnglish } from '../../test/render';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontLayout } from '../../layouts/StorefrontLayout';
import { StorefrontPage } from './StorefrontPage';
import { ShopCartPage } from './ShopCartPage';
import { ShopTrackingPage } from './ShopTrackingPage';
import { getPopularSuggestions } from './customer-interests';

const product = {
  variant_id: '11111111-1111-4111-8111-111111111111',
  product_name: 'กาแฟ',
  variant_name: '250 กรัม',
  sku: 'COFFEE',
  unit: 'ถุง',
  unit_type: 'COUNT',
  unit_price: '19.99',
  available: '5.000',
  stock_policy: 'TRACKED',
  saleable: true,
  published: true,
};
const settings = {
  slug: 'test-shop',
  name: 'ร้านทดสอบ',
  description: 'สินค้าจริงจากร้าน',
  contact_phone: '020000000',
  pickup_instructions: 'รับที่เคาน์เตอร์ 09:00–18:00',
  published: true,
  accepting_orders: true,
  revision: 1,
};
const quote = {
  quote_id: 'a'.repeat(64),
  items: [{ ...product, quantity: '1.000', line_total: '19.99' }],
  estimated_total: '19.99',
  currency: 'THB',
};
const order = {
  id: 'order',
  number: 'WEB-TEST',
  status: 'PENDING',
  payment_status: 'UNPAID',
  estimated_total: '19.99',
  final_total: null,
  receipt_number: null,
  store_name: 'ร้านทดสอบ',
  store_phone: '020000000',
  pickup_instructions: settings.pickup_instructions,
  expires_at: '2026-10-13T00:00:00Z',
  items: quote.items,
  events: [],
};
const fetchMock = vi.fn();
const response = (data: unknown) => ({
  ok: true,
  status: 200,
  json: async () => ({ data }),
});
function view(path: string, english = false) {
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
          <Route path="/shop" element={<StorefrontLayout />}>
            <Route index element={<StorefrontPage />} />
            <Route path=":slug" element={<StorefrontPage />} />
            <Route path=":slug/cart" element={<ShopCartPage />} />
            <Route path=":slug/checkout" element={<ShopCartPage />} />
            <Route
              path=":slug/orders/:orderId"
              element={<ShopTrackingPage />}
            />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
it('renders a storefront directory with one or more published shops', async () => {
  fetchMock.mockResolvedValue({
    ...response([
      { slug: settings.slug, name: settings.name, accepting_orders: true },
      {
        slug: 'closed-shop',
        name: 'ร้านปิดอยู่',
        accepting_orders: false,
      },
    ]),
    headers: new Headers({ 'X-SmartPOS-Store-Mode': 'multi' }),
  });
  view('/shop');
  expect(
    await screen.findByRole('heading', { name: settings.name }),
  ).toBeVisible();
  expect(screen.getByText('ร้านปิดอยู่')).toBeVisible();
  expect(screen.getAllByText('เปิดร้าน').some((element) => element.tagName !== 'BUTTON')).toBe(true);
  expect(screen.getByText('ปิดร้าน')).toBeVisible();
  expect(screen.getByRole('link', { name: settings.name })).toHaveAttribute(
    'href',
    `/shop/${settings.slug}`,
  );
});
it.each(['single', 'multi'])(
  'keeps the directory visible with one published shop in %s mode',
  async (mode) => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/v1/storefronts')
        return {
          ...response([
            {
              slug: settings.slug,
              name: settings.name,
              accepting_orders: true,
            },
          ]),
          headers: new Headers({ 'X-SmartPOS-Store-Mode': mode }),
        };
      return response(settings);
    });
    view('/shop');
    expect(
      await screen.findByRole('link', { name: settings.name }),
    ).toHaveAttribute('href', `/shop/${settings.slug}`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  },
);

it('does not fall back to another store when the configured store is unpublished', async () => {
  fetchMock.mockResolvedValue({
    ...response([]),
    headers: new Headers({ 'X-SmartPOS-Store-Mode': 'single' }),
  });
  view('/shop');
  expect(await screen.findByText('ยังไม่มีร้านที่เปิดเผยแพร่')).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'ดูสินค้า' }),
  ).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/v1/storefronts') return response([]);
    if (url.includes('/products?'))
      return response({ items: [product], total: 1, page: 1, page_size: 24 });
    if (url.endsWith('/quote')) return response(quote);
    if (url.endsWith('/orders') || url.endsWith('/track'))
      return response(order);
    return response(settings);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  '/shop/test-shop',
  '/shop/test-shop/cart',
  '/shop/test-shop/orders/order',
])('uses the directory visual shell and compact footer on %s', async (path) => {
  view(path);
  expect(document.querySelector('.storefront-shell')).toHaveClass(
    'shop-directory-shell',
  );
  const footer = screen.getByRole('contentinfo');
  expect(footer).toHaveClass('shop-directory-footer');
  expect(
    within(footer).getByRole('link', { name: 'คำถามที่พบบ่อย' }),
  ).toHaveAttribute('href', '/faq');
  if (path.endsWith('/test-shop')) {
    expect(
      await screen.findByRole('heading', { level: 1, name: settings.name }),
    ).toBeVisible();
    expect(screen.getByText(settings.description)).toBeVisible();
    expect(screen.getAllByText('เปิดร้าน').some((element) => element.tagName !== 'BUTTON')).toBe(true);
  } else {
    expect(
      screen.queryByRole('button', { name: 'เมนู' }),
    ).not.toBeInTheDocument();
  }
});

it('keeps the customer area independent of auth and organization providers', async () => {
  view('/shop');
  expect(
    screen.getByRole('heading', {
      level: 1,
      name: 'วันนี้กินอะไรดี?',
    }),
  ).toBeVisible();
  expect(screen.queryByText('สำหรับลูกค้า')).not.toBeInTheDocument();
  expect(
    screen.getAllByRole('navigation', { name: 'เมนูหน้าร้านลูกค้า' })[0],
  ).toBeVisible();
  expect(
    screen.queryByRole('navigation', { name: 'Main navigation' }),
  ).not.toBeInTheDocument();
  // The only combobox is the store sort; no staff or account form appears.
  expect(screen.getAllByRole('combobox')).toEqual([
    screen.getByRole('combobox', { name: 'เรียงตาม' }),
  ]);
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  for (const path of [
    '/pos',
    '/employees',
    '/inventory',
    '/settings/store',
    '/register',
  ])
    expect(document.querySelector(`a[href="${path}"]`)).not.toBeInTheDocument();
  expect(
    await screen.findByRole('heading', { name: 'ยังไม่มีร้านที่เปิดเผยแพร่' }),
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /ส่งออเดอร์/ }),
  ).not.toBeInTheDocument();
  expect(
    fetchMock.mock.calls.every(
      ([url]) => !String(url).includes('/organizations/'),
    ),
  ).toBe(true);
  expect(document.querySelector('main main')).not.toBeInTheDocument();
});

it('shows real published products and persists cart separately for each store', async () => {
  view('/shop/test-shop');
  expect(await screen.findByRole('heading', { name: 'กาแฟ' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' }));
  expect(screen.getByRole('link', { name: 'ตะกร้า (1)' })).toBeVisible();
  expect(
    JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].variant_id,
  ).toBe(product.variant_id);
  expect(localStorage.getItem('shop-cart:another-shop')).toBeNull();
  expect(screen.queryByRole('link', { name: /^หน้าร้าน$/ })).toBeNull();
  expect(screen.queryByRole('link', { name: 'ค้นหาสินค้า' })).toBeNull();
  expect(
    screen.queryByRole('region', { name: 'ข้อมูลร้าน' }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText('ข้อมูลการรับสินค้า')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'สถานะการเปิดขาย' }),
  ).not.toBeInTheDocument();
});

it('adds the selected exact quantity and updates the shared header cart badge', async () => {
  view('/shop/test-shop');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  fireEvent.change(screen.getByRole('spinbutton', { name: 'จำนวน กาแฟ' }), {
    target: { value: '3' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' }));
  expect(
    JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].quantity,
  ).toBe('3.000');
  expect(screen.getByRole('link', { name: 'ตะกร้า (1)' })).toBeVisible();
  expect(
    screen.getByRole('status', { name: 'ผลการเพิ่มสินค้า' }),
  ).toHaveTextContent('เพิ่ม กาแฟ');
});

it('announces a successful cart addition in English', async () => {
  view('/shop/test-shop', true);
  await screen.findByRole('heading', { name: 'กาแฟ' });
  const status = screen.getByRole('status', { name: 'Add product result' });
  expect(status).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
  expect(status).toHaveTextContent('Added กาแฟ to cart');
  expect(
    JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].quantity,
  ).toBe('1.000');
});

it('announces a rejected addition when the stored cart has exhausted stock', async () => {
  view('/shop/test-shop');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  const add = screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' });
  expect(add).toBeEnabled();
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([{ ...product, quantity: '5.000' }]),
  );
  fireEvent.click(add);
  expect(
    screen.getByRole('status', { name: 'ผลการเพิ่มสินค้า' }),
  ).toHaveTextContent('เพิ่มสินค้าไม่ได้ กรุณาตรวจจำนวนและสต็อกล่าสุด');
  expect(
    JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].quantity,
  ).toBe('5.000');
});

it('validates quantity against available stock including the existing cart', async () => {
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([{ ...product, quantity: '4.000' }]),
  );
  view('/shop/test-shop');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  const input = screen.getByRole('spinbutton', { name: 'จำนวน กาแฟ' });
  fireEvent.change(input, { target: { value: '2' } });
  expect(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' })).toBeDisabled();
  fireEvent.change(input, { target: { value: '0.5' } });
  expect(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' })).toBeDisabled();
  fireEvent.change(input, { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' }));
  expect(
    JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].quantity,
  ).toBe('5.000');
  expect(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' })).toBeDisabled();
});

it('allows a menu-only item without displaying a stock balance', async () => {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('/products?'))
      return response({
        items: [{ ...product, stock_policy: 'MENU_ONLY', available: null }],
        total: 1,
        page: 1,
        page_size: 24,
      });
    return response(settings);
  });
  view('/shop/test-shop');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  const input = screen.getByRole('spinbutton', { name: 'จำนวน กาแฟ' });
  expect(input).toBeEnabled();
  expect(screen.queryByText(/คงเหลือ 0/)).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' }));
  expect(
    JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].quantity,
  ).toBe('2.000');
});

it.each([undefined, 'FUTURE'])(
  'disables storefront products with a missing or unknown policy %s',
  async (policy) => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/products?'))
        return response({
          items: [{ ...product, stock_policy: policy }],
          total: 1,
          page: 1,
          page_size: 24,
        });
      return response(settings);
    });
    view('/shop/test-shop');
    await screen.findByRole('heading', { name: 'กาแฟ' });
    expect(
      screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' }),
    ).toBeDisabled();
  },
);

it('requests category and sort without an availability filter and resets pagination', async () => {
  const category = '22222222-2222-4222-8222-222222222222';
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('/products?')) {
      const page = Number(
        new URL(url, 'http://fixture.test').searchParams.get('page'),
      );
      return response({
        items: [
          { ...product, category_id: category, category_name: 'เครื่องดื่ม' },
        ],
        total: 30,
        page,
        page_size: 24,
        categories: [{ id: category, name: 'เครื่องดื่ม', count: 30 }],
      });
    }
    return response(settings);
  });
  view('/shop/test-shop');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }));
  await screen.findByText('หน้า 2 · 30 รายการ');
  fireEvent.click(screen.getByRole('button', { name: 'เครื่องดื่ม 30' }));
  await waitFor(() => {
    const url = new URL(fetchMock.mock.calls.at(-1)![0], 'http://fixture.test');
    expect(url.searchParams.get('category_id')).toBe(category);
    expect(url.searchParams.get('page')).toBe('1');
  });
  expect(screen.queryByLabelText('สถานะสินค้า')).toBeNull();
  fireEvent.change(screen.getByLabelText('เรียงสินค้า'), {
    target: { value: 'price_asc' },
  });
  await waitFor(() => {
    const url = new URL(fetchMock.mock.calls.at(-1)![0], 'http://fixture.test');
    expect(url.searchParams.has('availability')).toBe(false);
    expect(url.searchParams.get('sort')).toBe('price_asc');
  });
  fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรอง' }));
  await waitFor(() => {
    const url = new URL(fetchMock.mock.calls.at(-1)![0], 'http://fixture.test');
    expect(url.searchParams.has('category_id')).toBe(false);
    expect(url.searchParams.has('availability')).toBe(false);
  });
});

it('switches grid/list display without discarding the cart', async () => {
  view('/shop/test-shop');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' }));
  fireEvent.click(screen.getByRole('button', { name: 'แสดงแบบรายการ' }));
  expect(screen.getByRole('button', { name: 'แสดงแบบรายการ' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByRole('link', { name: 'ตะกร้า (1)' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'แสดงแบบตาราง' }));
  expect(screen.getByRole('button', { name: 'แสดงแบบตาราง' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

it('disables ordering while the published store is closed', async () => {
  fetchMock.mockImplementation(async (url: string) =>
    response(
      url.includes('/products?')
        ? { items: [product], total: 1, page: 1, page_size: 24 }
        : { ...settings, accepting_orders: false },
    ),
  );
  view('/shop/test-shop');
  expect(
    await screen.findByRole('button', { name: 'เพิ่มลงตะกร้า' }),
  ).toBeDisabled();
  expect(
    screen.queryByRole('region', { name: 'ข้อมูลร้าน' }),
  ).not.toBeInTheDocument();
});
it('does not invent an empty shop when loading fails', async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    status: 503,
    json: async () => ({ error: { message: 'ระบบยังไม่พร้อม' } }),
  });
  view('/shop');
  expect(await screen.findByRole('alert')).toHaveTextContent('ระบบยังไม่พร้อม');
  expect(
    screen.queryByText('ยังไม่มีร้านที่เปิดเผยแพร่'),
  ).not.toBeInTheDocument();
});
it('keeps table QR context through cart review and submission', async () => {
  const tableToken = 'c'.repeat(64);
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/quote'))
      return response({ ...quote, table_code: 'T01' });
    if (url.endsWith('/orders') || url.endsWith('/track'))
      return response({ ...order, table_code: 'T01' });
    if (url.includes('/products?'))
      return response({ items: [product], total: 1, page: 1, page_size: 24 });
    return response(settings);
  });
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([{ ...product, quantity: '1.000' }]),
  );
  view(`/shop/test-shop?table=${tableToken}`);
  const cartLink = screen.getByRole('link', { name: /ตะกร้า/ });
  expect(cartLink).toHaveAttribute(
    'href',
    `/shop/test-shop/cart?table=${tableToken}`,
  );
  fireEvent.click(cartLink);
  const review = await screen.findByRole('button', {
    name: 'ตรวจสอบรายการและยอดล่าสุด',
  });
  await waitFor(() => expect(review).toBeEnabled());
  fireEvent.click(review);
  expect(await screen.findByText('โต๊ะ T01')).toBeVisible();
  fireEvent.change(screen.getByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'), {
    target: { value: 'Synthetic guest' },
  });
  fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
    target: { value: '0800000000' },
  });
  fireEvent.click(screen.getByRole('radio', { name: 'ชำระเงินที่ร้าน' }));
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(
    screen.getByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
  );
  expect(
    await screen.findByRole('heading', { name: 'คำสั่งซื้อของฉัน' }),
  ).toBeVisible();
  expect(await screen.findByText('โต๊ะ T01')).toBeVisible();
  for (const endpoint of ['/quote', '/orders']) {
    const call = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith(endpoint),
    );
    expect(JSON.parse(call![1].body)).toEqual(
      expect.objectContaining({
        table_token: tableToken,
        fulfillment: 'PICKUP',
      }),
    );
  }
});

it.each([
  'table=invalid',
  'table=',
  `table=${'A'.repeat(64)}`,
  `table=${'a'.repeat(64)}&table=${'b'.repeat(64)}`,
])(
  'does not silently change an invalid QR into ordinary pickup: %s',
  async (search) => {
    localStorage.setItem(
      'shop-cart:test-shop',
      JSON.stringify([{ ...product, quantity: '1.000' }]),
    );
    view(`/shop/test-shop/cart?${search}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'ลิงก์โต๊ะไม่ถูกต้อง',
    );
    expect(
      screen.getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' }),
    ).toBeDisabled();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith('/quote')),
    ).toBe(false);
  },
);

it('invalidates a reviewed quote after quantity changes', async () => {
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([{ ...product, quantity: '1.000' }]),
  );
  view('/shop/test-shop/cart');
  const review = await screen.findByRole('button', {
    name: 'ตรวจสอบรายการและยอดล่าสุด',
  });
  await waitFor(() => expect(review).toBeEnabled());
  fireEvent.click(review);
  expect(
    await screen.findByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
  ).toBeVisible();
  const quotesBeforeChange = fetchMock.mock.calls.filter(([url]) =>
    String(url).endsWith('/quote'),
  ).length;
  fireEvent.click(screen.getAllByRole('button', { name: 'กลับไปตะกร้า' })[0]);
  fireEvent.change(screen.getByLabelText('จำนวน กาแฟ'), {
    target: { value: '2' },
  });
  expect(
    screen.queryByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
  ).not.toBeInTheDocument();
  expect(
    JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].quantity,
  ).toBe('2.000');
  fireEvent.click(
    screen.getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' }),
  );
  await screen.findByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' });
  const quotes = fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith('/quote'))
    .slice(quotesBeforeChange);
  expect(quotes.length).toBeGreaterThan(0);
  for (const call of quotes) {
    expect(JSON.parse(call[1].body).items).toEqual([
      { variant_id: product.variant_id, quantity: '2.000' },
    ]);
  }
});
it('retries an uncertain order with the same body, token and idempotency key', async () => {
  let attempts = 0;
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/orders') && attempts++ === 0)
      return {
        ok: false,
        status: 503,
        json: async () => ({
          error: {
            code: 'DEPENDENCY_UNAVAILABLE',
            message: 'เครือข่ายขัดข้อง',
          },
        }),
      };
    return response(
      url.endsWith('/quote')
        ? quote
        : url.endsWith('/orders') || url.endsWith('/track')
          ? order
          : settings,
    );
  });
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([{ ...product, quantity: '1.000' }]),
  );
  view('/shop/test-shop/cart');
  const review = await screen.findByRole('button', {
    name: 'ตรวจสอบรายการและยอดล่าสุด',
  });
  await waitFor(() => expect(review).toBeEnabled());
  fireEvent.click(review);
  fireEvent.change(
    await screen.findByLabelText('ชื่อผู้สั่งซื้อหรือผู้รับสินค้า'),
    {
      target: { value: 'ลูกค้าทดสอบ' },
    },
  );
  const payment = screen.getByRole('radio', { name: 'ชำระเงินที่ร้าน' });
  const consent = screen.getByRole('checkbox');
  expect(consent).toBeRequired();
  fireEvent.change(screen.getByLabelText('เบอร์ติดต่อ'), {
    target: { value: '0812345678' },
  });
  fireEvent.click(payment);
  fireEvent.click(consent);
  fireEvent.click(
    screen.getByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'เครือข่ายขัดข้อง',
  );
  expect(sessionStorage.getItem('shop-pending:test-shop')).not.toContain(
    '0812345678',
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'ลองส่งคำขอเดิมอีกครั้ง' }),
  );
  expect(
    await screen.findByRole('heading', { name: 'คำสั่งซื้อของฉัน' }),
  ).toBeVisible();
  const writes = fetchMock.mock.calls.filter(([url]) =>
    String(url).endsWith('/orders'),
  );
  expect(
    await screen.findByText(/กรุณารอร้านยืนยันพร้อมรับก่อนเดินทาง/),
  ).toBeVisible();
  expect(screen.queryByText(/ยังไม่กันสต็อก/)).not.toBeInTheDocument();
  expect(writes).toHaveLength(2);
  expect(writes[0][1].body).toBe(writes[1][1].body);
  expect(writes[0][1].headers['Idempotency-Key']).toBe(
    writes[1][1].headers['Idempotency-Key'],
  );
  expect(localStorage.getItem('shop-cart:test-shop')).toBe('[]');
  expect(sessionStorage.getItem('shop-pending:test-shop')).toBeNull();
});
it('renders product image in cart when image_url is available', async () => {
  localStorage.setItem(
    'shop-cart:test-shop',
    JSON.stringify([
      {
        ...product,
        quantity: '1.000',
        image_url: 'https://example.com/coffee.jpg',
      },
    ]),
  );
  view('/shop/test-shop/cart');
  const img = await screen.findByRole('img', { name: product.product_name });
  expect(img).toHaveAttribute('src', 'https://example.com/coffee.jpg');
});

it('requires the private access fragment to track an order', () => {
  view('/shop/test-shop/orders/order');
  expect(screen.getByRole('alert')).toHaveTextContent('ลิงก์ติดตามไม่ครบ');
  expect(fetchMock).not.toHaveBeenCalled();
});

describe('storefront reference layout', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (
      this: HTMLDialogElement,
    ) {
      this.setAttribute('open', '');
    });
    HTMLDialogElement.prototype.close = vi.fn(function (
      this: HTMLDialogElement,
    ) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    });
  });

  it('shows a store hero with a cover chosen from the food category and a real rating', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/v1/storefronts') return response([]);
      if (url.includes('/products?'))
        return response({ items: [product], total: 1, page: 1, page_size: 24 });
      return response({
        ...settings,
        category_codes: ['drinks'],
        rating_summary: { average_rating: 4.8, review_count: 326 },
      });
    });
    view('/shop/test-shop');
    const hero = await screen.findByRole('region', { name: settings.name });
    await waitFor(() =>
      expect(hero.querySelector('img')).toHaveAttribute(
        'src',
        '/images/customer/cover-cafe.webp',
      ),
    );
    expect(within(hero).getByText('4.8')).toBeVisible();
    expect(within(hero).getByText('326 รีวิว')).toBeVisible();
    expect(within(hero).getByText('เปิดร้าน')).toBeVisible();
  });

  it('falls back to the restaurant cover and hides ratings without a rating summary', async () => {
    view('/shop/test-shop');
    const hero = await screen.findByRole('region', { name: settings.name });
    expect(hero.querySelector('img')).toHaveAttribute(
      'src',
      '/images/customer/cover-restaurant.webp',
    );
    expect(within(hero).queryByText(/รีวิว/)).toBeNull();
  });

  it('switches between menu, store info and review tabs', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/products?'))
        return response({ items: [product], total: 1, page: 1, page_size: 24 });
      return response({
        ...settings,
        delivery_enabled: true,
        shipping_fee: '20.00',
      });
    });
    view('/shop/test-shop');
    await screen.findByRole('heading', { name: 'กาแฟ' });
    const tabs = within(
      screen.getByRole('tablist', { name: 'ข้อมูลหน้าร้าน' }),
    );
    const menu = tabs.getByRole('tab', { name: 'เมนูอาหาร' });
    expect(menu).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(tabs.getByRole('tab', { name: 'ข้อมูลร้าน' }));
    const info = screen.getByRole('tabpanel', { name: 'ข้อมูลร้าน' });
    expect(within(info).getByText(settings.contact_phone)).toBeVisible();
    expect(within(info).getByText(settings.description)).toBeVisible();
    expect(within(info).queryByText(settings.pickup_instructions)).toBeNull();
    expect(within(info).getByText('ค่าจัดส่ง ฿20.00')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'กาแฟ' })).toBeNull();

    fireEvent.click(tabs.getByRole('tab', { name: 'รีวิว' }));
    const reviews = screen.getByRole('tabpanel', { name: 'รีวิว' });
    expect(within(reviews).getByRole('heading', { level: 2 })).toBeVisible();

    fireEvent.keyDown(tabs.getByRole('tab', { name: 'รีวิว' }), {
      key: 'ArrowRight',
    });
    expect(menu).toHaveAttribute('aria-selected', 'true');
    expect(menu).toHaveFocus();
  });

  it.each([
    [
      false,
      'ข้อมูลร้าน',
      '10:00–20:30 น. (เวลาไทย)',
      'หยุดวันจันทร์',
      'ซีฟู้ด',
      'ปิดร้าน',
    ],
    [
      true,
      'Store info',
      '10:00–20:30 (Thailand time)',
      'Closed on Monday',
      'Seafood',
      'Orders temporarily closed',
    ],
  ] as const)(
    'shows local hours separately from online ordering (English=%s)',
    async (english, tab, hours, holiday, category, closed) => {
      fetchMock.mockImplementation(async (url: string) => {
        if (url === '/api/v1/storefronts') return response([]);
        if (url.includes('/products?'))
          return response({
            items: [product],
            total: 1,
            page: 1,
            page_size: 24,
          });
        return response({
          ...settings,
          accepting_orders: false,
          category_codes: ['seafood'],
          opening_hours: {
            opens: '10:00',
            closes: '20:30',
            closed_weekday: 1,
            timezone: 'Asia/Bangkok',
          },
        });
      });
      view('/shop/test-shop', english);
      fireEvent.click(await screen.findByRole('tab', { name: tab }));
      const info = within(screen.getByRole('tabpanel', { name: tab }));
      expect(info.getByText(hours)).toBeVisible();
      expect(info.getByText(holiday)).toBeVisible();
      expect(info.getByText(category)).toBeVisible();
      expect(screen.getByText(closed)).toBeVisible();
    },
  );

  it.each([
    [
      false,
      'ข้อมูลร้าน',
      'เปิด 24 ชั่วโมงทุกวัน ไม่มีวันหยุด',
      'ปิดร้าน',
    ],
    [
      true,
      'Store info',
      'Open 24 hours every day',
      'Orders temporarily closed',
    ],
  ] as const)(
    'shows Yam open 24/7 without overriding a pause in online orders (English=%s)',
    async (english, tab, hours, paused) => {
      fetchMock.mockImplementation(async (url: string) => {
        if (url === '/api/v1/storefronts') return response([]);
        if (url.includes('/products?'))
          return response({ items: [], total: 0, page: 1, page_size: 24 });
        return response({
          ...settings,
          slug: 'erthehe',
          name: 'yam',
          accepting_orders: false,
        });
      });
      view('/shop/erthehe', english);
      fireEvent.click(await screen.findByRole('tab', { name: tab }));
      const info = within(screen.getByRole('tabpanel', { name: tab }));
      expect(info.getByText(hours)).toBeVisible();
      expect(screen.getByText(paused)).toBeVisible();
    },
  );

  it('claims "no reviews" only when the settings report zero reviews', async () => {
    // The settings omit the summary, so the count is unknown.
    view('/shop/test-shop');
    await screen.findByRole('heading', { name: 'กาแฟ' });
    fireEvent.click(screen.getByRole('tab', { name: 'รีวิว' }));
    const unknown = screen.getByRole('tabpanel', { name: 'รีวิว' });
    expect(within(unknown).queryByText('ยังไม่มีรีวิว')).toBeNull();
  });

  it('shows verified written reviews from the storefront settings', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/v1/storefronts') return response([]);
      if (url.includes('/products?'))
        return response({ items: [], total: 0, page: 1, page_size: 24 });
      return response({
        ...settings,
        rating_summary: { average_rating: 5, review_count: 1 },
        recent_reviews: [
          {
            rating: 5,
            comment: 'Quick pickup',
            created_at: '2026-12-04T20:00:00Z',
          },
        ],
      });
    });
    view('/shop/test-shop', true);
    fireEvent.click(await screen.findByRole('tab', { name: 'Reviews' }));
    const panel = within(screen.getByRole('tabpanel', { name: 'Reviews' }));
    expect(panel.getByText('Verified customer')).toBeVisible();
    expect(panel.getByText('5 out of 5')).toBeVisible();
    expect(panel.getByText('Quick pickup')).toBeVisible();
    expect(panel.getByText('5 Dec 2026')).toBeVisible();
    expect(panel.queryByText('Sample customer reviews')).toBeNull();
  });

  it('says "no reviews" when the settings report none', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/v1/storefronts') return response([]);
      if (url.includes('/products?'))
        return response({ items: [product], total: 1, page: 1, page_size: 24 });
      return response({
        ...settings,
        rating_summary: { average_rating: null, review_count: 0 },
      });
    });
    view('/shop/test-shop');
    await screen.findByRole('heading', { name: 'กาแฟ' });
    fireEvent.click(screen.getByRole('tab', { name: 'รีวิว' }));
    expect(
      await within(screen.getByRole('tabpanel', { name: 'รีวิว' })).findByText(
        'ยังไม่มีรีวิว',
      ),
    ).toBeVisible();
  });

  it('shows no delivery fee when the store does not deliver', async () => {
    view('/shop/test-shop');
    await screen.findByRole('heading', { name: 'กาแฟ' });
    fireEvent.click(screen.getByRole('tab', { name: 'ข้อมูลร้าน' }));
    const info = screen.getByRole('tabpanel', { name: 'ข้อมูลร้าน' });
    expect(within(info).getByText('ไม่มีบริการจัดส่ง')).toBeVisible();
    expect(within(info).queryByText(/ค่าจัดส่ง/)).toBeNull();
  });

  it('opens menu details from a card, adds to the cart and returns focus', async () => {
    view('/shop/test-shop');
    await screen.findByRole('heading', { name: 'กาแฟ' });
    const opener = screen.getByRole('button', { name: 'ดูรายละเอียด กาแฟ' });
    fireEvent.click(opener);
    const dialog = within(screen.getByRole('dialog', { name: 'กาแฟ' }));
    fireEvent.click(dialog.getByRole('button', { name: 'เพิ่มลงตะกร้า' }));
    expect(
      JSON.parse(localStorage.getItem('shop-cart:test-shop')!)[0].quantity,
    ).toBe('1.000');
    expect(
      screen.getByRole('status', { name: 'ผลการเพิ่มสินค้า' }),
    ).toHaveTextContent('เพิ่ม กาแฟ');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('filters menu categories from the sidebar and the mobile sheet', async () => {
    const category = '22222222-2222-4222-8222-222222222222';
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/products?'))
        return response({
          items: [{ ...product, category_id: category }],
          total: 2,
          page: 1,
          page_size: 24,
          categories: [{ id: category, name: 'เครื่องดื่ม', count: 2 }],
        });
      return response(settings);
    });
    view('/shop/test-shop');
    await screen.findByRole('heading', { name: 'กาแฟ' });
    const sidebar = within(
      screen.getByRole('complementary', { name: 'หมวดหมู่เมนู' }),
    );
    const drinks = await sidebar.findByRole('button', {
      name: 'เครื่องดื่ม 2',
    });
    fireEvent.click(drinks);
    expect(
      await sidebar.findByRole('button', {
        name: 'เครื่องดื่ม 2',
        pressed: true,
      }),
    ).toBeVisible();
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes(`category_id=${category}`),
      ),
    ).toBe(true);
    const opener = screen.getByRole('button', {
      name: 'หมวดหมู่เมนู: เครื่องดื่ม',
    });
    fireEvent.click(opener);
    const sheet = within(screen.getByRole('dialog', { name: 'หมวดหมู่เมนู' }));
    fireEvent.click(sheet.getByRole('button', { name: 'ทั้งหมด 2' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveAccessibleName('หมวดหมู่เมนู');
    expect(opener).toHaveFocus();
  });
});

it('toggles favorite on a product in grid and list view', async () => {
  view('/shop/test-shop');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  const favBtn = screen.getByRole('button', { name: 'บันทึกในรายการโปรด' });
  expect(favBtn).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(favBtn);
  expect(
    screen.getByRole('button', { name: 'นำออกจากรายการโปรด' }),
  ).toHaveAttribute('aria-pressed', 'true');

  fireEvent.click(screen.getByRole('button', { name: 'แสดงแบบรายการ' }));
  const favBtnList = screen.getByRole('button', { name: 'นำออกจากรายการโปรด' });
  expect(favBtnList).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(favBtnList);
  expect(
    screen.getByRole('button', { name: 'บันทึกในรายการโปรด' }),
  ).toHaveAttribute('aria-pressed', 'false');
});

it('enriches a known pilot store with database rating, phone, hours and area-free pickup instructions', async () => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2026-12-06T22:00:00+07:00'),
  });
  try {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/v1/storefronts') return response([]);
      if (url.includes('/products?'))
        return response({ items: [product], total: 1, page: 1, page_size: 24 });
      return response({
        slug: 'market-kaprao-pa-prik',
        name: 'ครัวป้าพริก',
        description: 'ครัวตามสั่งผัดทีละจาน มีจานข้าวกับกับข้าวแยก',
        contact_phone: '',
        pickup_instructions:
          'รับที่เคาน์เตอร์ร้านครัวป้าพริก ในซอยกระทะ แจ้งเลขออเดอร์ก่อนรับ',
        delivery_enabled: false,
        shipping_fee: '0.00',
        published: true,
        accepting_orders: false,
        revision: 18,
        rating_summary: { average_rating: 4.3, review_count: 3 },
      });
    });
    view('/shop/market-kaprao-pa-prik');
    const hero = await screen.findByRole('region', { name: 'ครัวป้าพริก' });
    expect(within(hero).getByText('4.3')).toBeVisible();
    expect(within(hero).getByText('3 รีวิว')).toBeVisible();
    expect(within(hero).getByText('ปิดร้าน')).toBeVisible();

    fireEvent.click(screen.getByRole('tab', { name: 'ข้อมูลร้าน' }));
    const info = screen.getByRole('tabpanel', { name: 'ข้อมูลร้าน' });
    expect(within(info).getByText('081-234-5601')).toBeVisible();
    expect(
      within(info).getByText(
        'ครัวตามสั่งผัดทีละจาน มีจานข้าวกับกับข้าวแยก',
      ),
    ).toBeVisible();
    expect(within(info).queryByText(/ในซอยกระทะ/)).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'รีวิว' }));
    const reviews = screen.getByRole('tabpanel', { name: 'รีวิว' });
    expect(within(reviews).getByText('4.3')).toBeVisible();
    expect(within(reviews).getByText('3 รีวิว')).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

it('initializes menu search from ?q= and records dish interactions for recommendations', async () => {
  view('/shop/test-shop?q=%E0%B8%81%E0%B8%B2%E0%B9%81%E0%B8%9F');
  await screen.findByRole('heading', { name: 'กาแฟ' });
  expect(screen.getByRole('searchbox')).toHaveValue('กาแฟ');

  await waitFor(() => {
    const productCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes('/products?'),
    );
    expect(productCall).toBeDefined();
    expect(
      new URL(productCall![0], 'http://fixture.test').searchParams.get(
        'search',
      ),
    ).toBe('กาแฟ');
  });

  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มลงตะกร้า' }));

  const suggestions = getPopularSuggestions({ language: 'th' });
  expect(suggestions.personalized).toBe(true);
  expect(
    suggestions.items.some(
      (item) =>
        item.label === 'กาแฟ' &&
        item.to === `/shop/test-shop?q=${encodeURIComponent('กาแฟ')}`,
    ),
  ).toBe(true);
  expect(
    suggestions.items.some(
      (item) => item.label === 'ร้านทดสอบ' && item.to === '/shop/test-shop',
    ),
  ).toBe(true);
});
