import { expect, test, type Page } from '@playwright/test';

/**
 * Real application pages + synthetic API fixtures, not live backend/payment E2E.
 * Intentionally kept at the user-requested path. The current Playwright testDir
 * is tests/e2e, so the requested runner may report a discovery blocker.
 * No web-server/config/dependency changes are made by this suite.
 */
const slug = 'qa-agentic-kitchen';
const restaurantID = '00112233-4455-6677-8899-aabbccddeeff';
const tableToken = 'a'.repeat(64); // Synthetic fixture, never a real table token.
const stores = [
  {
    slug,
    name: 'QA Agentic Kitchen',
    accepting_orders: true,
    category_codes: ['made-to-order'],
    delivery_enabled: true,
  },
  {
    slug: 'qa-agentic-tea',
    name: 'QA Agentic Tea',
    accepting_orders: false,
    category_codes: ['drinks'],
    delivery_enabled: false,
  },
];
const shop = {
  ...stores[0],
  published: true,
  revision: 1,
  payment_mode: 'off',
  cash_available: true,
  description: 'Synthetic QA storefront',
  contact_phone: '',
  shipping_fee: '0.00',
  pickup_instructions: 'Synthetic test store only',
};
const cartItem = {
  variant_id: '11223344-5566-7788-99aa-bbccddeeff00',
  product_name: 'QA Rice Bowl',
  variant_name: '',
  sku: 'QA-RICE',
  unit: 'bowl',
  unit_type: 'COUNT',
  unit_price: '12.50',
  quantity: '1.000',
};

type FixtureLog = { calls: string[]; unexpected: string[] };
const logs = new WeakMap<Page, FixtureLog>();

async function seedCart(page: Page) {
  await page.addInitScript(
    ({ storeSlug, item }) => {
      const key = `shop-cart:${storeSlug}`;
      if (localStorage.getItem(key) === null)
        localStorage.setItem(key, JSON.stringify([item]));
    },
    { storeSlug: slug, item: cartItem },
  );
}

test.beforeEach(async ({ page, baseURL }) => {
  const log: FixtureLog = { calls: [], unexpected: [] };
  logs.set(page, log);
  const origin = new URL(baseURL ?? 'http://127.0.0.1:8088').origin;
  await page.addInitScript(() => {
    if (!localStorage.getItem('smartpos.language'))
      localStorage.setItem('smartpos.language', 'en');
  });
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    // Fail closed for external services; app documents/assets remain real.
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const call = `${request.method()} ${url.pathname}`;
    log.calls.push(call);
    if (call === 'GET /api/v1/auth/me')
      return route.fulfill({
        status: 401,
        json: { error: { code: 'UNAUTHORIZED' } },
      });
    if (call === 'GET /api/v1/auth/google/config')
      return route.fulfill({ json: { data: { enabled: false } } });
    if (call === 'GET /api/v1/storefronts')
      return route.fulfill({ json: { data: stores } });
    if (call === `GET /api/v1/storefronts/${slug}`)
      return route.fulfill({ json: { data: shop } });
    if (call === `POST /api/v1/storefronts/${slug}/quote`) {
      const body = request.postDataJSON() as {
        items: { variant_id: string; quantity: string }[];
      };
      expect(body.items).toEqual([
        { variant_id: cartItem.variant_id, quantity: '1.000' },
      ]);
      return route.fulfill({
        json: {
          data: {
            quote_id: 'f'.repeat(64),
            items: [{ ...cartItem, unit_price: '13.00', line_total: '13.00' }],
            estimated_total: '13.00',
            currency: 'THB',
          },
        },
      });
    }
    log.unexpected.push(call);
    return route.fulfill({
      status: 501,
      json: { error: { code: 'QA_UNEXPECTED', message: 'Unexpected fixture request' } },
    });
  });
});

test.afterEach(async ({ page }) => {
  expect(logs.get(page)?.unexpected ?? []).toEqual([]);
});

test('WEB-01a home search trims and encodes a Thai query', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Find restaurants in your community',
  );
  await page.getByRole('searchbox', { name: 'Search restaurants' }).fill('  ข้าว  ');
  await page.getByRole('search', { includeHidden: false })
    .getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/shop' && url.searchParams.get('q') === 'ข้าว');
  await expect(page.getByRole('searchbox', { name: 'Search stores' })).toHaveValue('ข้าว');
});

test('WEB-01b whitespace search opens the directory without q', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'Search restaurants' }).fill('   ');
  await page.getByRole('search').getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/shop' && !url.search);
  await expect(page.getByRole('link', { name: stores[0].name, exact: true })).toBeVisible();
});

test('WEB-02 directory filters open stores and updates its URL', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/shop');
  await expect(page.getByRole('link', { name: stores[1].name, exact: true })).toBeVisible();
  const open = page.getByRole('button', { name: 'Accepting orders', exact: true });
  await open.click();
  await expect(open).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL((url) => url.searchParams.getAll('filter').includes('open'));
  await expect(page.getByRole('link', { name: stores[1].name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: stores[0].name, exact: true })).toBeVisible();
  await open.click();
  await expect(page.getByRole('link', { name: stores[1].name, exact: true })).toBeVisible();
});

test('WEB-03 directory favourites survive reload and filter results', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/shop');
  const favorite = page.getByRole('button', { name: `Save ${stores[0].name} as a favourite`, exact: true });
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Favorites', exact: true }).click();
  await expect(page.getByRole('link', { name: stores[0].name, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: stores[1].name, exact: true })).toHaveCount(0);
});

test('WEB-06a empty cart cannot submit an order', async ({ page }) => {
  await page.goto(`/shop/${slug}/cart`);
  await expect(page.getByRole('heading', { name: 'Your cart is empty', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to products' })).toHaveAttribute('href', `/shop/${slug}`);
  await expect(page.getByRole('button', { name: 'Confirm and submit order' })).toHaveCount(0);
});

test('WEB-06b cart quantity persists and removing the item empties the cart', async ({ page }) => {
  await seedCart(page);
  await page.goto(`/shop/${slug}/cart`);
  await expect(page.getByRole('heading', { name: cartItem.product_name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Increase quantity: ${cartItem.product_name}` }).click();
  await expect.poll(() => page.evaluate((storeSlug) => JSON.parse(localStorage.getItem(`shop-cart:${storeSlug}`) ?? '[]')[0]?.quantity, slug)).toBe('2.000');
  await page.reload();
  await expect(page.getByRole('heading', { name: cartItem.product_name, exact: true })).toBeVisible();
  expect(await page.evaluate((storeSlug) => JSON.parse(localStorage.getItem(`shop-cart:${storeSlug}`) ?? '[]')[0].quantity, slug)).toBe('2.000');
  await page.getByRole('button', { name: `Remove item ${cartItem.product_name}` }).click();
  await expect(page.getByRole('heading', { name: 'Your cart is empty', exact: true })).toBeVisible();
});

test('WEB-07 quote review uses the server total and requires customer details', async ({ page }) => {
  await seedCart(page);
  await page.goto(`/shop/${slug}/cart`);
  await page.getByRole('button', { name: 'Review items and latest total' }).click();
  await expect(page).toHaveURL(new RegExp(`/shop/${slug}/checkout$`));
  await expect(page.getByRole('heading', { name: 'Review and confirm order', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '฿13.00', exact: true })).toBeVisible();
  await expect(page.getByLabel('Contact phone', { exact: true })).toHaveAttribute('required', '');
  await expect(page.getByRole('button', { name: 'Confirm and submit order' })).toBeDisabled();
  // Checkout mounts afresh after navigation and may revalidate the quote.
  expect(logs.get(page)?.calls.filter((call) => call.endsWith(`/${slug}/quote`)).length).toBeGreaterThanOrEqual(1);
  expect(logs.get(page)?.calls).not.toContain(`POST /api/v1/storefronts/${slug}/orders`);
});

test('WEB-09 missing private tracking token never requests order data', async ({ page }) => {
  await page.goto(`/shop/${slug}/orders/qa-order`);
  await expect(page.getByRole('alert')).toContainText('Incomplete tracking link');
  expect(logs.get(page)?.calls.some((call) => call.includes('/track'))).toBe(false);
});

test('WEB-09b legacy tracking bookmark preserves query and fragment', async ({ page }) => {
  await page.goto(`/shop/${slug}/track/qa-order?origin=bookmark#access=invalid-synthetic`);
  await expect(page).toHaveURL((url) => url.pathname === `/shop/${slug}/orders/qa-order` && url.search === '?origin=bookmark' && url.hash === '#access=invalid-synthetic');
  await expect(page.getByRole('alert')).toContainText('Incomplete tracking link');
});

test('WEB-11a login visibility toggle does not submit and recovery link navigates', async ({ page }) => {
  await page.goto('/login');
  const password = page.getByLabel('Password', { exact: true });
  await password.fill('QA-only-password-123');
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show password', exact: true }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await expect(password).toHaveAttribute('type', 'password');
  expect(logs.get(page)?.calls).not.toContain('POST /api/v1/auth/login');
  await page.getByRole('link', { name: 'Forgot password?', exact: true }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole('heading', { name: 'Forgot password', exact: true })).toBeVisible();
});

test('WEB-11b browser required validation stops empty login submission', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  expect(await page.getByLabel('Email address').evaluate((node: HTMLInputElement) => node.validity.valueMissing)).toBe(true);
  expect(logs.get(page)?.calls).not.toContain('POST /api/v1/auth/login');
  await expect(page).toHaveURL(/\/login$/);
});

test('WEB-12 registration mismatch shows an error without a write request', async ({ page }) => {
  await page.goto('/register');
  await page.getByLabel('Display name').fill('QA Synthetic User');
  await page.getByLabel('Email address').fill('qa.synthetic@example.test');
  await page.getByLabel('Password', { exact: true }).fill('QA-only-password-123');
  await page.getByLabel('Confirm password', { exact: true }).fill('QA-other-password-456');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Passwords do not match');
  expect(logs.get(page)?.calls).not.toContain('POST /api/v1/auth/register');
});

test('WEB-13 reset without a token disables the real form', async ({ page }) => {
  await page.goto('/reset-password');
  await expect(page.getByRole('alert')).toHaveText('This link cannot be used. Request a new reset link.');
  await expect(page.getByLabel('Password', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Confirm password')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save new password' })).toBeDisabled();
  await page.getByRole('link', { name: 'Request a new reset link', exact: true }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});

for (const path of ['/workspace', '/account', '/security', '/orders', '/pos/recovery']) {
  test(`WEB-14 anonymous access to ${path} redirects to login`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL((url) => url.pathname === '/login');
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
    expect(logs.get(page)?.calls.some((call) => call.includes('/organizations'))).toBe(false);
  });
}

test('WEB-21 invalid table identifier does not call resolve', async ({ page }) => {
  await page.goto('/table/not-a-uuid#invalid');
  await expect(page.getByRole('status')).toContainText('This QR code is unavailable.');
  expect(logs.get(page)?.calls).not.toContain('POST /api/v1/storefronts/table-qr/resolve');
});

test('WEB-21b table resolve failure can be retried using the real button', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/v1/storefronts/table-qr/resolve', (route) => {
    attempts += 1;
    const body = route.request().postDataJSON();
    expect(body).toEqual({ organization_id: restaurantID, table_token: tableToken });
    return attempts === 1
      ? route.fulfill({ status: 503, json: { error: { message: 'Synthetic outage' } } })
      : route.fulfill({ json: { data: { code: 'QA01', name: 'QA synthetic table' } } });
  });
  await page.goto(`/table/${restaurantID}#${tableToken}`);
  await expect(page.getByRole('alert')).toContainText('Could not check your table');
  await page.getByRole('button', { name: 'Try loading again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'QA synthetic table', exact: true })).toBeVisible();
  expect(attempts).toBe(2);
});

test('WEB-22a FAQ answer expands and collapses with accessible state', async ({ page }) => {
  await page.goto('/faq');
  const question = page.getByRole('button', { name: 'Why does a new order not appear in the kitchen queue?', exact: true });
  await expect(question).toHaveAttribute('aria-expanded', 'false');
  await question.click();
  await expect(question).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#faq-kitchen-answer')).toContainText('confirmed paid orders');
  await question.click();
  await expect(question).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#faq-kitchen-answer')).toHaveCount(0);
});

test('WEB-22b unknown route renders the not-found page and workspace link', async ({ page }) => {
  await page.goto('/qa-agentic-page-that-does-not-exist');
  await expect(page.getByRole('heading', { name: 'Nothing on this shelf.', exact: true })).toBeVisible();
  await expect(page.getByText('404 · NOT FOUND', { exact: true })).toBeVisible();
  await expect(page.locator('main a.button')).toHaveAttribute('href', '/workspace');
});

test('WEB-24 language selection persists after browser reload', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('button', { name: 'ไทย', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'th');
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบ', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'th');
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบ', exact: true })).toBeVisible();
});
