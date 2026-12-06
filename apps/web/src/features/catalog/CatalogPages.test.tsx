import { render } from '../../test/render';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import {
  blankVariant,
  validateVariantInput,
  type Taxonomy,
} from '../../lib/catalog-api';
import { BarcodeScanner } from './BarcodeScanner';
import { VariantEditor } from './ProductForm';
import { ImportPage } from './ImportPage';
import { LabelsPage } from './LabelsPage';
import { TaxonomyPage } from './TaxonomyPage';
import { ProductDetailsPage, ProductEditorPage, ProductsPage } from './ProductPages';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  refresh: vi.fn(),
  upload: vi.fn(),
  can: vi.fn(),
  query: vi.fn(),
  units: vi.fn(),
  listings: vi.fn(),
  listingsRefresh: vi.fn(),
  context: vi.fn(),
  organizationRequest: vi.fn(),
}));
vi.mock('../../lib/organization-api', async (original) => ({
  ...(await original<typeof import('../../lib/organization-api')>()),
  organizationRequest: mocks.organizationRequest,
}));
vi.mock('./catalog-hooks', () => ({
  useCatalog: () => ({
    orgID: 'organization-a',
    csrf: 'csrf',
    controller: { current: { signal: new AbortController().signal } },
    tenant: { can: mocks.can, context: mocks.context() },
    request: mocks.request,
    refresh: mocks.refresh,
  }),
  useCatalogQuery: mocks.query,
  useTaxonomyOptions: (kind: string) => ({
    data: kind === 'units' ? mocks.units() : [],
    isPending: false,
  }),
  useStorefrontListings: mocks.listings,
}));
vi.mock('../../lib/catalog-api', async (original) => ({
  ...(await original<typeof import('../../lib/catalog-api')>()),
  uploadCatalog: mocks.upload,
}));
const unit = { id: 'unit-a', name: 'Can', status: 'ACTIVE' } as Taxonomy;
function mount(element: React.ReactNode, path = '/') {
  return render(<MemoryRouter initialEntries={[path]}>{element}</MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  mocks.can.mockReturnValue(true);
  mocks.context.mockReturnValue(undefined);
  mocks.units.mockReturnValue([unit]);
  mocks.refresh.mockResolvedValue(undefined);
  mocks.listingsRefresh.mockResolvedValue(undefined);
  mocks.listings.mockReturnValue({
    data: undefined,
    isPending: false,
    refresh: mocks.listingsRefresh,
  });
  mocks.query.mockReturnValue({
    data: { items: [], total: 0 },
    isPending: false,
  });
});
it('keeps restaurant menu navigation without retired retail tools', () => {
  mount(<ProductsPage />, '/menu');
  for (const path of [
    '/brands',
    '/products/import',
    '/products/labels',
    '/inventory/balances',
  ]) {
    expect(document.querySelector(`a[href="${path}"]`)).not.toBeInTheDocument();
  }
  expect(
    document.querySelector('a[href="/restaurant/recipes"]'),
  ).not.toBeInTheDocument();
  expect(
    document.querySelector('a[href="/restaurant/quick-stock"]'),
  ).not.toBeInTheDocument();
});
it('submits and clears the menu search without a status filter', () => {
  mount(<ProductsPage />, '/menu?search=ข้าว');

  const search = screen.getByRole('searchbox', { name: 'ค้นหาชื่อเมนู' });
  expect(search).toHaveValue('ข้าว');
  expect(screen.queryByLabelText('กรองหมวดหมู่')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('กรองสถานะ')).toBeNull();
  fireEvent.change(search, { target: { value: '  ผัดกุ้ง  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหา' }));

  const requestParams = () =>
    new URL(mocks.query.mock.lastCall?.[0], 'http://example.test').searchParams;
  expect(requestParams().get('search')).toBe('ผัดกุ้ง');
  expect(requestParams().has('status')).toBe(false);
  expect(search).toHaveValue('ผัดกุ้ง');

  fireEvent.click(screen.getByRole('button', { name: 'ล้างคำค้น' }));
  expect(requestParams().get('search')).toBe('');
  expect(search).toHaveFocus();
});
it('keeps management-only recipe and ingredient shortcuts out of staff catalog pages', () => {
  mount(<ProductsPage />, '/work/products');
  expect(
    document.querySelector('a[href="/restaurant/recipes"]'),
  ).not.toBeInTheDocument();
  expect(
    document.querySelector('a[href="/restaurant/quick-stock"]'),
  ).not.toBeInTheDocument();
});
it('removes brand and barcode merchandising controls from restaurant menu management', () => {
  mount(<ProductsPage />, '/menu');
  expect(screen.queryByLabelText('กรองแบรนด์')).not.toBeInTheDocument();
  expect(screen.queryByText('แบรนด์')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('columnheader', { name: /บาร์โค้ด|แบรนด์/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('heading', { level: 1, name: 'เมนูอาหาร' }),
  ).toBeVisible();
});
it('does not require retail brands when editing restaurant menu data', () => {
  mount(<ProductEditorPage />);
  expect(screen.queryByLabelText('แบรนด์สินค้า')).not.toBeInTheDocument();
});
it('creates a menu item without loading or submitting a unit', async () => {
  mocks.request.mockResolvedValueOnce({ id: 'new-product' });
  mount(<ProductEditorPage />);

  expect(screen.queryByLabelText('หน่วยนับของตัวเลือกสินค้า')).toBeNull();
  const form = screen.getByRole('button', { name: 'บันทึกเมนู' }).closest('form')!;
  fireEvent.change(screen.getByLabelText('ชื่ออาหาร'), { target: { value: 'ข้าว' } });
  fireEvent.change(screen.getByLabelText(/ราคาขาย/), { target: { value: '35.00' } });
  fireEvent.submit(form);

  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/products',
      'POST',
      expect.objectContaining({
        status: 'ACTIVE',
        variants: [expect.objectContaining({
          sku: expect.stringMatching(/^MENU-[A-F0-9]{32}$/),
          unit_id: undefined,
          status: 'ACTIVE',
          selling_price: '35.00',
        })],
      }),
    ),
  );
  expect(mocks.units).not.toHaveBeenCalled();
});
it('omits the ingredient shortcut without stock read permission', () => {
  mocks.can.mockImplementation(
    (permission: string) => permission !== 'inventory.read',
  );
  mount(<ProductsPage />, '/menu');
  expect(
    document.querySelector('a[href="/restaurant/quick-stock"]'),
  ).not.toBeInTheDocument();
});
it.each(['-1', '0.001', '1e2', 'NaN', '01', '10000000000000000'])(
  'rejects non-exact cost price %s',
  (cost_price) => {
    expect(
      validateVariantInput({
        ...blankVariant,
        sku: 'CAN',
        unit_id: unit.id,
        selling_price: '18.00',
        cost_price,
      }),
    ).not.toBe('');
  },
);
it('allows exact maximum prices, normalized SKU and bounded attributes', () => {
  expect(
    validateVariantInput({
      ...blankVariant,
      sku: ' coke-325 ',
      unit_id: unit.id,
      cost_price: '0.00',
      selling_price: '9999999999999999.99',
      attributes: { size: '325ml' },
    }),
  ).toBe('');
});
it('blocks zero selling price and incomplete attributes before a variant request', async () => {
  mount(<VariantEditor productID="product-a" />);
  fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'CAN' } });
  fireEvent.change(screen.getByLabelText('ราคาขาย'), {
    target: { value: '0.00' },
  });
  fireEvent.submit(
    screen
      .getByRole('button', { name: 'บันทึกตัวเลือกสินค้า' })
      .closest('form')!,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('ราคาขายต้องมากกว่า 0');
  expect(mocks.request).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('ราคาขาย'), {
    target: { value: '18.00' },
  });
  fireEvent.change(screen.getByLabelText('คุณลักษณะของตัวเลือกสินค้า'), {
    target: { value: 'size=' },
  });
  fireEvent.submit(
    screen
      .getByRole('button', { name: 'บันทึกตัวเลือกสินค้า' })
      .closest('form')!,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('key=value');
  expect(mocks.request).not.toHaveBeenCalled();
});

it('displays selected file details and allows clearing the file', () => {
  mount(<ImportPage />);
  const input = screen.getByLabelText('ไฟล์สินค้า');
  fireEvent.change(input, {
    target: {
      files: [
        new File(['sku\nCAN'], 'products.xlsx', {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      ],
    },
  });
  expect(screen.getByText('products.xlsx')).toBeVisible();
  expect(screen.getByText(/พร้อมตรวจสอบ/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'ยกเลิกไฟล์' }));
  expect(screen.queryByText('products.xlsx')).toBeNull();
});

it('renders back / return link pointing to products list in LabelsPage', () => {
  mount(<LabelsPage />);
  const backLinks = screen.getAllByRole('link', {
    name: /ย้อนกลับ \/ กลับรายการ/,
  });
  expect(backLinks.length).toBe(1);
  expect(backLinks[0]).toBeVisible();
  expect(backLinks[0]).toHaveAttribute('href', '/menu');
});

it('renders organized sections for product selection and print settings in LabelsPage', () => {
  mount(<LabelsPage />);
  expect(
    screen.getByRole('heading', { name: 'เลือกสินค้าและบาร์โค้ด' }),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'ขนาดฉลากและการพิมพ์' }),
  ).toBeVisible();
  expect(screen.getByLabelText('ค้นหาสินค้าสำหรับฉลาก')).toBeVisible();
  expect(screen.getByLabelText('สินค้าสำหรับฉลาก')).toBeVisible();
  expect(screen.getByLabelText('ตัวเลือกสินค้าสำหรับฉลาก')).toBeVisible();
  expect(screen.getByLabelText('บาร์โค้ดสำหรับฉลาก')).toBeVisible();
  expect(screen.getByLabelText('ความกว้าง (mm)')).toBeVisible();
  expect(screen.getByLabelText('ความสูง (mm)')).toBeVisible();
  expect(screen.getByLabelText('จำนวนฉลาก')).toBeVisible();
  expect(
    screen.getByRole('button', { name: /เปิด Print Preview \/ พิมพ์/ }),
  ).toBeVisible();
});

it('renders back / return link pointing to products list in ImportPage', () => {
  mount(<ImportPage />);
  const backLink = screen.getByRole('link', { name: /ย้อนกลับ \/ กลับรายการ/ });
  expect(backLink).toBeVisible();
  expect(backLink).toHaveAttribute('href', '/menu');
  expect(backLink).toHaveClass('button', 'button-secondary');
});

it('renders back / return link pointing to products list in ProductEditorPage', () => {
  mount(<ProductEditorPage />);
  const backLink = screen.getByRole('link', { name: /ย้อนกลับ \/ กลับรายการ/ });
  expect(backLink).toBeVisible();
  expect(backLink).toHaveAttribute('href', '/menu');
  expect(backLink).toHaveClass('button', 'button-secondary');
});

it('creates a saleable variant with string prices and refreshes only after success', async () => {
  mocks.request.mockResolvedValue({});
  mount(<VariantEditor productID="product-a" />);
  fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'CAN' } });
  fireEvent.change(screen.getByLabelText('ราคาขาย'), {
    target: { value: '18.00' },
  });
  fireEvent.submit(
    screen
      .getByRole('button', { name: 'บันทึกตัวเลือกสินค้า' })
      .closest('form')!,
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'บันทึกตัวเลือกสินค้าแล้ว',
  );
  expect(mocks.request).toHaveBeenCalledWith(
    '/products/product-a/variants',
    'POST',
    expect.objectContaining({
      selling_price: '18.00',
      cost_price: '0.00',
      unit_id: undefined,
    }),
  );
  expect(mocks.refresh).toHaveBeenCalledOnce();
});
it('uses menu labels and does not ask for two statuses when creating a menu item', () => {
  mount(<ProductEditorPage />);
  expect(screen.getByRole('heading', { name: 'เพิ่มอาหาร' })).toBeVisible();
  expect(screen.getByLabelText('ชื่ออาหาร')).toBeVisible();
  expect(screen.getByRole('button', { name: 'บันทึกเมนู' })).toBeVisible();
  expect(screen.queryByLabelText('SKU')).toBeNull();
  expect(screen.queryByRole('combobox', { name: /สถานะ/ })).toBeNull();
});
it('validates the default variant on the create-product page', () => {
  mount(<ProductEditorPage />);
  fireEvent.submit(
    screen.getByRole('button', { name: 'บันทึกเมนู' }).closest('form')!,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('ราคาขาย');
  expect(mocks.request).not.toHaveBeenCalled();
});
it('adds food from the list dialog without leaving the current search', async () => {
  mocks.request.mockReset().mockResolvedValueOnce({ id: 'new-product' });
  mount(<ProductsPage />, '/menu?search=ข้าว');
  const trigger = screen.getByRole('button', { name: 'เพิ่มอาหาร' });
  fireEvent.click(trigger);
  let dialog = screen.getByRole('dialog', { name: 'เพิ่มอาหาร' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'ยกเลิก' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mocks.request).not.toHaveBeenCalled();
  expect(trigger).toHaveFocus();

  fireEvent.click(trigger);
  dialog = screen.getByRole('dialog', { name: 'เพิ่มอาหาร' });
  fireEvent.change(within(dialog).getByLabelText('ชื่ออาหาร'), {
    target: { value: 'ข้าวผัด' },
  });
  fireEvent.change(within(dialog).getByLabelText(/ราคาขาย/), {
    target: { value: '35.00' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'บันทึกเมนู' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.request).toHaveBeenCalledWith(
    '/products',
    'POST',
    expect.objectContaining({ name: 'ข้าวผัด' }),
  );
  expect(mocks.refresh).toHaveBeenCalledOnce();
  expect(screen.getByRole('searchbox')).toHaveValue('ข้าว');
  expect(trigger).toHaveFocus();
});
it('saves food and extras from one dialog and retries extras without recreating food', async () => {
  mocks.context.mockReturnValue({
    organization: { business_type: 'RESTAURANT' },
    membership: { role: 'OWNER' },
  });
  mocks.request.mockReset().mockResolvedValueOnce({
    id: 'new-product',
    variants: [{ id: 'new-variant' }],
  });
  mocks.organizationRequest.mockReset()
    .mockResolvedValueOnce({ revision: 4 })
    .mockRejectedValueOnce(new Error('Connection interrupted'))
    .mockResolvedValueOnce({ revision: 5 });
  mount(<ProductsPage />, '/menu');
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มอาหาร' }));
  const form = within(screen.getByRole('dialog'));
  expect(form.queryByRole('button', { name: 'บันทึกและเพิ่มท็อปปิ้ง' })).toBeNull();
  fireEvent.change(form.getByLabelText('ชื่ออาหาร'), { target: { value: 'ข้าวผัด' } });
  fireEvent.change(form.getByLabelText(/ราคาขาย/), { target: { value: '35.00' } });
  fireEvent.click(form.getByRole('button', { name: 'เพิ่มรายการพิเศษ' }));
  fireEvent.change(form.getByLabelText('ชื่อของเพิ่ม'), { target: { value: 'ไข่ดาว' } });
  const save = form.getByRole('button', { name: 'บันทึกเมนู' });
  fireEvent.click(save);
  expect(await form.findByRole('alert')).toHaveTextContent('สร้างเมนูแล้ว');
  fireEvent.click(save);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.request).toHaveBeenCalledOnce();
  const path = '/organizations/organization-a/restaurant/menu/new-variant/modifiers';
  expect(mocks.organizationRequest).toHaveBeenNthCalledWith(2, path, expect.objectContaining({
    method: 'PUT',
    body: { revision: 4, groups: [expect.objectContaining({
      options: [{ label: 'ไข่ดาว', extra_price: '0.00', saleable: true }],
    })] },
  }));
  expect(mocks.organizationRequest.mock.calls[2][1].key).toBe(
    mocks.organizationRequest.mock.calls[1][1].key,
  );
});
it('shows an empty list and hides mutation actions for read-only roles', () => {
  mocks.can.mockReturnValue(false);
  mount(<ProductsPage />);
  expect(screen.getByText('ไม่พบสินค้า')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'เพิ่มอาหาร' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'นำเข้าสินค้า' })).toBeNull();
});
const menuItem = {
  id: 'product-a',
  name: 'ข้าวผัด',
  description: '',
  category_id: null,
  brand_id: null,
  status: 'ACTIVE',
  revision: 3,
  variants: [
    { id: 'variant-a', name: 'ปกติ', selling_price: '50.00', currency: 'THB' },
  ],
};
it('loads the saved revision of the product photo and falls back if it fails', () => {
  mocks.query.mockReturnValue({
    data: { ...menuItem, revision: 4, has_menu_image: true },
    isPending: false,
  });
  mount(
    <Routes>
      <Route path="/menu/:id" element={<ProductDetailsPage />} />
    </Routes>,
    '/menu/product-a',
  );
  const photo = screen.getByRole('img', { name: menuItem.name });
  expect(photo).toHaveAttribute(
    'src',
    '/api/v1/organizations/organization-a/products/product-a/image?revision=4',
  );
  fireEvent.error(photo);
  expect(screen.queryByRole('img', { name: menuItem.name })).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: menuItem.name })).toBeVisible();
});
it('sends a replacement photo when saving an existing menu item', async () => {
  const product = { ...menuItem, variants: [], has_menu_image: true };
  mocks.query.mockReturnValue({ data: product, isPending: false });
  mocks.request.mockReset().mockResolvedValueOnce({ ...product, revision: 4 });
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({
    width: 10, height: 10, close,
  }));
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
  canvas.mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    .mockReturnValue('data:image/jpeg;base64,cGhvdG8=');
  try {
    mount(
      <Routes>
        <Route path="/menu/:id/edit" element={<ProductEditorPage edit />} />
      </Routes>,
      '/menu/product-a/edit',
    );
    const preview = () => screen.getByRole('img', { name: 'ตัวอย่างรูปอาหาร' });
    expect(preview()).toHaveAttribute('src', expect.stringContaining('/products/product-a/image'));
    fireEvent.change(screen.getByLabelText('เลือกรูปอาหาร'), {
      target: { files: [new File(['photo'], 'food.webp', { type: 'image/webp' })] },
    });
    await waitFor(() => expect(preview()).toHaveAttribute('src', 'data:image/jpeg;base64,cGhvdG8='));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกสินค้า' }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith(
      '/products/product-a',
      'PATCH',
      expect.objectContaining({ revision: 3, menu_image: 'cGhvdG8=' }),
    ));
    await waitFor(() => expect(preview()).toHaveAttribute('src', expect.stringContaining('revision=4')));
  } finally {
    encode.mockRestore();
    canvas.mockRestore();
    vi.unstubAllGlobals();
  }
});
const listing = {
  variant_id: 'variant-a',
  product_name: 'ข้าวผัด',
  variant_name: 'ปกติ',
  sku: 'RICE',
  unit: 'จาน',
  unit_type: 'COUNT',
  unit_price: '50.00',
  available: null,
  stock_policy: 'MENU_ONLY',
  saleable: true,
  published: false,
  is_sold_out: false,
};
function withMenu(item = listing, terminal = 'terminal') {
  mocks.query.mockReturnValue({
    data: { items: [menuItem], total: 1, page: 1, page_size: 20 },
    isPending: false,
  });
  mocks.listings.mockReturnValue({
    data: {
      settings: { terminal_id: terminal, revision: 2 },
      items: { [item.variant_id]: item },
    },
    isPending: false,
    refresh: mocks.listingsRefresh,
  });
}
it('keeps the published-products shortcut off menu pages', () => {
  mount(<ProductsPage />, '/menu');
  expect(
    document.querySelector('a[href="/settings/storefront"]'),
  ).not.toBeInTheDocument();
  expect(screen.queryByText('สินค้าที่เผยแพร่')).toBeNull();
});
it('publishes a menu item to the online storefront from its row', async () => {
  withMenu();
  mocks.request.mockResolvedValueOnce({ ...listing, published: true });
  mount(<ProductsPage />, '/menu');

  expect(screen.queryByRole('columnheader', { name: 'สถานะ' })).toBeNull();
  expect(screen.queryByText('ยังไม่เผยแพร่')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'เปิดเมนู ข้าวผัด' }));

  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/storefront/products/variant-a',
      'PUT',
      { published: true, is_sold_out: false, revision: 2 },
    ),
  );
  await waitFor(() => expect(mocks.listingsRefresh).toHaveBeenCalled());
});
it('unpublishes a published menu item and keeps its sold-out flag', async () => {
  withMenu({ ...listing, published: true, is_sold_out: true });
  mocks.request.mockResolvedValueOnce({});
  mount(<ProductsPage />, '/menu');

  fireEvent.click(screen.getByRole('button', { name: 'ปิดเมนู ข้าวผัด' }));

  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/storefront/products/variant-a',
      'PUT',
      { published: false, is_sold_out: true, revision: 2 },
    ),
  );
});
it('shows a publish failure without hiding the menu', async () => {
  withMenu();
  mocks.request.mockRejectedValueOnce(new Error('ข้อมูลหน้าร้านเปลี่ยนแล้ว'));
  mount(<ProductsPage />, '/menu');
  fireEvent.click(screen.getByRole('button', { name: 'เปิดเมนู ข้าวผัด' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'ข้อมูลหน้าร้านเปลี่ยนแล้ว',
  );
  expect(screen.getByText('ข้าวผัด')).toBeVisible();
});
it('does not offer publishing for a menu item that cannot be sold', () => {
  withMenu({ ...listing, saleable: false });
  mount(<ProductsPage />, '/menu');
  expect(
    screen.getByRole('button', { name: 'เปิดเมนู ข้าวผัด' }),
  ).toBeDisabled();
});
it('explains that publishing needs a storefront terminal', () => {
  withMenu(listing, '');
  mount(<ProductsPage />, '/menu');
  expect(
    screen.queryByRole('button', { name: 'เปิดเมนู ข้าวผัด' }),
  ).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(
    'เลือกเครื่องขายของหน้าร้านออนไลน์ก่อน',
  );
});
it('hides storefront publishing without storefront permission', () => {
  withMenu();
  mocks.can.mockImplementation(
    (permission: string) => permission !== 'storefront.manage',
  );
  mount(<ProductsPage />, '/menu');
  expect(
    screen.queryByRole('columnheader', { name: 'หน้าร้านออนไลน์' }),
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: /เปิดเมนู|ปิดเมนู/ }),
  ).toBeNull();
});
it('hides taxonomy management for a role without its specific permission', () => {
  mocks.can.mockReturnValue(false);
  mount(<TaxonomyPage kind="categories" />);
  expect(screen.queryByRole('button', { name: 'เพิ่มหมวดหมู่' })).toBeNull();
});
it('creates a category from a dialog and returns focus to the add button', async () => {
  mocks.request.mockReset().mockResolvedValueOnce({});
  mount(<TaxonomyPage kind="categories" />);
  const trigger = screen.getByRole('button', { name: 'เพิ่มหมวดหมู่' });
  expect(screen.queryByRole('textbox', { name: 'ชื่อหมวดหมู่' })).toBeNull();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'เพิ่มหมวดหมู่' });
  const name = within(dialog).getByRole('textbox', { name: 'ชื่อหมวดหมู่' });
  fireEvent.change(name, { target: { value: 'ของหวาน' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'บันทึกหมวดหมู่' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.request).toHaveBeenCalledWith('/categories', 'POST', {
    name: 'ของหวาน',
    description: '',
    status: 'ACTIVE',
    revision: 0,
    parent_id: null,
  });
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  expect(within(screen.getByRole('dialog')).getByRole('textbox', {
    name: 'ชื่อหมวดหมู่',
  })).toHaveValue('');
});
it('edits a category in a dialog and keeps changes available after a save failure', async () => {
  const category = {
    id: 'category-a',
    name: 'นมและผลิตภัณฑ์นม (ตัวอย่าง)',
    description: 'รายละเอียดเดิม',
    status: 'ACTIVE',
    revision: 3,
    parent_id: null,
  };
  mocks.query.mockReturnValue({
    data: { items: [category], total: 1, page: 1, page_size: 20 },
  });
  mocks.request.mockReset()
    .mockRejectedValueOnce(new Error('บันทึกไม่สำเร็จ'))
    .mockResolvedValueOnce(category);

  mount(<TaxonomyPage kind="categories" />);
  const trigger = screen.getByRole('button', {
    name: `แก้ไข ${category.name}`,
  });
  fireEvent.click(trigger);
  const edit = within(
    screen.getByRole('dialog', { name: `แก้ไข ${category.name}` }),
  );
  const name = edit.getByRole('textbox', { name: 'ชื่อหมวดหมู่' });
  expect(name).toHaveValue(category.name);
  fireEvent.change(name, { target: { value: 'ผลิตภัณฑ์นม' } });
  const save = edit.getByRole('button', { name: 'บันทึกหมวดหมู่' });
  fireEvent.click(save);
  expect(save).toBeDisabled();
  expect(await edit.findByRole('alert')).toHaveTextContent('บันทึกไม่สำเร็จ');
  expect(name).toHaveValue('ผลิตภัณฑ์นม');

  fireEvent.click(save);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mocks.request).toHaveBeenLastCalledWith(
    '/categories/category-a',
    'PATCH',
    {
      name: 'ผลิตภัณฑ์นม',
      description: category.description,
      status: category.status,
      revision: category.revision,
      parent_id: null,
    },
  );
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(trigger).toHaveFocus();

  fireEvent.click(trigger);
  fireEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', {
      name: 'ยกเลิกการแก้ไข',
    }),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mocks.request).toHaveBeenCalledTimes(2);
});
it.each(['categories', 'units'] as const)(
  'uses one status filter and preserves the search in %s',
  (kind) => {
    mount(<TaxonomyPage kind={kind} />);
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'รายการ' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'กรองสถานะ' }), {
      target: { value: 'ARCHIVED' },
    });
    const params = new URL(
      mocks.query.mock.lastCall?.[0],
      'http://example.test',
    ).searchParams;
    expect(params.get('status')).toBe('ARCHIVED');
    expect(params.get('search')).toBe('รายการ');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  },
);
it('shows unknown barcode actions without fabricating a product', async () => {
  mocks.request.mockRejectedValue(new ApiError(404, 'Not found'));
  mount(<BarcodeScanner />);
  fireEvent.change(screen.getByLabelText('บาร์โค้ด'), {
    target: { value: '00123' },
  });
  fireEvent.submit(
    screen.getByRole('button', { name: 'ค้นหาบาร์โค้ด' }).closest('form')!,
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'ไม่พบบาร์โค้ดในองค์กรนี้',
  );
  expect(screen.getByRole('link', { name: 'สร้างสินค้าใหม่' })).toHaveAttribute(
    'href',
    '/menu/new?barcode=00123',
  );
  expect(screen.getByLabelText('บาร์โค้ด')).toHaveFocus();
});
it('deduplicates in-flight Enter scans and uses a read-only lookup', async () => {
  let finish!: (value: unknown) => void;
  mocks.request.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  mount(<BarcodeScanner />);
  fireEvent.change(screen.getByLabelText('บาร์โค้ด'), {
    target: { value: '036000291452' },
  });
  const form = screen
    .getByRole('button', { name: 'ค้นหาบาร์โค้ด' })
    .closest('form')!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(mocks.request).toHaveBeenCalledOnce();
  expect(mocks.request).toHaveBeenCalledWith(
    '/barcodes/lookup?code=036000291452',
  );
  finish({
    product: {
      id: 'product-a',
      name: 'Coke',
      variants: [{ id: 'variant-a', sku: 'CAN' }],
    },
    variant_id: 'variant-a',
    saleable: true,
  });
  await screen.findByRole('status');
});
it('blocks confirmation of an invalid import and shows row-level errors', async () => {
  mocks.upload.mockResolvedValue({
    id: 'job-a',
    status: 'PREVIEW',
    headers: ['sku'],
    total: 1,
    valid: 0,
    invalid: 1,
    duplicates: 0,
    new_products: 1,
    rows: [
      {
        line: 2,
        product_name: 'Coke',
        sku: 'CAN',
        barcode: '',
        existing_id: '',
        errors: ['Unknown unit'],
      },
    ],
    result: null,
  });
  mount(<ImportPage />);
  fireEvent.change(screen.getByLabelText('ไฟล์สินค้า'), {
    target: {
      files: [new File(['sku\nCAN'], 'catalog.csv', { type: 'text/csv' })],
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'ตรวจและแสดง Preview' }));
  expect(await screen.findByText('Unknown unit')).toBeVisible();
  expect(screen.getByRole('button', { name: 'ยืนยันนำเข้า' })).toBeDisabled();
  await waitFor(() =>
    expect(mocks.upload).toHaveBeenCalledWith(
      'organization-a',
      expect.any(File),
      {},
      'csrf',
      expect.any(AbortSignal),
    ),
  );
  expect(mocks.request).not.toHaveBeenCalled();
});
