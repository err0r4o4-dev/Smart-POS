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
    const permissions = [
      'catalog.read', 'catalog.create', 'catalog.update',
      'catalog.category.manage', 'catalog.unit.manage',
    ];
    let failDetail = width === 390;
    let createdFood: { name: string; menu_image?: string; variants: Array<{ sku: string; selling_price: string }> } | undefined;
    let savedToppings: unknown;
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const path = url.pathname;
      let data: unknown;
      if (width === 390 && path.endsWith('/products') && request.method() === 'POST') {
        createdFood = request.postDataJSON();
        return route.fulfill({ json: { data: { id: 'new-food', variants: [{ id: 'new-food-variant' }] } } });
      }
      if (width === 390 && path.endsWith('/restaurant/menu/new-food-variant/modifiers')) {
        if (request.method() === 'PUT') {
          savedToppings = request.postDataJSON();
          return route.fulfill({ json: { data: { ...request.postDataJSON(), revision: 1 } } });
        }
        if (request.method() === 'GET')
          return route.fulfill({ json: { data: { revision: 0, groups: [] } } });
      }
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
            permissions,
          },
          branches: [branch],
          permissions,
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
        const count = url.searchParams.get('status') === 'ARCHIVED'
          ? 0
          : width === 390
            ? 21
            : 3;
        const offset = (productPage - 1) * pageSize;
        const search = url.searchParams.get('search') ?? '';
        const matching = Array.from(
            { length: count },
            (_, index) => {
              const number = index + 1;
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
          ).filter((item) => item.name.includes(search));
        data = {
          items: matching.slice(offset, offset + pageSize),
          total: matching.length,
          page: productPage,
          page_size: pageSize,
        };
      } else if (path.endsWith('/products/new-food/image')) {
        if (!createdFood?.menu_image) return route.fulfill({ status: 404 });
        return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(createdFood.menu_image, 'base64') });
      } else if (path.endsWith('/products/new-food')) {
        data = {
          id: 'new-food', name: createdFood?.name, status: 'ACTIVE', has_menu_image: !!createdFood?.menu_image,
          variants: [{ ...createdFood?.variants[0], id: 'new-food-variant', name: 'ปกติ',
            status: 'ACTIVE', cost_price: '0.00', currency: 'THB', attributes: {} }],
        };
      } else if (path.endsWith('/products/menu-item')) {
        if (failDetail) {
          return route.fulfill({ status: 503, json: { message: 'Fixture unavailable' } });
        }
        data = {
          id: 'menu-item', name: 'ข้าวกะเพราไก่กรอบพร้อมไข่ดาวและผักสดจากร้าน',
          description: '', category_name: 'อาหารจานหลัก', status: 'ACTIVE',
          variants: [{ id: 'regular', name: 'ปกติ', sku: 'MENU-001',
            cost_price: '50.00', selling_price: '149.00', currency: 'THB',
            status: 'ACTIVE', attributes: {}, base_unit_id: 'unit', revision: 1 }],
          revision: 1,
        };
      } else if (path.endsWith('/categories') || path.endsWith('/units')) {
        const isUnit = path.endsWith('/units');
        const items = url.searchParams.get('status') === 'ARCHIVED' ? [] : [{
          id: isUnit ? 'unit' : 'cat',
          name: isUnit ? 'หน่วยนับสำหรับอาหารและเครื่องดื่ม' : 'อาหารและเครื่องดื่มประจำร้าน',
          description: '', status: 'ACTIVE', code: 'EA',
          unit_type: 'COUNT', conversion_factor: '1', revision: 1,
        }];
        data = { items, total: items.length, page: 1, page_size: 20 };
      }
      else {
        unexpectedRequests.push(path);
        return route.abort();
      }
      return route.fulfill({ json: { data } });
    });
    await page.goto('/menu');
    const menu = page.locator('.catalog-page');
    const search = menu.getByRole('searchbox', { name: 'ค้นหาชื่อเมนู' });
    await expect(search).toBeVisible();
    await expect(page.getByRole('searchbox')).toHaveCount(1);
    await expect(menu.getByRole('combobox', { name: 'กรองสถานะ' })).toHaveCount(0);
    const row = menu.getByRole('row').filter({ hasText: '฿149.00' });
    await expect(row).toBeVisible();
    const headers = menu.getByRole('columnheader');
    await expect(headers.first()).toHaveText('ลำดับ');
    await expect(headers).toHaveCount(3);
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
      await search.fill('ผัดกุ้ง');
      await search.press('Enter');
      await expect(menu.getByRole('row', { name: /ข้าวผัดกุ้ง/ }).getByRole('cell').first()).toHaveText('1');
      await expect(row).toHaveCount(0);
      await search.fill('ไม่ตรงกับเมนู');
      await search.press('Enter');
      await expect(menu.getByText('ไม่พบเมนูที่ตรงกับคำค้น')).toBeVisible();
      await menu.getByRole('button', { name: 'ล้างคำค้น' }).click();
      await expect(search).toHaveValue('');
      await expect(search).toBeFocused();
      await expect(row.getByRole('cell').first()).toHaveText('1');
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
      await expect(navigation.getByRole('link', { name: 'หน่วยนับ' })).toHaveCount(0);
    }
    if ([360, 390, 768, 1280].includes(width)) {
      for (const [path, title] of [
        ['/menu/categories', 'หมวดหมู่'],
        ['/menu/menu-item', 'รายละเอียดสินค้า'],
        ['/menu/new', 'เพิ่มอาหาร'],
        ['/menu/menu-item/edit', 'แก้ไขสินค้า'],
      ]) {
        await page.goto(path);
        const main = page.getByRole('main');
        await expect(main.getByRole('heading', { level: 1, name: title })).toBeVisible();
        if (path.endsWith('/categories')) {
          const region = main.getByRole('region', { name: title });
          await expect(region.getByRole('row').nth(1).getByRole('cell').first()).toHaveText('1');
          const filter = main.locator('.menu-filter-bar').getByRole('combobox');
          await filter.selectOption('ARCHIVED');
          await expect(region.getByRole('row')).toHaveCount(1);
          await filter.selectOption('');
          await expect(region.getByRole('row')).toHaveCount(2);
          const edit = region.getByRole('button', { name: /^แก้ไข/ });
          await expect(edit).toBeInViewport({ ratio: 1 });
          expect(await region.evaluate((element) => element.scrollWidth === element.clientWidth)).toBe(true);
        } else if (path === '/menu/menu-item') {
          if (width === 390) {
            const retry = main.getByRole('alert').getByRole('button');
            await expect(retry).toBeVisible();
            failDetail = false;
            await retry.click();
          }
          await expect(main.getByText('149.00 THB', { exact: true })).toBeVisible();
          await expect(main.getByText('MENU-001', { exact: true })).toHaveCount(0);
          await expect(main.getByText('ใช้งาน', { exact: true })).toHaveCount(0);
          await expect(main.getByRole('heading', { name: 'ปกติ' })).toHaveCount(0);
          await expect(main.getByRole('button', { name: 'เพิ่มพิเศษ', exact: true })).toBeVisible();
        } else {
          if (path === '/menu/new') {
            await expect(main.getByRole('heading', { name: 'ข้อมูลเมนู' })).toBeVisible();
            await expect(main.getByLabel('ชื่ออาหาร')).toBeVisible();
            await expect(main.getByLabel('ราคาขาย (บาท)', { exact: true })).toBeVisible();
            await expect(main.getByRole('button', { name: 'บันทึกและเพิ่มท็อปปิ้ง' })).toBeVisible();
            await expect(main.getByLabel('SKU', { exact: true })).toHaveCount(0);
            await expect(main.getByRole('button', { name: 'บันทึกเมนู' })).toBeVisible();
            await expect(main.getByLabel('หน่วยนับของตัวเลือกสินค้า')).toHaveCount(0);
          } else {
            await expect(main.getByRole('heading', { name: 'ข้อมูลสินค้า' })).toBeVisible();
          }
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.screenshot({ path: testInfo.outputPath(`${path.replaceAll('/', '-')}-${width}.png`) });
      }
    }
    if (width === 390) {
      await page.goto('/menu/new');
      await page.evaluate(() => {
        const policy = document.createElement('meta');
        policy.httpEquiv = 'Content-Security-Policy';
        policy.content = "img-src 'self' data:";
        document.head.append(policy);
      });
      await page.getByLabel('ชื่ออาหาร').fill('ข้าวไข่เจียว');
      await page.getByLabel('ราคาขาย (บาท)', { exact: true }).fill('35.50');
      const photo = page.getByLabel('เลือกรูปอาหาร');
      await photo.setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
      await expect(page.getByRole('alert')).toContainText('เลือกรูป JPG, PNG หรือ WebP');
      const largePhoto = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 2400;
        canvas.height = 1200;
        const ctx = canvas.getContext('2d')!;
        const pixels = ctx.createImageData(canvas.width, canvas.height);
        let noise = 92823;
        for (let i = 0; i < pixels.data.length; i += 4) {
          noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
          pixels.data[i] = noise >>> 24;
          pixels.data[i + 1] = (noise >>> 16) & 255;
          pixels.data[i + 2] = (noise >>> 8) & 255;
          pixels.data[i + 3] = 255;
        }
        ctx.putImageData(pixels, 0, 0);
        return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
      });
      const original = Buffer.from(largePhoto, 'base64');
      expect(original.length).toBeGreaterThan(1024 * 1024);
      await photo.setInputFiles({ name: 'food.jpg', mimeType: 'image/jpeg', buffer: original });
      const preview = page.getByRole('img', { name: 'ตัวอย่างรูปอาหาร' });
      await expect(preview).toHaveJSProperty('naturalWidth', 1600);
      await page.getByRole('button', { name: 'บันทึกและเพิ่มท็อปปิ้ง' }).click();
      await expect(page.getByRole('button', { name: 'เพิ่มพิเศษ', exact: true }))
        .toHaveAttribute('aria-expanded', 'true');
      expect(createdFood?.variants).toEqual([expect.objectContaining({
        sku: expect.stringMatching(/^MENU-[A-F0-9]{32}$/), selling_price: '35.50',
      })]);
      const submitted = Buffer.from(createdFood?.menu_image ?? '', 'base64');
      expect(submitted.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
      expect(submitted.length).toBeLessThanOrEqual(1024 * 1024);
      await expect(page.getByRole('img', { name: 'ข้าวไข่เจียว' })).toBeVisible();
      await page.getByRole('button', { name: 'เพิ่มรายการพิเศษ', exact: true }).click();
      await expect(page.getByLabel('ชื่อหัวข้อที่ลูกค้าเห็น')).toBeHidden();
      await expect(page.getByText('ไม่บังคับ • เลือกได้สูงสุด 1 อย่าง')).toBeVisible();
      await page.getByLabel('ชื่อของเพิ่ม').fill('ไข่ดาว');
      await page.getByLabel('ราคาเพิ่ม (฿)', { exact: true }).fill('10.50');
      await page.getByText('ตั้งค่าการเลือก', { exact: true }).click();
      await expect(page.getByLabel('ชื่อหัวข้อที่ลูกค้าเห็น')).toHaveValue('เพิ่มพิเศษ');
      await expect(page.getByLabel('ต้องเลือกอย่างน้อย')).toHaveValue('0');
      await expect(page.getByLabel('เลือกได้สูงสุด')).toHaveValue('1');
      await page.getByText('ตั้งค่าการเลือก', { exact: true }).click();
      await page.getByRole('button', { name: 'บันทึกรายการพิเศษ' }).click();
      await expect(page.getByText('บันทึกรายการพิเศษแล้ว')).toBeVisible();
      expect(savedToppings).toEqual({
        revision: 0, groups: [{
          label: 'เพิ่มพิเศษ', min_choices: 0, max_choices: 1,
          options: [{ label: 'ไข่ดาว', extra_price: '10.50', saleable: true }],
        }],
      });
      await page.reload();
      await expect(page.getByRole('img', { name: 'ข้าวไข่เจียว' })).toHaveJSProperty('naturalWidth', 1600);
    }
    expect(unexpectedRequests).toEqual([]);
  });
}
