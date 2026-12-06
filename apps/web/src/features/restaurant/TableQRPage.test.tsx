import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type PropsWithChildren } from 'react';
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { StorefrontError } from '../../lib/storefront-api';
import { renderInEnglish } from '../../test/render';
import { TableQRPage } from './TableQRPage';
import { tableQRRoute } from './table-qr-link';
import { rememberTableOrder, tableSessionScope } from './table-session';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../lib/storefront-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/storefront-api')>()),
  storefrontRequest: request,
}));
const payment = vi.hoisted(() => ({
  request: vi.fn(),
  open: vi.fn(),
  mockReset() {
    this.request.mockReset();
    this.open.mockReset();
  },
}));
vi.mock('../storefront/shop-payment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storefront/shop-payment')>()),
  requestShopPayment: payment.request,
  openPaymentPage: payment.open,
}));

const restaurantID = '11111111-1111-4111-8111-111111111111';
const token = 'a'.repeat(64);
const table = { code: 'T1', name: 'Window' };
const menu = [
  { name: 'Basil rice', category: 'Rice', variant: 'Regular', price: '65.50' },
  { name: 'Basil rice', category: 'Rice', variant: 'Large', price: '85.25' },
];

function scan(qr = token) {
  renderScan(qr);
}

function renderScan(qr = token) {
  return renderInEnglish(
    <MemoryRouter initialEntries={[`/table/${restaurantID}#${qr}`]}>
      <Routes>
        <Route
          path={tableQRRoute}
          element={
            <>
              <TableQRPage />
              <ScanLocation />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
    { wrapper: QueryWrapper },
  );
}

function ScanLocation() {
  return <span aria-label="Current scan">{useLocation().hash.length}</span>;
}

function QueryWrapper({ children }: PropsWithChildren) {
  const [client] = useState(() => new QueryClient());
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function addFood(name: string, variant: string) {
  const card = screen
    .getAllByRole('article', { name })
    .find((element) => within(element).queryByText(variant));
  if (!card) throw new Error('Menu variant not shown: ' + variant);
  fireEvent.click(within(card).getByRole('button', { name: 'Add to cart' }));
}

const shopSettings = {
  slug: 'baan-khao',
  name: 'Baan Khao',
  payment_mode: 'test',
  promptpay_available: true,
  cash_available: true,
};

const trackedOrder = {
  id: 'order-table-1',
  number: 'TB-1001',
  status: 'PREPARING',
  estimated_total: '65.50',
  payment_method: 'CASH',
  payment_status: 'UNPAID',
  table_code: 'T1',
  items: [],
  events: [],
};

function routeRequests(responses: Record<string, unknown>) {
  request.mockImplementation((path: string) =>
    path in responses
      ? Promise.resolve(responses[path])
      : Promise.reject(new Error(`unexpected request ${path}`)),
  );
}

beforeEach(() => {
  request.mockReset();
  payment.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

it('opens the scanned restaurant with its table and menu without a shop directory', async () => {
  request.mockResolvedValue({
    ...table,
    restaurant: {
      name: 'Baan Khao',
      cover_image_url: '/images/restaurant-cover.webp',
      menu: [{ ...menu[0], image_url: '/images/menu/basil.jpg' }],
    },
  });
  scan();
  expect(
    await screen.findByRole('heading', { name: 'Baan Khao' }),
  ).toBeVisible();
  expect(screen.getByText('Window')).toBeVisible();
  expect(screen.getByText('Basil rice')).toBeVisible();
  expect(screen.getByText('฿65.50')).toBeVisible();
  expect(screen.getByRole('tablist')).toBeVisible();
  const header = screen.getByRole('banner', { name: 'Table menu' });
  expect(
    within(header).getByRole('button', { name: 'Cart (0)' }),
  ).toBeVisible();
  expect(within(header).getByRole('button', { name: 'English' })).toBeVisible();
  expect(
    within(screen.getByRole('main')).getByText('Dine in · Table T1'),
  ).toBeVisible();
  expect(screen.getAllByRole('tab')).toHaveLength(1);
  expect(
    screen.queryByRole('link', { name: /sign in|all stores/i }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }));
  expect(screen.getByRole('main')).toHaveFocus();
  expect(screen.getByLabelText('Current scan')).toHaveTextContent('65');
  const product = screen.getByRole('article', { name: 'Basil rice' });
  expect(
    within(product).getByRole('img', { name: 'Basil rice' }),
  ).toHaveAttribute('src', '/images/menu/basil.jpg');
  expect(
    screen.getByRole('region', { name: 'Baan Khao' }).querySelector('img'),
  ).toHaveAttribute('src', '/images/restaurant-cover.webp');
  expect(
    within(product).getByRole('spinbutton', { name: /Basil rice/ }),
  ).toHaveValue(1);
  fireEvent.click(
    within(product).getByRole('button', { name: /details.*Basil rice/i }),
  );
  expect(
    await screen.findByRole('dialog', { name: 'Basil rice' }),
  ).toBeVisible();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(
    '/table-qr/resolve',
    expect.objectContaining({
      body: { organization_id: restaurantID, table_token: token },
    }),
  );
});

it('selects food and reviews the exact table cart without submitting an order', async () => {
  request.mockResolvedValue({
    ...table,
    restaurant: { name: 'Baan Khao', menu },
  });
  scan();
  await screen.findByRole('heading', { name: 'Baan Khao' });
  const regular = screen
    .getAllByRole('article', { name: 'Basil rice' })
    .find((element) => within(element).queryByText('Regular'))!;
  fireEvent.change(within(regular).getByRole('spinbutton'), {
    target: { value: '2' },
  });
  addFood('Basil rice', 'Regular');
  addFood('Basil rice', 'Large');
  fireEvent.click(screen.getByRole('button', { name: 'View Order (3)' }));
  expect(
    Object.keys(localStorage).some((key) => key.startsWith('shop-cart:')),
  ).toBe(false);

  expect(screen.getByRole('heading', { name: 'Your cart' })).toHaveFocus();
  const cart = screen.getByRole('region', { name: 'Your cart' });
  expect(within(cart).getByText('Dine in · Table T1')).toBeVisible();
  const fulfillmentGroup = within(cart).getByRole('group', {
    name: 'How to get your food',
  });
  const fulfillmentButtons = within(fulfillmentGroup).getAllByRole('button');
  expect(fulfillmentButtons).toHaveLength(2);
  expect(fulfillmentButtons[0]).toHaveAttribute('aria-pressed', 'true');
  expect(fulfillmentButtons[1]).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(fulfillmentButtons[1]);
  expect(fulfillmentButtons[0]).toHaveAttribute('aria-pressed', 'false');
  expect(fulfillmentButtons[1]).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(fulfillmentButtons[0]);
  expect(
    within(within(cart).getByRole('status')).getByText('฿216.25'),
  ).toBeVisible();
  expect(
    within(cart).getByText(/Show this list to a staff member/),
  ).toBeVisible();
  fireEvent.click(
    within(cart).getByRole('button', {
      name: 'Decrease quantity for Basil rice (Regular)',
    }),
  );
  expect(
    within(within(cart).getByRole('status')).getByText('฿150.75'),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));
  expect(screen.getByRole('heading', { name: 'Baan Khao' })).toHaveFocus();
  expect(screen.getByRole('button', { name: 'View Order (2)' })).toBeVisible();
  expect(request).toHaveBeenCalledTimes(1);
});

it('keeps the selected table and food when browsing by category, search, and list view', async () => {
  request.mockResolvedValue({
    ...table,
    restaurant: {
      name: 'Baan Khao',
      menu: [
        ...menu,
        {
          name: 'Thai tea',
          category: 'Drinks',
          variant: 'Iced',
          price: '40.00',
        },
      ],
    },
  });
  scan();
  const categories = await screen.findByRole('complementary', {
    name: 'Menu categories',
  });
  fireEvent.click(within(categories).getByRole('button', { name: /^Drinks/ }));
  expect(
    screen.queryByRole('heading', { name: 'Basil rice' }),
  ).not.toBeInTheDocument();
  addFood('Thai tea', 'Iced');
  fireEvent.click(within(categories).getByRole('button', { name: /^All/ }));

  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: ' LARGE ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(screen.queryByText('Regular')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'List view' }));
  expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  addFood('Basil rice', 'Large');
  fireEvent.click(screen.getByRole('button', { name: 'View Order (2)' }));

  const cart = screen.getByRole('region', { name: 'Your cart' });
  expect(within(cart).getByText('Dine in · Table T1')).toBeVisible();
  expect(within(cart).getByText('Thai tea')).toBeVisible();
  expect(
    within(within(cart).getByRole('status')).getByText('฿125.25'),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back to menu' }));
  expect(screen.getByRole('searchbox')).toHaveValue(' LARGE ');
  expect(
    screen.queryByRole('heading', { name: 'Thai tea' }),
  ).not.toBeInTheDocument();
});

it('clears the selection when opening a different table QR', async () => {
  const otherToken = 'b'.repeat(64);
  request.mockImplementation(
    (_path: string, { body }: { body: { table_token: string } }) =>
      Promise.resolve({
        code: body.table_token === token ? 'T1' : 'T2',
        name: body.table_token === token ? 'Window' : 'Patio',
        restaurant: { name: 'Baan Khao', menu },
      }),
  );
  renderInEnglish(
    <MemoryRouter initialEntries={[`/table/${restaurantID}#${token}`]}>
      <Link to={`/table/${restaurantID}#${otherToken}`}>Scan patio QR</Link>
      <Routes>
        <Route path={tableQRRoute} element={<TableQRPage />} />
      </Routes>
    </MemoryRouter>,
    { wrapper: QueryWrapper },
  );
  await screen.findByRole('heading', { name: 'Baan Khao' });
  addFood('Basil rice', 'Regular');
  expect(screen.getByRole('button', { name: 'View Order (1)' })).toBeVisible();
  fireEvent.click(screen.getByRole('link', { name: 'Scan patio QR' }));
  expect(await screen.findByText('Patio')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /^View Order/ }),
  ).not.toBeInTheDocument();
  expect(
    within(screen.getByRole('main')).getByText('Dine in · Table T2'),
  ).toBeVisible();
});

it('keeps an incomplete restaurant at the table-only screen', async () => {
  request.mockResolvedValue(table);
  scan();
  expect(await screen.findByRole('heading', { name: 'Window' })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Menu' }),
  ).not.toBeInTheDocument();
});

it('rejects an invalid QR without requesting the menu', async () => {
  scan('invalid');
  expect(await screen.findByRole('status')).toHaveTextContent(
    'This QR code is unavailable',
  );
  expect(request).not.toHaveBeenCalled();
});

it('shows no restaurant for a rejected QR', async () => {
  request.mockRejectedValue(new StorefrontError(404, 'NOT_FOUND', 'Not found'));
  scan();
  expect(
    await screen.findByText(/^This QR code is unavailable/),
  ).toHaveAttribute('role', 'status');
  expect(
    screen.queryByRole('heading', { name: 'Menu' }),
  ).not.toBeInTheDocument();
});

it('lets the guest retry a failed scan and explains an empty menu', async () => {
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
    ...table,
    restaurant: { name: 'Baan Khao', menu: [] },
  });
  scan();
  expect(await screen.findByRole('alert')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Try loading again' }));
  expect(await screen.findByText('No menu items yet.')).toBeVisible();
});

it('renders the platform footer with copyright and policy links', async () => {
  request.mockResolvedValue({
    ...table,
    restaurant: { name: 'Baan Khao', menu: [] },
  });
  scan();
  expect(await screen.findByText('No menu items yet.')).toBeVisible();
  const footer = screen.getByRole('contentinfo');
  expect(footer).toHaveClass('table-menu-footer');
  expect(
    within(footer).getByText(
      `© ${new Date().getFullYear()} VELOPOS · Smart POS Platform`,
    ),
  ).toBeVisible();
  expect(
    within(footer).getByRole('link', { name: 'Terms of Service' }),
  ).toHaveAttribute('href', '/help');
  expect(
    within(footer).getByRole('link', { name: 'Privacy Policy' }),
  ).toHaveAttribute('href', '/help');
});

it('supports storefront-style steps, staff display mode, item removal, and empty state', async () => {
  request.mockResolvedValue({
    ...table,
    restaurant: { name: 'Baan Khao', menu },
  });
  scan();
  await screen.findByRole('heading', { name: 'Baan Khao' });
  addFood('Basil rice', 'Regular');
  fireEvent.click(screen.getByRole('button', { name: 'View Order (1)' }));

  const cart = screen.getByRole('region', { name: 'Your cart' });
  const steps = within(cart).getByRole('navigation', { name: 'Order steps' });
  expect(within(steps).getByText('Table cart').closest('li')).toHaveAttribute(
    'aria-current',
    'step',
  );
  expect(within(cart).getByText('Window')).toBeVisible();
  expect(within(cart).getByText('Dine-in')).toBeVisible();
  expect(within(cart).getByText('Order summary')).toBeVisible();

  fireEvent.click(
    within(cart).getByRole('button', { name: 'Show order to staff' }),
  );
  expect(within(steps).getByText('Show staff').closest('li')).toHaveAttribute(
    'aria-current',
    'step',
  );
  expect(
    within(cart).queryByRole('button', { name: 'Remove' }),
  ).not.toBeInTheDocument();

  fireEvent.click(within(cart).getByRole('button', { name: 'Edit items' }));
  fireEvent.click(within(cart).getByRole('button', { name: 'Remove' }));
  expect(within(cart).getByText('Your cart is empty.')).toBeVisible();
  fireEvent.click(within(cart).getByRole('button', { name: 'Browse menu' }));
  expect(screen.getByRole('heading', { name: 'Baan Khao' })).toHaveFocus();
});

it('reviews quote and navigates to storefront checkout when slug and variant_id are present', async () => {
  const variantA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const quoteResponse = {
    quote_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    items: [
      {
        variant_id: variantA,
        product_name: 'Basil rice',
        variant_name: 'Regular',
        quantity: '1.000',
        unit_price: '65.50',
        line_total: '65.50',
      },
    ],
    estimated_total: '65.50',
    table_code: 'T1',
  };
  routeRequests({
    '/table-qr/resolve': {
      ...table,
      restaurant: {
        slug: 'baan-khao',
        name: 'Baan Khao',
        menu: [{ ...menu[0], variant_id: variantA }],
      },
    },
    '/baan-khao': shopSettings,
    '/baan-khao/quote': quoteResponse,
    '/baan-khao/orders': {
      id: 'order-table-1',
      number: 'TB-1001',
      estimated_total: '59.00',
      payment_method: 'CASH',
      payment_status: 'UNPAID',
    },
    '/baan-khao/track': trackedOrder,
  });

  function CheckoutProbe() {
    const loc = useLocation();
    return (
      <div data-testid="checkout-probe">
        {loc.pathname}
        {loc.search}
      </div>
    );
  }
  function TrackingProbe() {
    const loc = useLocation();
    return (
      <div data-testid="tracking-probe">
        {loc.pathname}
        {loc.hash}
      </div>
    );
  }

  renderInEnglish(
    <MemoryRouter initialEntries={[`/table/${restaurantID}#${token}`]}>
      <Routes>
        <Route path={tableQRRoute} element={<TableQRPage />} />
        <Route path="/shop/:slug/checkout" element={<CheckoutProbe />} />
        <Route path="/shop/:slug/orders/:orderId" element={<TrackingProbe />} />
      </Routes>
    </MemoryRouter>,
    { wrapper: QueryWrapper },
  );

  await screen.findByRole('heading', { name: 'Baan Khao' });
  addFood('Basil rice', 'Regular');
  fireEvent.click(screen.getByRole('button', { name: 'View Order (1)' }));

  const cart = screen.getByRole('region', { name: 'Your cart' });
  expect(within(cart).getByText('Payment status')).toBeVisible();
  expect(
    within(cart).getByText(
      'Unpaid. The store will confirm the total after submission.',
    ),
  ).toBeVisible();
  expect(within(cart).getByText('Estimated cart total')).toBeVisible();

  const reviewButton = within(cart).getByRole('button', {
    name: 'Review items and latest total',
  });
  fireEvent.click(reviewButton);

  const confirmRegion = await screen.findByRole('region', {
    name: 'Review and confirm order',
  });
  expect(screen.queryByTestId('checkout-probe')).toBeNull();
  expect(localStorage.getItem('shop-cart:baan-khao')).toBeNull();
  expect(request).toHaveBeenCalledWith('/baan-khao/quote', {
    body: {
      fulfillment: 'PICKUP',
      table_token: token,
      items: [{ variant_id: variantA, quantity: '1.000' }],
    },
  });
  expect(within(confirmRegion).getByText('Latest store total')).toBeVisible();
  // Table guests are identified by the table: no name or phone to fill in.
  expect(
    within(confirmRegion).queryByLabelText('Customer name'),
  ).not.toBeInTheDocument();
  expect(
    within(confirmRegion).queryByLabelText('Contact phone'),
  ).not.toBeInTheDocument();

  const send = within(confirmRegion).getByRole('button', {
    name: 'Confirm and send order',
  });
  expect(send).toBeDisabled();
  fireEvent.click(
    await within(confirmRegion).findByRole('radio', { name: /Cash/ }),
  );
  fireEvent.click(send);

  // A sent cash order stays at the table and opens the table's order list.
  const orders = await screen.findByRole('region', { name: 'My orders' });
  expect(await within(orders).findByText('#TB-1001')).toBeVisible();
  expect(screen.queryByTestId('tracking-probe')).toBeNull();
  const [, orderBody] = request.mock.calls.find(
    ([path]) => path === '/baan-khao/orders',
  ) as [
    string,
    {
      key: string;
      body: {
        access_token: string;
        payment_method: string;
        customer_name?: string;
        contact_phone?: string;
      };
    },
  ];
  expect(orderBody.body.payment_method).toBe('CASH');
  expect(orderBody.body.customer_name ?? '').toBe('');
  expect(orderBody.body.contact_phone ?? '').toBe('');
  expect(
    within(orders).getByRole('link', { name: /Order details/ }),
  ).toHaveAttribute(
    'href',
    `/shop/baan-khao/orders/${orderBody.key}#access=${orderBody.body.access_token}`,
  );
  expect(screen.queryByTestId('checkout-probe')).toBeNull();
  const saved = JSON.parse(
    localStorage.getItem('shop-saved-orders:v1') ?? '[]',
  ) as { slug: string; orderId: string }[];
  expect(saved).toEqual([
    expect.objectContaining({ slug: 'baan-khao', orderId: orderBody.key }),
  ]);
});

it('pays a table order with PromptPay right after sending it', async () => {
  const variantA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  routeRequests({
    '/table-qr/resolve': {
      ...table,
      restaurant: {
        slug: 'baan-khao',
        name: 'Baan Khao',
        menu: [{ ...menu[0], variant_id: variantA }],
      },
    },
    '/baan-khao': shopSettings,
    '/baan-khao/quote': {
      quote_id: 'b'.repeat(64),
      items: [
        {
          variant_id: variantA,
          product_name: 'Basil rice',
          variant_name: 'Regular',
          quantity: '1.000',
          unit_price: '65.50',
          line_total: '65.50',
        },
      ],
      estimated_total: '65.50',
      table_code: 'T1',
    },
    '/baan-khao/orders': {
      id: 'order-table-2',
      number: 'TB-1002',
      estimated_total: '65.50',
      payment_method: 'PROMPTPAY',
      payment_status: 'UNPAID',
    },
  });
  payment.request.mockResolvedValue({
    attempt: { state: 'OPEN', amount_minor: 6550, currency: 'thb' },
    url: 'https://checkout.stripe.com/c/pay/cs_test_abc',
  });
  scan();
  await screen.findByRole('heading', { name: 'Baan Khao' });
  addFood('Basil rice', 'Regular');
  fireEvent.click(screen.getByRole('button', { name: 'View Order (1)' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Review items and latest total' }),
  );
  const confirmRegion = await screen.findByRole('region', {
    name: 'Review and confirm order',
  });
  fireEvent.click(
    await within(confirmRegion).findByRole('radio', { name: /PromptPay/ }),
  );
  fireEvent.click(
    within(confirmRegion).getByRole('button', { name: 'Send order and pay' }),
  );
  await vi.waitFor(() =>
    expect(payment.open).toHaveBeenCalledWith(
      'https://checkout.stripe.com/c/pay/cs_test_abc',
    ),
  );
  const [, orderBody] = request.mock.calls.find(
    ([path]) => path === '/baan-khao/orders',
  ) as [
    string,
    { key: string; body: { payment_method: string; access_token: string } },
  ];
  expect(orderBody.body.payment_method).toBe('PROMPTPAY');
  expect(payment.request).toHaveBeenCalledWith(
    'baan-khao',
    orderBody.key,
    orderBody.body.access_token,
    'checkout',
    undefined,
    'test',
  );
});

it('keeps the table cart after a reload but not for another table', async () => {
  const resolve = {
    ...table,
    restaurant: { slug: 'baan-khao', name: 'Baan Khao', menu },
  };
  routeRequests({ '/table-qr/resolve': resolve });
  const first = renderScan();
  await screen.findByRole('heading', { name: 'Baan Khao' });
  addFood('Basil rice', 'Regular');
  expect(screen.getByRole('button', { name: 'View Order (1)' })).toBeVisible();
  first.unmount();

  // A reload of the same table restores the cart.
  renderScan();
  expect(
    await screen.findByRole('button', { name: 'View Order (1)' }),
  ).toBeVisible();
  cleanup();

  // Another table starts empty.
  renderScan('b'.repeat(64));
  await screen.findByRole('heading', { name: 'Baan Khao' });
  expect(
    screen.queryByRole('button', { name: /^View Order/ }),
  ).not.toBeInTheDocument();
  // The table cart never lands in long-lived storage.
  expect(
    Object.keys(localStorage).filter((key) => key.includes('cart')),
  ).toEqual([]);
});

it('lists this device orders for the table in the My orders panel', async () => {
  const orderId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const access = 'f'.repeat(64);
  rememberTableOrder(tableSessionScope(restaurantID, token), {
    slug: 'baan-khao',
    orderId,
    token: access,
    online: false,
  });
  routeRequests({
    '/table-qr/resolve': {
      ...table,
      restaurant: { slug: 'baan-khao', name: 'Baan Khao', menu },
    },
    '/baan-khao/track': { ...trackedOrder, id: orderId },
  });
  scan();
  await screen.findByRole('heading', { name: 'Baan Khao' });
  fireEvent.click(screen.getByRole('button', { name: 'My orders (1)' }));
  const panel = screen.getByRole('region', { name: 'My orders' });
  expect(await within(panel).findByText('#TB-1001')).toBeVisible();
  expect(within(panel).getByText('Preparing')).toBeVisible();
  expect(within(panel).getByText('Cash · not paid yet')).toBeVisible();
  expect(request).toHaveBeenCalledWith('/baan-khao/track', {
    body: { order_id: orderId, access_token: access },
    signal: expect.any(AbortSignal),
  });
  fireEvent.click(within(panel).getByRole('button', { name: 'Order more' }));
  expect(screen.getByRole('heading', { name: 'Baan Khao' })).toHaveFocus();
});

it('requires menu options at the table and quotes the chosen options', async () => {
  const variantA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const sizeGroup = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const large = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  request
    .mockResolvedValueOnce({
      ...table,
      restaurant: {
        slug: 'baan-khao',
        name: 'Baan Khao',
        menu: [
          {
            ...menu[0],
            variant_id: variantA,
            modifier_groups: [
              {
                id: sizeGroup,
                label: 'Size',
                min_choices: 1,
                max_choices: 1,
                options: [{ id: large, label: 'Large', extra_price: '15.00' }],
              },
            ],
          },
        ],
      },
    })
    .mockRejectedValueOnce(new Error('stop after quote'));
  scan();
  const card = await screen.findByRole('article', { name: 'Basil rice' });
  expect(
    within(card).queryByRole('button', { name: 'Add to cart' }),
  ).not.toBeInTheDocument();
  fireEvent.click(within(card).getByRole('button', { name: 'Choose options' }));
  const dialog = await screen.findByRole('dialog', { name: 'Basil rice' });
  const add = within(dialog).getByRole('button', { name: 'Add to cart' });
  expect(add).toBeDisabled();
  fireEvent.click(within(dialog).getByRole('checkbox', { name: /Large/ }));
  fireEvent.click(add);
  fireEvent.click(screen.getByRole('button', { name: 'View Order (1)' }));
  const cart = screen.getByRole('region', { name: 'Your cart' });
  expect(within(cart).getByText('Large')).toBeVisible();
  fireEvent.click(
    within(cart).getByRole('button', { name: 'Review items and latest total' }),
  );
  await within(cart).findByRole('alert');
  expect(request).toHaveBeenNthCalledWith(2, '/baan-khao/quote', {
    body: {
      fulfillment: 'PICKUP',
      table_token: token,
      items: [
        {
          variant_id: variantA,
          quantity: '1.000',
          choices: [{ group_id: sizeGroup, option_ids: [large] }],
        },
      ],
    },
  });
});
