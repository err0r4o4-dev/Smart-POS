import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render as renderRaw,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderInEnglish } from './test/render';
import { AuthProvider, useAuth } from './app/AuthProvider';
import { OrganizationProvider } from './app/OrganizationProvider';
import { RequireSession } from './app/ProtectedRoute';
import { LanguageProvider } from './app/language';
import { OrganizationGate } from './features/organization/OrganizationGate';
import { LandingPage } from './features/landing/LandingPage';
import { MerchantPricingPage } from './features/landing/MerchantPricingPage';
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
} from './features/auth/AuthPages';
import { StorefrontPage } from './features/storefront/StorefrontPage';
import { ShopCatalog } from './features/storefront/ShopCatalog';
import { ShopCartPage } from './features/storefront/ShopCartPage';
import { ShopTrackingPage } from './features/storefront/ShopTrackingPage';
import { TableQRPage } from './features/restaurant/TableQRPage';
import { FaqPage } from './features/help/FaqPage';
import { SystemPage } from './features/system/SystemPage';
import type { AuthSession } from './lib/api';
import type { ShopProduct, ShopSettings } from './lib/storefront-api';

/**
 * Environment fallback: real React pages/providers/guards in JSDOM, with only
 * the network boundary stubbed. This is NOT browser E2E or live API coverage.
 * No application component, router guard, payment helper or API client is mocked.
 */
const slug = 'qa-agentic-kitchen';
const restaurantID = '00112233-4455-6677-8899-aabbccddeeff';
const tableToken = 'a'.repeat(64); // Synthetic, never a real credential.
const product: ShopProduct = {
  variant_id: '11223344-5566-7788-99aa-bbccddeeff00',
  product_name: 'QA Rice Bowl',
  variant_name: '',
  sku: 'QA-RICE',
  unit: 'bowl',
  unit_type: 'COUNT',
  unit_price: '12.50',
  available: '9.000',
  stock_policy: 'TRACKED',
  saleable: true,
  published: true,
};
const cartItem = { ...product, quantity: '1.000' };
const stores = [
  { slug, name: 'QA Agentic Kitchen', accepting_orders: true, category_codes: ['made-to-order'], delivery_enabled: true },
  { slug: 'qa-agentic-tea', name: 'QA Agentic Tea', accepting_orders: false, category_codes: ['drinks'], delivery_enabled: false },
];
const baseShop: ShopSettings = {
  ...stores[0],
  description: 'Synthetic QA storefront',
  contact_phone: '',
  pickup_instructions: 'Synthetic pickup point',
  delivery_enabled: false,
  shipping_fee: '0.00',
  published: true,
  revision: 1,
  payment_mode: 'off',
  cash_available: true,
};
const organization = {
  id: restaurantID,
  code: 'QA',
  name: 'QA Organization',
  business_type: 'RESTAURANT',
  contact_email: 'qa.synthetic@example.test',
  contact_phone: '',
  address: '',
  currency: 'THB',
  status: 'ACTIVE',
};
const branch = {
  id: '22334455-6677-8899-aabb-ccddeeff0011',
  organization_id: restaurantID,
  name: 'QA Branch',
  code: 'MAIN',
  address: '',
  phone: '',
  email: '',
  status: 'ACTIVE',
  is_main: true,
};
const ownerSession: AuthSession = {
  user: {
    id: '33445566-7788-99aa-bbcc-ddeeff001122',
    email: 'qa.synthetic@example.test',
    display_name: 'QA Synthetic Owner',
    status: 'ACTIVE',
    onboarding: 'PENDING_ORGANIZATION',
    email_verified: true,
  },
  csrf_token: 'synthetic-csrf-only',
};

type Call = { path: string; method: string; body: unknown };
type Handler = (call: Call) => Response | Promise<Response>;
const handlers = new Map<string, Handler>();
const clients: QueryClient[] = [];
let calls: Call[] = [];
let unexpected: string[] = [];
let session: AuthSession | null = null;
let membershipRole = 'OWNER';
let permissions = ['online_orders.read', 'catalog.read', 'pos.access'];
let currentShop = { ...baseShop };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function failure(status: number, code: string, message = 'Synthetic service failure') {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function on(method: string, path: string, handler: Handler) {
  handlers.set(`${method} ${path}`, handler);
}
function requests(path: string, method?: string) {
  return calls.filter((call) => call.path.split('?')[0] === path && (!method || call.method === method));
}
const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), 'http://localhost');
  const path = url.pathname + url.search;
  const method = init?.method ?? 'GET';
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const call: Call = { path, method, body };
  calls.push(call);
  const handler = handlers.get(`${method} ${path}`) ?? handlers.get(`${method} ${url.pathname}`);
  if (handler) return handler(call);
  if (method === 'GET' && url.pathname === '/api/v1/auth/me')
    return session ? json(session) : failure(401, 'UNAUTHORIZED');
  if (method === 'GET' && url.pathname === '/api/v1/auth/google/config')
    return json({ enabled: false });
  if (method === 'GET' && url.pathname === '/api/v1/storefronts')
    return json(stores);
  if (method === 'GET' && url.pathname === `/api/v1/storefronts/${slug}`)
    return json(currentShop);
  if (method === 'GET' && url.pathname === `/api/v1/storefronts/${slug}/products`)
    return json({ items: [product], total: 1, page: 1, page_size: 24, categories: [] });
  if (method === 'GET' && url.pathname === '/api/v1/organizations/store-status')
    return json({ has_store: true, can_create_store: false });
  if (method === 'GET' && url.pathname === '/api/v1/organizations')
    return json([organization]);
  if (method === 'GET' && url.pathname === `/api/v1/organizations/${restaurantID}/context`)
    return json({
      organization,
      membership: { id: 'qa-membership', user_id: ownerSession.user.id, role: membershipRole, status: 'ACTIVE', permissions, branch_ids: [branch.id] },
      branches: [branch],
      permissions,
    });
  unexpected.push(`${method} ${path}`);
  return failure(501, 'QA_UNEXPECTED', 'Unexpected fixture request');
});

function Probes() {
  const location = useLocation();
  const { state } = useAuth();
  return <>
    <span aria-label="QA route">{location.pathname + location.search + location.hash}</span>
    <span aria-label="QA session">{state.status}</span>
  </>;
}
function mount(ui: ReactElement, options: { entry?: string; organizations?: boolean; storedLanguage?: boolean; browserRouter?: boolean } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  clients.push(client);
  const content = <><Probes />{ui}</>;
  const scoped = options.organizations ? <OrganizationProvider>{content}</OrganizationProvider> : content;
  const routed = options.browserRouter
    ? <BrowserRouter>{scoped}</BrowserRouter>
    : <MemoryRouter initialEntries={[options.entry ?? '/']}>{scoped}</MemoryRouter>;
  const tree = <QueryClientProvider client={client}><AuthProvider>{routed}</AuthProvider></QueryClientProvider>;
  return options.storedLanguage
    ? renderRaw(<LanguageProvider>{tree}</LanguageProvider>)
    : renderInEnglish(tree);
}
function route(ui: ReactElement, path: string, entry = path) {
  return mount(<Routes><Route path={path} element={ui} /></Routes>, { entry });
}
async function authReady() {
  await waitFor(() => expect(screen.getByLabelText('QA session')).not.toHaveTextContent('loading'));
}
function seedCart() {
  localStorage.setItem(`shop-cart:${slug}`, JSON.stringify([cartItem]));
}
function cartPage(path = `/shop/${slug}/cart`) {
  return mount(<Routes>
    <Route path="/shop/:slug/cart" element={<ShopCartPage />} />
    <Route path="/shop/:slug/checkout" element={<ShopCartPage />} />
  </Routes>, { entry: path });
}
function guarded(path = '/orders', organizationGate = false) {
  return mount(<Routes>
    <Route element={<RequireSession />}>
      {organizationGate
        ? <Route element={<OrganizationGate permission="online_orders.read" />}><Route path={path} element={<h1>QA protected content</h1>} /></Route>
        : <Route path={path} element={<h1>QA protected content</h1>} />}
    </Route>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/verify-email" element={<h1>QA verify destination</h1>} />
    <Route path="/security" element={<h1>QA MFA destination</h1>} />
    <Route path="/403" element={<SystemPage forbidden />} />
  </Routes>, { entry: path, organizations: organizationGate });
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  handlers.clear();
  calls = [];
  unexpected = [];
  session = null;
  membershipRole = 'OWNER';
  permissions = ['online_orders.read', 'catalog.read', 'pos.access'];
  currentShop = { ...baseShop };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.unstubAllGlobals();
  expect(unexpected).toEqual([]);
});

describe('WEB-01/02/03 storefront discovery — real page interactions', () => {
  it.each([
    ['trimmed text', '  QA Agentic  ', 'QA Agentic'],
    ['Thai text', '  ข้าว  ', 'ข้าว'],
    ['whitespace only', '   ', null],
  ])('WEB-01 %s search navigates with the expected query', async (_case, input, expected) => {
    mount(<Routes><Route path="/" element={<LandingPage />} /><Route path="/shop" element={<StorefrontPage />} /></Routes>);
    await authReady();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search restaurants' }), { target: { value: input } });
    fireEvent.submit(screen.getByRole('search'));
    await screen.findByRole('searchbox', { name: 'Search stores' });
    const location = new URL(screen.getByLabelText('QA route').textContent!, 'http://localhost');
    expect(location.pathname).toBe('/shop');
    expect(location.searchParams.get('q')).toBe(expected);
    expect(screen.getByRole('searchbox', { name: 'Search stores' })).toHaveValue(expected ?? '');
  });

  it('WEB-02 open filter changes pressed state, URL and visible stores', async () => {
    route(<StorefrontPage />, '/shop');
    await screen.findByRole('link', { name: stores[1].name });
    const open = screen.getByRole('button', { name: 'Accepting orders', exact: true });
    fireEvent.click(open);
    expect(open).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('QA route')).toHaveTextContent('filter=open');
    expect(screen.getByRole('link', { name: stores[0].name })).toBeVisible();
    expect(screen.queryByRole('link', { name: stores[1].name })).not.toBeInTheDocument();
    fireEvent.click(open);
    expect(screen.getByRole('link', { name: stores[1].name })).toBeVisible();
  });

  it('WEB-02 search and sort update URL, and clear filters preserves the search query', async () => {
    route(<StorefrontPage />, '/shop');
    await screen.findByRole('link', { name: stores[0].name });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search stores' }), { target: { value: 'unmatched synthetic item' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort by' }), { target: { value: 'name' } });
    expect(screen.getByLabelText('QA route')).toHaveTextContent('sort=name');
    fireEvent.click(screen.getByRole('button', { name: 'Accepting orders', exact: true }));
    expect(screen.getByRole('status')).toHaveTextContent('No stores match your search');
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters', exact: true }));
    expect(screen.getByRole('searchbox', { name: 'Search stores' })).toHaveValue('unmatched synthetic item');
    expect(screen.getByLabelText('QA route').textContent).not.toContain('filter=');
    expect(screen.getByLabelText('QA route').textContent).not.toContain('sort=');
  });

  it('WEB-03 favourite persists through component remount and filters results', async () => {
    const first = route(<StorefrontPage />, '/shop');
    const favorite = await screen.findByRole('button', { name: `Save ${stores[0].name} as a favourite` });
    fireEvent.click(favorite);
    expect(favorite).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem('shop-favorites::directory')!)).toEqual([slug]);
    first.unmount();
    route(<StorefrontPage />, '/shop');
    expect(await screen.findByRole('button', { name: `Save ${stores[0].name} as a favourite` })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Favorites', exact: true }));
    expect(screen.getByRole('link', { name: stores[0].name })).toBeVisible();
    expect(screen.queryByRole('link', { name: stores[1].name })).not.toBeInTheDocument();
  });

  it('WEB-05 directory service failure shows retry and recovers to store results', async () => {
    let attempt = 0;
    on('GET', '/api/v1/storefronts', () => ++attempt === 1 ? failure(503, 'UNAVAILABLE') : json(stores));
    route(<StorefrontPage />, '/shop');
    const alert = await screen.findByRole('alert');
    fireEvent.click(within(alert).getByRole('button'));
    expect(await screen.findByRole('link', { name: stores[0].name })).toBeVisible();
    expect(attempt).toBe(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('WEB-04/05/06/07/08/09 menu, cart and tracking', () => {
  it('WEB-04 catalog quantity adds the requested item to the actual cart store', async () => {
    route(<ShopCatalog slug={slug} />, '/shop/:slug', `/shop/${slug}`);
    const card = await screen.findByRole('article', { name: product.product_name });
    fireEvent.change(within(card).getByRole('spinbutton'), { target: { value: '2' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Add to cart', exact: true }));
    expect(JSON.parse(localStorage.getItem(`shop-cart:${slug}`)!)).toEqual([
      expect.objectContaining({ variant_id: product.variant_id, quantity: '2.000', unit_price: '12.50' }),
    ]);
    expect(screen.getByRole('status', { name: 'Add product result' })).toHaveTextContent(product.product_name);
  });

  it('WEB-05 a store not accepting orders disables catalog add controls', async () => {
    currentShop.accepting_orders = false;
    route(<ShopCatalog slug={slug} />, '/shop/:slug', `/shop/${slug}`);
    const card = await screen.findByRole('article', { name: product.product_name });
    expect(within(card).getByRole('button', { name: 'Add to cart', exact: true })).toBeDisabled();
    expect(within(card).getByRole('spinbutton')).toBeDisabled();
    expect(localStorage.getItem(`shop-cart:${slug}`)).toBeNull();
  });

  it('WEB-06a empty cart shows its recovery link and cannot submit', async () => {
    cartPage();
    await authReady();
    expect(screen.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to products' })).toHaveAttribute('href', `/shop/${slug}`);
    expect(screen.queryByRole('button', { name: 'Confirm and submit order' })).not.toBeInTheDocument();
  });

  it('WEB-06b cart increase/decrease persist through remount and removal gives empty state', async () => {
    seedCart();
    const first = cartPage();
    await authReady();
    const quantity = screen.getByRole('textbox', { name: `Quantity ${product.product_name}` });
    fireEvent.click(screen.getByRole('button', { name: `Increase quantity: ${product.product_name}` }));
    expect(quantity).toHaveValue('2');
    expect(JSON.parse(localStorage.getItem(`shop-cart:${slug}`)!)[0].quantity).toBe('2.000');
    first.unmount();
    cartPage();
    await authReady();
    expect(screen.getByRole('textbox', { name: `Quantity ${product.product_name}` })).toHaveValue('2');
    fireEvent.click(screen.getByRole('button', { name: `Decrease quantity: ${product.product_name}` }));
    expect(screen.getByRole('textbox', { name: `Quantity ${product.product_name}` })).toHaveValue('1');
    fireEvent.click(screen.getByRole('button', { name: `Remove item ${product.product_name}` }));
    expect(screen.getByRole('heading', { name: 'Your cart is empty' })).toBeVisible();
    expect(JSON.parse(localStorage.getItem(`shop-cart:${slug}`)!)).toEqual([]);
  });

  it('WEB-07 quote review uses the server total, requires contact and starts with no payment selected', async () => {
    seedCart();
    on('POST', `/api/v1/storefronts/${slug}/quote`, (call) => {
      expect(call.body).toEqual({ items: [{ variant_id: product.variant_id, quantity: '1.000' }] });
      return json({ quote_id: 'synthetic-quote', items: [{ ...cartItem, line_total: '13.00' }], estimated_total: '13.00', currency: 'THB' });
    });
    cartPage();
    const review = await screen.findByRole('button', { name: 'Review items and latest total' });
    await waitFor(() => expect(review).toBeEnabled());
    fireEvent.click(review);
    expect(await screen.findByRole('heading', { name: 'Verified items' })).toBeVisible();
    expect(screen.getByLabelText('QA route')).toHaveTextContent(`/shop/${slug}/checkout`);
    expect(screen.getByRole('heading', { name: '฿13.00', exact: true })).toBeVisible();
    expect(screen.getByLabelText('Contact phone', { exact: true })).toBeRequired();
    expect(screen.getByRole('button', { name: 'Confirm and submit order' })).toBeDisabled();
    expect(requests(`/api/v1/storefronts/${slug}/quote`, 'POST').length).toBeGreaterThanOrEqual(1);
    expect(requests(`/api/v1/storefronts/${slug}/orders`, 'POST')).toHaveLength(0);
  });

  it('WEB-08 delivery is disabled with a reason when not offered by the store', async () => {
    seedCart();
    cartPage();
    const delivery = await screen.findByRole('button', { name: 'Delivery', exact: true });
    await waitFor(() => expect(requests(`/api/v1/storefronts/${slug}`)).toHaveLength(1));
    expect(delivery).toBeDisabled();
    expect(delivery).toHaveAccessibleDescription(/does not offer delivery/i);
  });

  it('WEB-05b closed store prevents quote review and makes no quote/order request', async () => {
    currentShop.accepting_orders = false;
    seedCart();
    cartPage();
    await screen.findByText(/temporarily paused orders/i);
    expect(screen.getByRole('button', { name: 'Review items and latest total' })).toBeDisabled();
    expect(requests(`/api/v1/storefronts/${slug}/quote`, 'POST')).toHaveLength(0);
    expect(requests(`/api/v1/storefronts/${slug}/orders`, 'POST')).toHaveLength(0);
  });

  it.each(['', '#access=invalid-synthetic'])('WEB-09 malformed or missing tracking token %s never fetches an order', async (hash) => {
    route(<ShopTrackingPage />, '/shop/:slug/orders/:orderId', `/shop/${slug}/orders/qa-order${hash}`);
    await authReady();
    expect(screen.getByRole('alert')).toHaveTextContent('Incomplete tracking link');
    expect(requests(`/api/v1/storefronts/${slug}/track`, 'POST')).toHaveLength(0);
    expect(screen.queryByText('QA private customer')).not.toBeInTheDocument();
  });
});

describe('WEB-11/12/13 account forms — no real accounts or emails', () => {
  it('WEB-11a login fields are required, password toggles preserve the value and links are correct', async () => {
    route(<LoginPage />, '/login');
    await authReady();
    const email = screen.getByLabelText('Email address');
    const password = screen.getByLabelText('Password', { exact: true });
    expect(email).toBeRequired();
    expect(email).toHaveAttribute('type', 'email');
    expect(password).toBeRequired();
    fireEvent.change(password, { target: { value: 'QA-only-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show password', exact: true }));
    expect(password).toHaveAttribute('type', 'text');
    expect(password).toHaveValue('QA-only-password-123');
    fireEvent.click(screen.getByRole('button', { name: 'Hide password', exact: true }));
    expect(password).toHaveAttribute('type', 'password');
    expect(screen.getByRole('link', { name: 'Forgot password?', exact: true })).toHaveAttribute('href', '/forgot-password');
    expect(screen.getByRole('link', { name: 'Create account', exact: true })).toHaveAttribute('href', '/register');
    expect(requests('/api/v1/auth/login', 'POST')).toHaveLength(0);
  });

  it('WEB-11b invalid email fails constraint validation and cannot trigger login from button click', async () => {
    route(<LoginPage />, '/login');
    await authReady();
    const email = screen.getByLabelText('Email address') as HTMLInputElement;
    fireEvent.change(email, { target: { value: 'not-an-email' } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'QA-only-password-123' } });
    expect(email.validity.typeMismatch).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in', exact: true }));
    expect(requests('/api/v1/auth/login', 'POST')).toHaveLength(0);
  });

  it('WEB-11c pending login locks fields, rejects duplicate submit and recovers from a 401', async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    on('POST', '/api/v1/auth/login', () => pending);
    route(<LoginPage />, '/login');
    await authReady();
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'qa.synthetic@example.test' } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'QA-only-password-123' } });
    const submit = screen.getByRole('button', { name: 'Sign in', exact: true });
    const form = submit.closest('form')!;
    fireEvent.click(submit);
    expect(screen.getByLabelText('Email address')).toBeDisabled();
    expect(screen.getByLabelText('Password', { exact: true })).toBeDisabled();
    fireEvent.submit(form);
    expect(requests('/api/v1/auth/login', 'POST')).toHaveLength(1);
    await act(async () => { finish(failure(401, 'UNAUTHORIZED')); await pending; });
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your email and password');
    expect(screen.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
    expect(screen.getByLabelText('Email address')).toHaveValue('qa.synthetic@example.test');
  });

  it('WEB-12a registration mismatch displays an error without POST registration', async () => {
    route(<RegisterPage />, '/register');
    await authReady();
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'QA Synthetic User' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'qa.synthetic@example.test' } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'QA-only-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'QA-other-password-456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Passwords do not match');
    expect(requests('/api/v1/auth/register', 'POST')).toHaveLength(0);
  });

  it('WEB-12b registration renders required fields and 12/128 password length limits', async () => {
    route(<RegisterPage />, '/register');
    await authReady();
    expect(screen.getByLabelText('Display name')).toBeRequired();
    expect(screen.getByLabelText('Email address')).toBeRequired();
    expect(screen.getByLabelText('Confirm password')).toBeRequired();
    const password = screen.getByLabelText('Password', { exact: true });
    expect(password).toHaveAttribute('minlength', '12');
    expect(password).toHaveAttribute('maxlength', '128');
    expect(password).toHaveAttribute('autocomplete', 'new-password');
    expect(requests('/api/v1/auth/register', 'POST')).toHaveLength(0);
  });

  it('WEB-13a missing reset token shows an alert and disables every reset control', async () => {
    route(<ResetPasswordPage />, '/reset-password');
    await authReady();
    expect(screen.getByRole('alert')).toHaveTextContent('This link cannot be used. Request a new reset link.');
    expect(screen.getByLabelText('Password', { exact: true })).toBeDisabled();
    expect(screen.getByLabelText('Confirm password')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save new password' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Request a new reset link' })).toHaveAttribute('href', '/forgot-password');
    expect(requests('/api/v1/auth/reset-password', 'POST')).toHaveLength(0);
  });

  it('WEB-13b reset scrubs the synthetic token from browser history but retains it for the request', async () => {
    window.history.replaceState(null, '', '/reset-password?token=qa-synthetic-only');
    on('POST', '/api/v1/auth/reset-password', () => json({ reset: true }));
    mount(<ResetPasswordPage />, { browserRouter: true });
    await authReady();
    expect(window.location.search).toBe('');
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'QA-only-password-123' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'QA-only-password-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByRole('link', { name: 'Sign in again' })).toHaveAttribute('href', '/login');
    expect(requests('/api/v1/auth/reset-password', 'POST')).toEqual([
      expect.objectContaining({ body: { token: 'qa-synthetic-only', password: 'QA-only-password-123' } }),
    ]);
    expect(window.location.href).not.toContain('qa-synthetic-only');
  });

  it('WEB-13c recovery sends one synthetic request and shows an account-neutral response', async () => {
    on('POST', '/api/v1/auth/forgot-password', () => json({ message: 'Request accepted' }));
    route(<ForgotPasswordPage />, '/forgot-password');
    await authReady();
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'qa.synthetic@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request reset link', exact: true }));
    await waitFor(() => expect(screen.getByRole('main')).toHaveTextContent('If an eligible account exists, check your email for reset instructions.'));
    expect(requests('/api/v1/auth/forgot-password', 'POST')).toEqual([
      expect.objectContaining({ body: { email: 'qa.synthetic@example.test' } }),
    ]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('WEB-14/15 real session and organization guards', () => {
  it.each(['/workspace', '/account', '/pos/recovery'])('WEB-14 anonymous %s redirects to sign in without protected content', async (path) => {
    guarded(path);
    expect(await screen.findByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    expect(screen.getByLabelText('QA route').textContent).toMatch(/^\/login(?:\?|$)/);
    expect(screen.queryByRole('heading', { name: 'QA protected content' })).not.toBeInTheDocument();
    expect(requests('/api/v1/organizations')).toHaveLength(0);
  });

  it('WEB-15a unverified session is redirected to email verification', async () => {
    session = { ...ownerSession, user: { ...ownerSession.user, email_verified: false } };
    guarded('/account');
    expect(await screen.findByRole('heading', { name: 'QA verify destination' })).toBeVisible();
    expect(screen.getByLabelText('QA route')).toHaveTextContent('/verify-email?returnTo=%2Faccount');
    expect(screen.queryByRole('heading', { name: 'QA protected content' })).not.toBeInTheDocument();
  });

  it('WEB-15b non-OWNER membership is forbidden even with the requested permission', async () => {
    session = ownerSession;
    membershipRole = 'MANAGER';
    guarded('/orders', true);
    expect(await screen.findByRole('heading', { name: 'This space is restricted.' })).toBeVisible();
    expect(screen.getByLabelText('QA route')).toHaveTextContent('/403');
    expect(screen.queryByRole('heading', { name: 'QA protected content' })).not.toBeInTheDocument();
  });

  it('WEB-15c OWNER without required permission is forbidden', async () => {
    session = ownerSession;
    permissions = ['catalog.read'];
    guarded('/orders', true);
    expect(await screen.findByRole('heading', { name: 'This space is restricted.' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'QA protected content' })).not.toBeInTheDocument();
  });

  it('WEB-15d verified OWNER with permission reaches the guarded outlet', async () => {
    session = ownerSession;
    guarded('/orders', true);
    expect(await screen.findByRole('heading', { name: 'QA protected content' })).toBeVisible();
    expect(screen.getByLabelText('QA route')).toHaveTextContent('/orders');
    expect(requests(`/api/v1/organizations/${restaurantID}/context`)).toHaveLength(1);
  });

  it('WEB-15e MFA_REQUIRED from organization API redirects to the security destination', async () => {
    session = ownerSession;
    on('GET', '/api/v1/organizations', () => failure(403, 'MFA_REQUIRED'));
    guarded('/orders', true);
    expect(await screen.findByRole('heading', { name: 'QA MFA destination' })).toBeVisible();
    expect(screen.getByLabelText('QA route')).toHaveTextContent('/security');
    expect(screen.queryByRole('heading', { name: 'QA protected content' })).not.toBeInTheDocument();
  });
});

describe('WEB-21/22/23/24 QR, help, system, pricing and language', () => {
  it.each([
    ['/table/not-a-uuid#invalid', 'invalid restaurant and token'],
    [`/table/${restaurantID}#invalid`, 'valid restaurant, invalid token'],
  ])('WEB-21 invalid scan %s never calls resolve (%s)', async (entry) => {
    route(<TableQRPage />, '/table/:restaurantId', entry);
    await authReady();
    expect(screen.getByRole('status')).toHaveTextContent('This QR code is unavailable.');
    expect(requests('/api/v1/storefronts/table-qr/resolve', 'POST')).toHaveLength(0);
  });

  it('WEB-21b a well-formed but unknown table QR is shown as invalid on 404', async () => {
    on('POST', '/api/v1/storefronts/table-qr/resolve', () => failure(404, 'NOT_FOUND'));
    route(<TableQRPage />, '/table/:restaurantId', `/table/${restaurantID}#${tableToken}`);
    expect(await screen.findByText('This QR code is unavailable. Scan the latest code at your table or ask a staff member.')).toHaveAttribute('role', 'status');
    expect(requests('/api/v1/storefronts/table-qr/resolve', 'POST')).toHaveLength(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('WEB-21c server failure offers retry and a second resolve displays the real table', async () => {
    let attempt = 0;
    on('POST', '/api/v1/storefronts/table-qr/resolve', (call) => {
      expect(call.body).toEqual({ organization_id: restaurantID, table_token: tableToken });
      return ++attempt === 1 ? failure(503, 'UNAVAILABLE') : json({ code: 'QA01', name: 'QA synthetic table' });
    });
    route(<TableQRPage />, '/table/:restaurantId', `/table/${restaurantID}#${tableToken}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not check your table');
    fireEvent.click(screen.getByRole('button', { name: 'Try loading again', exact: true }));
    expect(await screen.findByRole('heading', { name: 'QA synthetic table' })).toBeVisible();
    expect(attempt).toBe(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('WEB-22a FAQ toggles answer visibility and aria-expanded in the actual page', async () => {
    route(<FaqPage />, '/faq');
    await authReady();
    const trigger = screen.getByRole('button', { name: 'Why does a new order not appear in the kitchen queue?', exact: true });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById('faq-kitchen-answer')).toHaveTextContent('confirmed paid orders');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById('faq-kitchen-answer')).toBeNull();
  });

  it.each([
    [false, 'Nothing on this shelf.', '404 · NOT FOUND'],
    [true, 'This space is restricted.', '403 · ACCESS DENIED'],
  ])('WEB-22b system forbidden=%s displays expected content and workspace link', async (forbidden, heading, label) => {
    route(<SystemPage forbidden={forbidden} />, '/qa-system');
    await authReady();
    expect(screen.getByRole('heading', { name: heading })).toBeVisible();
    expect(screen.getByText(label, { exact: true })).toBeVisible();
    expect(within(screen.getByRole('main')).getByRole('link')).toHaveAttribute('href', '/workspace');
  });

  it('WEB-23 pricing monthly/yearly switch updates displayed prices and plan CTA', async () => {
    route(<MerchantPricingPage />, '/merchants/pricing');
    await authReady();
    expect(screen.getByText('฿490')).toBeVisible();
    const yearly = screen.getByRole('button', { name: /yearly/i });
    expect(yearly).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(yearly);
    expect(yearly).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('฿390')).toBeVisible();
    const pro = screen.getByRole('heading', { name: 'Pro', exact: true }).closest('article')!;
    expect(within(pro).getByRole('link')).toHaveAttribute('href', '/merchants?plan=pro&billing=yearly');
    fireEvent.click(screen.getByRole('button', { name: 'Monthly', exact: true }));
    expect(screen.getByText('฿490')).toBeVisible();
    expect(within(pro).getByRole('link')).toHaveAttribute('href', '/merchants?plan=pro&billing=monthly');
    expect(calls.filter((call) => call.method !== 'GET')).toHaveLength(0);
  });

  it('WEB-24 language selection updates html, labels and storage and survives provider remount', async () => {
    const first = route(<LoginPage />, '/login');
    await authReady();
    fireEvent.click(screen.getByRole('button', { name: 'ไทย', exact: true }));
    expect(document.documentElement).toHaveAttribute('lang', 'th');
    expect(screen.getByRole('heading', { name: 'เข้าสู่ระบบ', exact: true })).toBeVisible();
    expect(localStorage.getItem('smartpos.language')).toBe('th');
    first.unmount();
    mount(<LoginPage />, { entry: '/login', storedLanguage: true });
    await authReady();
    expect(document.documentElement).toHaveAttribute('lang', 'th');
    expect(screen.getByRole('heading', { name: 'เข้าสู่ระบบ', exact: true })).toBeVisible();
  });
});
