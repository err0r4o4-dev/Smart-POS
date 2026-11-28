import { expect, test, type Page } from '@playwright/test';

const shops = [
  {
    slug: 'yam',
    name: 'yam',
    accepting_orders: true,
    business_type: 'RESTAURANT',
    category_codes: ['noodles'],
  },
  {
    slug: 'closed',
    name: 'ร้านอาหารทดสอบชื่อยาวสำหรับตรวจการตัดบรรทัดบนหน้าจอมือถือ',
    accepting_orders: false,
    business_type: 'cafe',
    category_codes: ['drinks'],
  },
];

async function expectHeaderControlBounds(page: Page, width: number) {
  const gutter = width < 768 ? 16 : 24;
  const shellInset = (gutter + Math.max(gutter, (width - 1232) / 2)) / 2;
  await page.evaluate(() => document.fonts.ready);
  // Shared customer header: brand on the left, last visible control on the right.
  const left = (await page.locator('.customer-brand-link').boundingBox())!;
  const lastControl = (await page
    .locator(
      '.customer-header-inner > :is(a, details) :is(a, summary):visible, .customer-header-inner > a:visible, .customer-desktop-navigation .button:visible',
    )
    .last()
    .boundingBox())!;
  expect(left.x).toBeCloseTo(shellInset, 0);
  expect(lastControl.x + lastControl.width).toBeCloseTo(width - shellInset, 0);
  const footer = page.locator('.storefront-footer-container');
  if (await footer.count()) {
    const bounds = (await footer.boundingBox())!;
    expect(bounds.x).toBeCloseTo(shellInset, 0);
    expect(bounds.x + bounds.width).toBeCloseTo(width - shellInset, 0);
  }
  const content = (await page.locator('.storefront-content').boundingBox())!;
  expect(content.width).toBeCloseTo(Math.min(1232, width - 2 * gutter), 0);
  expect(content.x).toBeCloseTo((width - content.width) / 2, 0);
  for (const control of await page
    .locator(
      '.storefront-header button:visible, .storefront-header a:visible, .storefront-header summary:visible',
    )
    .all()) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(gutter);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - gutter);
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
  }
}

test('cart content fits a 320px viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem(
      'shop-cart:layout-test',
      JSON.stringify([
        {
          variant_id: 'item',
          product_name: 'กาแฟ',
          variant_name: '',
          sku: 'A',
          unit: 'แก้ว',
          unit_type: 'COUNT',
          unit_price: '10.00',
          quantity: '1.000',
        },
      ]),
    );
  });
  await page.route('**/api/v1/storefronts/layout-test', (route) =>
    route.fulfill({
      json: { data: { accepting_orders: true, delivery_enabled: true } },
    }),
  );
  await page.goto('/shop/layout-test/cart');
  await expect(page.getByRole('heading', { name: 'กาแฟ' })).toBeVisible();
  await expectHeaderControlBounds(page, 320);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await expect(page.locator('.storefront-header')).toHaveJSProperty(
    'scrollWidth',
    320,
  );
  await page.screenshot({
    path: testInfo.outputPath('cart-320.png'),
    fullPage: true,
    animations: 'disabled',
  });
});

test('assistant remains reachable in a short mobile viewport', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.goto('/shop');
  await page
    .getByRole('button', { name: 'เปิดผู้ช่วย VELO Assistant' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'ไกด์หาร้านอาหาร' });
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(480);
  const input = dialog.getByRole('textbox', { name: 'พิมพ์ข้อความ' });
  await input.focus();
  await expect(input).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath('assistant-short-320.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('button', { name: 'เปิดผู้ช่วย VELO Assistant' }),
  ).toBeFocused();
});

test('catalog fits at public layout breakpoints', async ({
  page,
}, testInfo) => {
  await page.route('**/api/v1/storefronts/layout-catalog**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith('/products')
      ? {
          items: [
            {
              variant_id: 'item',
              product_name: 'กาแฟ',
              variant_name: '',
              sku: 'A',
              unit: 'แก้ว',
              unit_type: 'COUNT',
              unit_price: '10.00',
              available: '5.000',
              stock_policy: 'TRACKED',
              saleable: true,
              published: true,
            },
          ],
          total: 1,
          page: 1,
          page_size: 24,
          categories: [],
        }
      : {
          slug: 'layout-catalog',
          name: 'ร้านทดสอบ',
          description: '',
          contact_phone: '',
          pickup_instructions: '',
          published: true,
          accepting_orders: true,
          revision: 1,
        };
    return route.fulfill({ json: { data } });
  });
  for (const width of [
    320, 390, 767, 768, 1023, 1024, 1279, 1280, 1440, 1920,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/shop/layout-catalog');
    await expect(page.getByRole('heading', { name: 'กาแฟ' })).toBeVisible();
    await page
      .getByRole('button', { name: 'แสดงแบบรายการ', exact: true })
      .click();
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    const header = await page.locator('.storefront-header').boundingBox();
    expect(header!.height).toBeCloseTo(66, 0);
    await expectHeaderControlBounds(page, width);
    await expect(page.locator('.catalog-layout')).toHaveCSS('gap', '16px');
    await expect(page.locator('.catalog-products-list')).toHaveCSS(
      'gap',
      '24px',
    );
    if ([320, 768, 1920].includes(width)) {
      await page.screenshot({
        path: testInfo.outputPath(`catalog-list-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }
    await page
      .getByRole('button', { name: 'แสดงแบบตาราง', exact: true })
      .click();
    await expect(page.locator('.catalog-products-grid')).toHaveCSS(
      'gap',
      '24px',
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if ([320, 768, 1920].includes(width)) {
      await page.screenshot({
        path: testInfo.outputPath(`catalog-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    }
    await page.evaluate(() => localStorage.setItem('smartpos.language', 'en'));
    await page.reload();
    await expect(page.getByRole('heading', { name: 'กาแฟ' })).toBeVisible();
    await expectHeaderControlBounds(page, width);
    await page.evaluate(() => localStorage.setItem('smartpos.language', 'th'));
  }
});

test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.method() !== 'GET')
      return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/v1/storefronts') {
      return route.fulfill({ json: { data: shops } });
    }
    if (url.pathname === '/api/v1/auth/me') {
      return route.fulfill({
        status: 401,
        json: { error: { code: 'UNAUTHORIZED' } },
      });
    }
    return route.abort();
  });
});

test('directory loading and recoverable errors fit the mobile container', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let failing = true;
  await page.route('**/api/v1/storefronts', async (route) => {
    if (failing) {
      await pending;
      await route.fulfill({
        status: 503,
        json: { error: { message: 'Synthetic temporary storefront failure' } },
      });
    } else {
      await route.fulfill({ json: { data: shops } });
    }
  });
  await page.goto('/shop', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('status')).toContainText('กำลังโหลดหน้าร้าน');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  release();
  const error = page.getByRole('alert');
  await expect(error).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  failing = false;
  await error.getByRole('button').click();
  await expect(
    page.getByRole('heading', { name: 'yam', exact: true }),
  ).toBeVisible();
  await expect(error).toHaveCount(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test('directory search and view controls share a row on desktop', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/shop');
  await expect(page.getByText('แสดง 2 ร้าน')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const search = (await page.getByRole('search').boundingBox())!;
  const controls = (await page
    .locator('.shop-discover-view-controls')
    .boundingBox())!;
  expect(search.x + search.width).toBeLessThan(controls.x);
  expect(
    Math.abs(search.y + search.height / 2 - controls.y - controls.height / 2),
  ).toBeLessThan(1);
});

test('the ร้าน menu shows the total independently of the filtered count', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/shop?q=yam');
  const header = page.getByRole('banner');
  const shopsLink = header.getByRole('link', { name: 'ร้าน 2', exact: true });
  await expect(shopsLink).toBeVisible();
  await expect(page.getByText('แสดง 1 ร้าน')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const menu = header.getByRole('button', { name: 'เมนู', exact: true });
  await menu.press('Enter');
  await expect(shopsLink).toBeVisible();
  await shopsLink.press('Enter');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('แสดง 2 ร้าน')).toBeVisible();
});

for (const width of [
  320, 360, 390, 639, 640, 767, 768, 1023, 1024, 1279, 1280, 1672,
]) {
  test(
    'directory remains usable at ' + width + 'px',
    async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 941 });
      await page.goto('/shop');
      await expect(
        page.getByRole('heading', { name: 'yam', exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { level: 1, name: 'วันนี้กินอะไรดี?' }),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const sizes = await page.evaluate(() => {
        const fontSize = (selector: string) =>
          Number.parseFloat(
            getComputedStyle(document.querySelector(selector)!).fontSize,
          );
        return {
          title: fontSize('.shop-discovery-hero h1'),
          description: fontSize('.shop-discovery-hero p'),
          search: fontSize('.shop-discover-toolbar input'),
          header: document
            .querySelector('.landing-header')!
            .getBoundingClientRect().height,
          targets: Array.from(
            document.querySelectorAll(
              '.shop-category-options button, .shop-category-trigger, .catalog-view-toggle button, .landing-header a, .landing-header button, .landing-header summary',
            ),
          )
            .map((element) => element.getBoundingClientRect())
            .filter((rect) => rect.width > 0)
            .map((rect) => rect.height),
        };
      });
      expect(sizes.title).toBeLessThanOrEqual(41);
      expect(sizes.search).toBe(16);
      expect(sizes.description).toBe(16);
      expect(sizes.targets.every((height) => height >= 44)).toBe(true);
      expect(sizes.header).toBeCloseTo(66, 0);
      const footer = page.getByRole('contentinfo');
      await expect(footer.getByRole('navigation')).toBeVisible();
      await expect(
        footer.getByRole('link', { name: 'หมวดหมู่อาหาร' }),
      ).toHaveAttribute('href', '/#landing-categories');
      const surfaces = await page.evaluate(() => {
        const shell = document.querySelector('.shop-directory-shell')!;
        const footer = document.querySelector('.landing-footer')!;
        return {
          footerBackground: getComputedStyle(footer).backgroundColor,
          shellBottom: shell.getBoundingClientRect().bottom + window.scrollY,
          footerBottom: footer.getBoundingClientRect().bottom + window.scrollY,
          pageHeight: document.documentElement.scrollHeight,
        };
      });
      expect(surfaces.footerBackground).toBe('rgb(255, 251, 245)');
      expect(
        Math.abs(surfaces.shellBottom - surfaces.footerBottom),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(surfaces.pageHeight - surfaces.footerBottom),
      ).toBeLessThanOrEqual(1);
      const covers = page.locator('.landing-shop-cover img');
      await expect(covers).toHaveCount(2);
      for (const cover of await covers.all()) {
        await cover.scrollIntoViewIfNeeded();
        await expect
          .poll(() =>
            cover.evaluate(
              (image: HTMLImageElement) =>
                image.complete && image.naturalWidth > 0,
            ),
          )
          .toBe(true);
      }
      const categories = page.getByRole('group', {
        name: 'หมวดอาหาร',
        exact: true,
      });
      const categoryTrigger = page.locator('.shop-category-trigger');
      if (width < 1024) await categoryTrigger.click();
      await categories
        .getByRole('button', { name: 'เครื่องดื่ม', exact: true })
        .click();
      await expect(
        page.getByRole('heading', { name: 'yam', exact: true }),
      ).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: shops[1].name }),
      ).toBeVisible();
      if (width < 1024) {
        await expect(categoryTrigger).toHaveAccessibleName(
          'หมวดอาหาร: เครื่องดื่ม',
        );
        await expect(categoryTrigger).toBeFocused();
        await categoryTrigger.press('Enter');
        await page.keyboard.press('Escape');
        await expect(categoryTrigger).toBeFocused();
        await categoryTrigger.click();
      }
      await categories
        .getByRole('button', { name: 'ทั้งหมด', exact: true })
        .click();
      await expect(
        page.getByRole('heading', { name: 'yam', exact: true }),
      ).toBeVisible();
      for (const selector of ['.landing-shop-body', '.shop-discovery-copy'])
        for (const element of await page.locator(selector).all())
          expect(
            await element.evaluate(
              (node) => node.scrollWidth <= node.clientWidth + 1,
            ),
          ).toBe(true);
      const main = await page.locator('main').boundingBox();
      expect(main!.width).toBeCloseTo(width, 0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.evaluate(() =>
        localStorage.setItem('smartpos.language', 'en'),
      );
      await page.reload();
      await expect(
        page.getByRole('heading', {
          name: 'What sounds good today?',
        }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if ([360, 390, 768, 1280].includes(width)) {
        await page.screenshot({
          path: testInfo.outputPath(`search-first-${width}.png`),
          fullPage: true,
        });
      }
    },
  );
}

for (const width of [320, 768, 1440]) {
  test(`platform footer stays flush and usable at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/shop');
    await expect(
      page.getByRole('heading', { name: 'yam', exact: true }),
    ).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const footer = page.getByRole('contentinfo');
    const navigation = footer.getByRole('navigation');
    const home = navigation.getByRole('link', {
      name: 'หน้าหลัก',
      exact: true,
    });
    await home.focus();
    await expect(home).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(
      navigation.getByRole('link', { name: 'หมวดหมู่อาหาร' }),
    ).toBeFocused();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const launcher = await page
      .getByRole('button', { name: /VELO Assistant/i })
      .boundingBox();
    for (const link of await footer.getByRole('link').all()) {
      const bounds = await link.boundingBox();
      if (width < 768) expect(bounds!.height).toBeGreaterThanOrEqual(44);
      const overlaps =
        bounds!.x < launcher!.x + launcher!.width &&
        bounds!.x + bounds!.width > launcher!.x &&
        bounds!.y < launcher!.y + launcher!.height &&
        bounds!.y + bounds!.height > launcher!.y;
      expect(overlaps).toBe(false);
    }
    await page.screenshot({
      path: testInfo.outputPath(`platform-footer-${width}.png`),
      fullPage: true,
    });
    await page
      .getByRole('searchbox', { name: 'ค้นหาร้าน' })
      .fill('no-matching-store');
    await expect(
      page.getByRole('heading', { name: 'yam', exact: true }),
    ).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const bottomGap = await footer.evaluate((element) =>
      Math.abs(element.getBoundingClientRect().bottom - window.innerHeight),
    );
    expect(bottomGap).toBeLessThanOrEqual(1);
  });
}

test('search, filters, categories and language work with keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/shop');
  await expect(
    page.getByRole('heading', { name: 'yam', exact: true }),
  ).toBeVisible();
  const search = page.getByRole('searchbox', { name: 'ค้นหาร้าน' });
  await search.fill(' YAM ');
  await expect(page.getByRole('heading', { name: shops[1].name })).toHaveCount(
    0,
  );
  await search.fill('missing');
  await expect(page.getByText('ไม่พบร้านที่ตรงกับคำค้น')).toBeVisible();
  await search.fill('');
  await expect(
    page.getByRole('link', { name: 'yam', exact: true }),
  ).toHaveAttribute('href', '/shop/yam');
  const open = page
    .getByRole('group', { name: 'ตัวกรองร้าน' })
    .getByRole('button', { name: 'เปิดรับออเดอร์' });
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(open).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: shops[1].name })).toHaveCount(
    0,
  );
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: shops[1].name }),
  ).toBeVisible();
  const drinks = page
    .getByRole('group', { name: 'หมวดอาหาร', exact: true })
    .getByRole('button', { name: 'เครื่องดื่ม', exact: true });
  await drinks.focus();
  await page.keyboard.press('Space');
  await expect(drinks).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('heading', { name: 'yam', exact: true }),
  ).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('smartpos.language', 'en'));
  await page.reload();
  await expect(
    page.getByRole('searchbox', { name: 'Search stores' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: 'What sounds good today?' }),
  ).toBeVisible();
});

test('discovery chat shows stores only after a request and restores focus', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/v1/storefronts', (route) =>
    route.fulfill({ json: { data: shops } }),
  );
  await page.goto('/shop');
  await page.getByRole('button', { name: 'English', exact: true }).click();
  const launcher = page.getByRole('button', {
    name: 'Open VELO Assistant chat',
  });
  await launcher.click();
  const chat = page.getByRole('dialog', { name: 'Restaurant guide' });
  await expect(chat.getByRole('link', { name: /yam/i })).toHaveCount(0);
  await chat
    .getByRole('button', { name: 'Which stores are accepting orders?' })
    .click();
  await expect(chat.getByRole('link', { name: /yam/i })).toHaveAttribute(
    'href',
    '/shop/yam',
  );
  await page.screenshot({
    path: testInfo.outputPath('assistant-chat-1440.png'),
  });
  await chat.getByRole('button', { name: 'Close chat' }).click();
  await expect(chat).toHaveCount(0);
  await expect(launcher).toBeFocused();
});
