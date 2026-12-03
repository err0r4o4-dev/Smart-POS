import { expect, test } from '@playwright/test';

for (const width of [360, 389, 390, 768, 1023, 1024, 1280]) {
  test(`menu uses standard page sizing at ${width}px`, async ({
    page,
    baseURL,
  }, testInfo) => {
    const origin = new URL(baseURL!).origin;
    const organization = {
      id: 'org',
      name: 'Test restaurant',
      code: 'SHOP',
      business_type: 'RESTAURANT',
      status: 'ACTIVE',
    };
    const branch = {
      id: 'branch',
      organization_id: 'org',
      name: 'Main',
      code: 'MAIN',
      status: 'ACTIVE',
      is_main: true,
    };
    const unexpectedRequests: string[] = [];
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const path = url.pathname;
      let data: unknown;
      if (request.method() !== 'GET') {
        unexpectedRequests.push(`${request.method()} ${path}`);
        return route.abort();
      }
      if (path === '/api/v1/auth/me')
        data = {
          user: {
            id: 'owner',
            email: 'owner@example.test',
            display_name: 'Owner',
            status: 'ACTIVE',
            email_verified: true,
          },
          csrf_token: 'synthetic-csrf',
        };
      else if (path === '/api/v1/organizations') data = [organization];
      else if (path === '/api/v1/organizations/org/context')
        data = {
          organization,
          membership: {
            role: 'OWNER',
            status: 'ACTIVE',
            branch_ids: ['branch'],
            permissions: ['catalog.read', 'catalog.create'],
          },
          branches: [branch],
          permissions: ['catalog.read', 'catalog.create'],
        };
      else if (path.endsWith('/restaurant/setup'))
        data = {
          completed: true,
          steps: [],
          ready: true,
          readiness: { ready: true, incomplete: [] },
        };
      else if (path.endsWith('/products')) {
        const productPage = Number(url.searchParams.get('page') ?? 1);
        const pageSize = 20;
        const total = url.searchParams.get('status') === 'ARCHIVED'
          ? 0
          : width === 390
            ? 21
            : 3;
        const offset = (productPage - 1) * pageSize;
        data = {
          items: Array.from(
            { length: Math.max(0, Math.min(pageSize, total - offset)) },
            (_, index) => {
              const number = offset + index + 1;
              return {
                id: number === 1 ? 'menu-item' : `menu-item-${number}`,
                name:
                  number === 1
                    ? 'ข้าวกะเพราไก่กรอบพร้อมไข่ดาวและผักสดจากร้าน'
                    : number === 2
                      ? 'ข้าวผัดกุ้ง'
                      : `เมนูตัวอย่าง ${number}`,
                category_name: 'อาหารจานหลัก',
                status: 'ACTIVE',
                variants: [
                  {
                    id: 'regular',
                    sku: `MENU-${String(number).padStart(3, '0')}`,
                    selling_price: number === 1 ? '149.00' : '89.00',
                    currency: 'THB',
                  },
                ],
              };
            },
          ),
          total,
          page: productPage,
          page_size: pageSize,
        };
      } else if (path.endsWith('/categories') || path.endsWith('/units'))
        data = { items: [], total: 0, page: 1, page_size: 20 };
      else {
        unexpectedRequests.push(path);
        return route.abort();
      }
      return route.fulfill({ json: { data } });
    });
    await page.goto('/menu');
    const menu = page.locator('.catalog-page');
    await expect(menu.getByRole('tablist')).toBeVisible();
    const row = menu.getByRole('row').filter({ hasText: '฿149.00' });
    await expect(row).toBeVisible();
    const headers = menu.getByRole('columnheader');
    await expect(headers.first()).toHaveText('ลำดับ');
    await expect(headers).toHaveCount(4);
    for (const number of [1, 2, 3]) {
      await expect(
        menu.getByRole('row').nth(number).getByRole('cell').first(),
      ).toHaveText(String(number));
    }
    await expect(row.getByRole('link')).toHaveCount(1);
    await expect(row).not.toContainText('MENU-001');
    await page.screenshot({
      path: testInfo.outputPath(`menu-${width}.png`),
      fullPage: true,
      animations: 'disabled',
    });
    const price = row.getByText('฿149.00', { exact: true });
    const currency = row.getByText('THB', { exact: true });
    if (width < 390) await expect(currency).toBeHidden();
    else await expect(currency).toBeVisible();
    expect(
      await price.evaluate(
        (element) =>
          new Set(Array.from(element.getClientRects(), ({ y }) => y)).size,
      ),
    ).toBe(1);
    const details = row.getByRole('link', { name: /ข้าวกะเพราไก่กรอบ/ });
    await expect(details).toHaveAttribute('href', /\/menu\/menu-item$/);
    await price.evaluate((element) => {
      // Ignore vertical placement while detecting horizontal clipping.
      window.scrollBy(0, element.getBoundingClientRect().top - 240);
    });
    await expect(price).toBeInViewport({ ratio: 1 });
    await expect(details).toBeInViewport({ ratio: 1 });
    await details.focus();
    await expect(details).toBeFocused();
    const region = menu.getByRole('region', { name: 'รายการสินค้า' });
    expect(await region.evaluate((element) => element.scrollWidth)).toBe(
      await region.evaluate((element) => element.clientWidth),
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
    if (width === 390) {
      await page.addStyleTag({ content: 'html { zoom: 1.25; }' });
      const zoomedOverflow = await region.evaluate(
        (element) => element.scrollWidth > element.clientWidth,
      );
      expect(zoomedOverflow).toBe(false);
      await menu.getByRole('button', { name: 'ถัดไป' }).click();
      const nextPageRow = menu.getByRole('row', { name: /เมนูตัวอย่าง 21/ });
      await expect(nextPageRow.getByRole('cell').first()).toHaveText('21');
      const archived = menu.getByRole('tab', { name: /เก็บถาวร/ });
      await archived.focus();
      await archived.press('Enter');
      await expect(archived).toHaveAttribute('aria-selected', 'true');
      await expect(menu.locator('.sales-empty-message')).toBeVisible();
      await expect(nextPageRow).toHaveCount(0);
    }
    if (width === 360 || width === 1280) {
      const mobile = width === 360;
      const navigation = mobile
        ? page.getByRole('dialog').getByRole('navigation')
        : page.locator('.sidebar').getByRole('navigation');
      const openDrawer = page.getByRole('button', { name: 'เปิดเมนู' });
      if (mobile) await openDrawer.click();
      const toggle = navigation.getByRole('button', { name: 'จัดการเมนู' });
      const category = navigation.getByRole('link', { name: 'หมวดหมู่' });
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(navigation.getByRole('link', { name: 'เมนูอาหาร' }))
        .toHaveAttribute('aria-current', 'page');
      await page.screenshot({
        path: testInfo.outputPath(`menu-navigation-${width}.png`),
        animations: 'disabled',
      });
      await toggle.press('Enter');
      await expect(category).toBeHidden();
      await expect(toggle).toBeFocused();
      await toggle.press('Space');
      await category.click();
      await expect(page).toHaveURL(/\/menu\/categories$/);
      const main = page.getByRole('main');
      await expect(main.getByRole('heading', { level: 1, name: 'หมวดหมู่' })).toBeVisible();
      await expect(main.getByRole('link', { name: 'หน่วยนับ' })).toHaveCount(0);
      if (mobile) {
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(openDrawer).toBeFocused();
        await openDrawer.click();
      }
      await expect(category).toHaveAttribute('aria-current', 'page');
      await navigation.getByRole('link', { name: 'หน่วยนับ' }).click();
      await expect(page).toHaveURL(/\/menu\/units$/);
      await expect(main.getByRole('heading', { level: 1, name: 'หน่วยนับ' })).toBeVisible();
      if (mobile) await openDrawer.click();
      await expect(navigation.getByRole('link', { name: 'หน่วยนับ' }))
        .toHaveAttribute('aria-current', 'page');
    }
    expect(unexpectedRequests).toEqual([]);
  });
}
