import { expect, test } from '@playwright/test';
import { expectNoOverflowAt125PercentText } from './helpers/text-scale';

const shops = [
  {
    slug: 'krapao',
    name: 'กะเพราพี่ต้น',
    accepting_orders: true,
    category_codes: ['made-to-order', 'noodles'],
  },
  {
    slug: 'mr-tea',
    name: 'Mr.Tea',
    accepting_orders: false,
    category_codes: ['drinks'],
  },
  {
    slug: 'bakery',
    name: 'ร้านขนมบ้านสวน',
    accepting_orders: false,
    category_codes: ['desserts'],
  },
  {
    slug: 'grill',
    name: 'ไก่ย่างริมทาง',
    accepting_orders: false,
    category_codes: ['fried'],
  },
];

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 401, json: { error: { code: 'UNAUTHORIZED' } } }),
  );
  await page.route('**/api/v1/storefronts', (route) =>
    route.fulfill({ json: { data: shops } }),
  );
});

for (const width of [360, 390, 768, 1280]) {
  test(`customer pages render at ${width}px without live requests`, async ({
    page,
    baseURL,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    const restaurantId = 'a0448905-7256-4e3c-919c-37c1ec50fc73';
    const token = 'a'.repeat(64);
    const menuToken = 'b'.repeat(64);
    const shop = { ...shops[0], published: true, revision: 1 };
    const product = {
      variant_id: '98bff796-32ac-4621-a711-fe5ac705d346',
      product_name: 'กาแฟคั่วกลางสูตรพิเศษพร้อมนมสดจากร้านทดสอบ',
      variant_name: '',
      sku: 'COFFEE',
      unit: 'cup',
      unit_type: 'COUNT',
      unit_price: '19.99',
      available: '5.000',
      stock_policy: 'TRACKED',
      saleable: true,
      published: true,
      quantity: '1.000',
      line_total: '19.99',
    };
    const quote = {
      quote_id: token,
      items: [product],
      estimated_total: '19.99',
      currency: 'THB',
    };
    const unexpected: string[] = [];
    await page.addInitScript(
      ({ slug, item }) => {
        localStorage.setItem(`shop-cart:${slug}`, JSON.stringify([item]));
      },
      { slug: shop.slug, item: product },
    );
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.fallback();
      if (
        url.pathname === '/api/v1/auth/me' ||
        url.pathname === '/api/v1/storefronts'
      )
        return route.fallback();
      const shopApi = `/api/v1/storefronts/${shop.slug}`;
      const path = url.pathname;
      let data: unknown;
      if (path === shopApi && request.method() === 'GET') data = shop;
      else if (path === `${shopApi}/products` && request.method() === 'GET')
        data = { items: [product], total: 1, page: 1, page_size: 24 };
      else if (path === `${shopApi}/quote` && request.method() === 'POST')
        data = quote;
      else if (
        path === '/api/v1/storefronts/table-qr/resolve' &&
        request.method() === 'POST'
      ) {
        data = {
          code: 'T01',
          name: 'Fixture table',
          ...(request.postDataJSON().table_token === menuToken && {
            restaurant: {
              name: shop.name,
              menu: [
                {
                  name: product.product_name,
                  variant: '',
                  category: 'กาแฟ',
                  price: '19.99',
                },
              ],
            },
          }),
        };
      } else if (path === `${shopApi}/track` && request.method() === 'POST')
        data = {
          id: 'fixture-order',
          number: 'WEB-MOCK-01',
          status: 'READY',
          payment_status: 'PAID',
          estimated_total: '19.99',
          final_total: '19.99',
          store_name: shop.name,
          items: [product],
          events: [],
        };
      else {
        unexpected.push(`${request.method()} ${path}`);
        return route.fulfill({
          status: 404,
          json: { error: { message: 'Unexpected mock request' } },
        });
      }
      return route.fulfill({ json: { data } });
    });
    await page.setViewportSize({ width, height: 900 });
    for (const [key, path, content] of [
      [
        'faq',
        '/faq',
        () => page.getByRole('heading', { name: /คำถามที่พบบ่อย/ }),
      ],
      [
        'table',
        `/table/${restaurantId}#${token}`,
        () => page.getByRole('heading', { name: 'Fixture table' }),
      ],
      [
        'table-menu',
        `/table/${restaurantId}#${menuToken}`,
        () => page.getByText(product.product_name, { exact: true }).first(),
      ],
      [
        'directory',
        width === 360 ? '/areas/fixture-area' : '/areas',
        () => page.getByRole('link', { name: shop.name, exact: true }),
      ],
      [
        'shop',
        `/shop/${shop.slug}`,
        () => page.getByText(product.product_name, { exact: true }).first(),
      ],
      [
        'cart',
        `/shop/${shop.slug}/cart`,
        () => page.getByRole('heading', { name: product.product_name }),
      ],
      [
        'checkout',
        `/shop/${shop.slug}/checkout`,
        () => page.getByRole('heading', { level: 1 }),
      ],
      [
        'tracking',
        `/shop/${shop.slug}/track/fixture-order#access=${token}`,
        () => page.getByText('WEB-MOCK-01', { exact: true }),
      ],
    ] as const) {
      if (key === 'checkout') {
        await page
          .getByRole('button', { name: 'ตรวจสอบรายการและยอดล่าสุด' })
          .click();
        await expect(page).toHaveURL(/\/checkout$/);
        await expect(
          page
            .locator('.shop-review-layout')
            .getByText(product.product_name, { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: 'ยืนยันและส่งคำสั่งซื้อ' }),
        ).toBeVisible();
      } else {
        await page.goto(path);
      }
      await expect(content()).toBeVisible();
      if (key === 'directory') await expect(page).toHaveURL(/\/shop$/);
      if (key === 'tracking')
        await expect(page).toHaveURL(/\/orders\/fixture-order#/);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (width === 360) await expectNoOverflowAt125PercentText(page);
      await page.screenshot({
        path: testInfo.outputPath(`${key}-${width}.png`),
        fullPage: true,
      });
    }
    expect(unexpected).toEqual([]);
  });
}

for (const width of [
  320, 360, 390, 767, 768, 1023, 1024, 1280, 1536, 1672, 1920,
]) {
  test(`home page fits the viewport at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'ค้นหาร้านอาหารในชุมชนของคุณ',
    );
    await expect(
      page.getByRole('list', { name: 'ร้านแนะนำ' }).getByRole('listitem'),
    ).toHaveCount(4);
    await expect(
      page.getByRole('navigation', { name: 'Main navigation' }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    if (width === 360) await expectNoOverflowAt125PercentText(page);
    for (const container of await page.locator('.landing-container').all()) {
      const bounds = await container.boundingBox();
      if (!bounds) throw new Error('Landing container has no bounding box');
      const expectedWidth = Math.min(1344, width - (width >= 768 ? 48 : 32));
      expect(bounds.width).toBeCloseTo(expectedWidth, 0);
      expect(bounds.x).toBeCloseTo((width - expectedWidth) / 2, 0);
    }
    const header = page.locator('.marketplace-header');
    const primaryNav = header.locator('.marketplace-primary-nav');
    const tools = header.locator('.marketplace-header-tools');
    await expect(
      primaryNav.getByRole('link', { name: 'ค้นหาร้าน' }),
    ).toBeVisible();
    const [navigationBounds, toolBounds] = await Promise.all([
      primaryNav.boundingBox(),
      tools.boundingBox(),
    ]);
    if (width <= 1024) {
      expect(navigationBounds!.y).toBeGreaterThanOrEqual(
        toolBounds!.y + toolBounds!.height,
      );
    } else {
      expect(navigationBounds!.y).toBeLessThan(
        toolBounds!.y + toolBounds!.height,
      );
    }
    if (width < 768) {
      const copy = (await page.locator('.landing-hero-copy').boundingBox())!;
      const food = (await page.locator('.landing-hero-art').boundingBox())!;
      expect(food.y).toBeGreaterThanOrEqual(copy.y + copy.height);
    }
    await page.locator('main img').evaluateAll(async (images) => {
      await Promise.all(
        images.map(async (element) => {
          const image = element as HTMLImageElement;
          // Load offscreen images before capturing the full page at narrow widths.
          image.loading = 'eager';
          await image.decode();
        }),
      );
    });
    await page.screenshot({
      path: testInfo.outputPath(`home-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    expect(errors).toEqual([]);
  });
}

test('hero search opens the shop directory with the query applied', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByRole('searchbox', { name: 'ค้นหาร้านอาหาร' }).fill('กะเพรา');
  await page.getByRole('button', { name: 'ค้นหา', exact: true }).click();
  await expect(page).toHaveURL(/\/shop\?q=/);
  await expect(page.getByRole('searchbox', { name: 'ค้นหาร้าน' })).toHaveValue(
    'กะเพรา',
  );
  await expect(
    page.getByRole('heading', { name: 'กะเพราพี่ต้น' }),
  ).toBeVisible();
});

test('opens the shared food category from Main and ignores legacy type links', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .getByRole('list', { name: 'ประเภทอาหาร' })
    .getByRole('link', { name: 'ก๋วยเตี๋ยว', exact: true })
    .click();
  await expect(page).toHaveURL(/\/shop\?category=noodles$/);
  await expect(
    page.getByRole('button', { name: 'ก๋วยเตี๋ยว' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('link', { name: 'กะเพราพี่ต้น' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Mr.Tea' })).toHaveCount(0);
  await page.goto('/shop?type=restaurant&q=Mr.Tea');
  await expect(page.getByRole('link', { name: 'Mr.Tea' })).toBeVisible();
});

test('filters published stores, keeps favorites, and opens the shop cart selector', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const list = page.getByRole('list', {
    name: 'ร้านแนะนำ',
  });
  await page.getByRole('button', { name: 'เปิดรับออเดอร์' }).click();
  await expect(
    list.getByRole('link', { name: 'กะเพราพี่ต้น' }),
  ).toHaveAttribute('href', '/shop/krapao');
  await expect(list.getByRole('link', { name: 'Mr.Tea' })).toHaveCount(0);
  const favourite = page.getByRole('button', {
    name: 'บันทึก กะเพราพี่ต้น เป็นร้านโปรด',
  });
  await favourite.click();
  await expect(favourite).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await page.getByRole('button', { name: 'ร้านโปรด', exact: true }).click();
  await expect(list.getByRole('link', { name: 'กะเพราพี่ต้น' })).toBeVisible();
  await page.goto('/shop?view=cart');
  await expect(
    page
      .getByRole('article', { name: 'กะเพราพี่ต้น' })
      .getByRole('link', { name: 'เปิดตะกร้า' }),
  ).toHaveAttribute('href', '/shop/krapao/cart');
  await page.goto('/');
  await page.getByRole('link', { name: 'เริ่มร้านค้า' }).click();
  await expect(page).toHaveURL('/setup');
  await page.goto('/');
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'เข้าสู่ระบบ', exact: true })
    .click();
  await expect(page).toHaveURL(/\/login$/);
});

test('mobile navigation opens sign-in directly with the keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/');
  const signIn = page.getByRole('banner').getByRole('link', {
    name: 'เข้าสู่ระบบ',
    exact: true,
  });
  await expect(signIn).toHaveAttribute('href', '/login');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'ข้ามไปเนื้อหาหลัก' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'VELO POS หน้าแรก' }),
  ).toBeFocused();
  for (let index = 0; index < 12; index++) {
    if (await signIn.evaluate((element) => element === document.activeElement))
      break;
    await page.keyboard.press('Tab');
  }
  await expect(signIn).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole('heading', { name: 'เข้าสู่ระบบ', exact: true }),
  ).toBeVisible();
});

test('home supports keyboard access to the main content', async ({ page }) => {
  await page.goto('/');
  await page.locator('.skip-link').waitFor({ state: 'attached' });
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('link', { name: 'ข้ามไปเนื้อหาหลัก' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#landing-main')).toBeFocused();
});

test('the header logo keeps visible keyboard focus and its home destination', async ({
  page,
}) => {
  await page.goto('/');
  const headerLogo = page
    .getByRole('banner')
    .getByRole('link', { name: 'VELO POS หน้าแรก' });
  await page.locator('.skip-link').waitFor({ state: 'attached' });
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(headerLogo).toBeFocused();
  await expect(headerLogo).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/$/);
});

test('the header switches the home page to English', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'English', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Find restaurants in your community',
  );
  await expect(
    page.getByRole('contentinfo').getByRole('heading', { name: 'Follow us' }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
