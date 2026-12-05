import { fireEvent, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render } from '../../test/render';
import { StorefrontLayout } from '../../layouts/StorefrontLayout';
import { StorefrontPage } from './StorefrontPage';

const fetchMock = vi.fn();
const shops = [
  {
    slug: 'yam',
    name: 'yam',
    accepting_orders: true,
    category_codes: ['made-to-order', 'noodles'],
  },
  {
    slug: 'closed',
    name: 'ร้านพัก',
    accepting_orders: false,
    category_codes: ['drinks'],
  },
];

function view(entry = '/shop') {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route element={<StorefrontLayout />}>
            <Route path="/shop" element={<StorefrontPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function typeGroup() {
  return within(screen.getByRole('group', { name: 'หมวดอาหาร' }));
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ data: shops }),
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it('uses the public header and footer without clearing the directory filters', () => {
  view(
    '/shop?q=yam&filter=open&filter=delivery&category=noodles&sort=name&source=test',
  );
  const header = within(screen.getByRole('banner'));
  const navigation = within(
    header.getByRole('navigation', { name: 'เมนูหน้าร้านลูกค้า' }),
  );
  expect(
    navigation.getByRole('link', { name: 'หน้าแรก' }),
  ).toHaveAttribute('href', '/');
  const footer = within(screen.getByRole('contentinfo'));
  expect(footer.getByRole('link', { name: 'หมวดหมู่อาหาร' })).toHaveAttribute(
    'href',
    '/#landing-categories',
  );
  expect(footer.getByRole('link', { name: 'คำถามที่พบบ่อย' })).toHaveAttribute(
    'href',
    '/faq',
  );
  expect(
    header.queryByRole('link', { name: 'พื้นที่' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('combobox', { name: 'เลือกพื้นที่' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('searchbox', { name: 'ค้นหาร้าน' })).toHaveValue(
    'yam',
  );
  expect(screen.getByRole('button', { name: 'ก๋วยเตี๋ยว' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(screen.getByRole('combobox', { name: 'เรียงตาม' })).toHaveValue(
    'name',
  );
});

it('searches real shops from the discovery toolbar', async () => {
  view();
  expect(
    screen.getByRole('heading', {
      level: 1,
      name: 'วันนี้กินอะไรดี?',
    }),
  ).toBeVisible();
  expect(await screen.findByRole('heading', { name: 'yam' })).toBeVisible();
  const search = screen.getByRole('searchbox', { name: 'ค้นหาร้าน' });
  expect(screen.getAllByRole('searchbox')).toHaveLength(1);
  const toolbar = search.closest('.shop-discover-toolbar');
  expect(toolbar).toContainElement(
    screen.getByRole('combobox', { name: 'เรียงตาม' }),
  );
  expect(toolbar).toContainElement(
    screen.getByRole('group', { name: 'รูปแบบรายการร้าน' }),
  );
  fireEvent.change(search, { target: { value: ' YAM ' } });
  expect(
    screen.queryByRole('heading', { name: 'ร้านพัก' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^ค้นหา$/ }));
  expect(search).toHaveValue('YAM');
  expect(screen.getByRole('heading', { name: 'ร้านที่เผยแพร่' })).toHaveFocus();
  fireEvent.change(search, { target: { value: 'missing' } });
  expect(screen.getByText('ไม่พบร้านที่ตรงกับคำค้น')).toBeVisible();
  fireEvent.change(search, { target: { value: '' } });
  expect(screen.getByRole('heading', { name: 'ร้านพัก' })).toBeVisible();
});

it('selects a food category in the mobile sheet and returns focus', async () => {
  const prototype = HTMLDialogElement.prototype;
  const { showModal, close } = prototype;
  prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  prototype.close = function () {
    this.removeAttribute('open');
    fireEvent(this, new Event('close'));
  };
  try {
    view();
    await screen.findByRole('heading', { name: 'yam' });
    const opener = screen.getByRole('button', { name: 'หมวดอาหาร' });
    fireEvent.click(opener);
    const sheet = within(screen.getByRole('dialog', { name: 'หมวดอาหาร' }));
    fireEvent.click(sheet.getByRole('button', { name: 'เครื่องดื่ม' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveAccessibleName('หมวดอาหาร: เครื่องดื่ม');
    expect(opener).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'ร้านพัก' })).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'yam' }),
    ).not.toBeInTheDocument();
  } finally {
    prototype.showModal = showModal;
    prototype.close = close;
  }
});

it('starts from the search and food category given in the home page link', async () => {
  view('/shop?q=ร้าน&category=drinks');
  expect(await screen.findByRole('heading', { name: 'ร้านพัก' })).toBeVisible();
  expect(screen.getByRole('searchbox', { name: 'ค้นหาร้าน' })).toHaveValue(
    'ร้าน',
  );
  expect(
    screen.queryByRole('heading', { name: 'yam' }),
  ).not.toBeInTheDocument();
});

it('links every store, including closed ones, to its storefront', async () => {
  view();
  expect(await screen.findByRole('link', { name: 'yam' })).toHaveAttribute(
    'href',
    '/shop/yam',
  );
  expect(screen.getByRole('link', { name: 'ร้านพัก' })).toHaveAttribute(
    'href',
    '/shop/closed',
  );
  expect(screen.getByText('ปิดรับออเดอร์ชั่วคราว')).toBeVisible();
});

it('restores filters from the URL and clears them when no shop matches', async () => {
  view('/shop?filter=open&q=ร้าน');
  expect(await screen.findByText('ไม่พบร้านที่ตรงกับคำค้น')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'เปิดรับออเดอร์' }),
  ).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'ล้างตัวกรอง' }));
  expect(screen.getByRole('heading', { name: 'ร้านพัก' })).toBeVisible();
  expect(screen.getByRole('searchbox', { name: 'ค้นหาร้าน' })).toHaveValue(
    'ร้าน',
  );
});

it('lists stores with a cart action when opened from the cart link', async () => {
  view('/shop?view=cart');
  expect(
    screen.getByRole('heading', { level: 1, name: 'ตะกร้าสินค้า' }),
  ).toBeVisible();
  await screen.findByRole('heading', { name: 'yam' });
  expect(
    screen.getAllByRole('link', { name: 'เปิดตะกร้า' })[0],
  ).toHaveAttribute('href', '/shop/yam/cart');
});

it('switches directory controls and reference copy to English', async () => {
  view();
  await screen.findByRole('heading', { name: 'yam' });
  fireEvent.click(screen.getAllByRole('button', { name: 'English' })[0]);
  expect(
    screen.getByRole('heading', {
      level: 1,
      name: 'What sounds good today?',
    }),
  ).toBeVisible();
  expect(
    screen.getByRole('searchbox', { name: 'Search stores' }),
  ).toBeVisible();
  expect(screen.getByRole('group', { name: 'Food categories' })).toBeVisible();
  expect(
    screen.getByText(
      'Find a restaurant by name or cuisine, then check its menu and pickup or delivery options.',
    ),
  ).toBeVisible();
});

it('keeps the search available while loading and shows an honest empty state', async () => {
  let resolveDirectory!: (value: unknown) => void;
  fetchMock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveDirectory = resolve;
      }),
  );
  view();
  expect(screen.getByText('กำลังโหลดหน้าร้าน…')).toBeVisible();
  expect(screen.getByRole('searchbox', { name: 'ค้นหาร้าน' })).toBeVisible();
  resolveDirectory({ ok: true, json: async () => ({ data: [] }) });
  expect(
    await screen.findByRole('heading', { name: 'ยังไม่มีร้านที่เปิดเผยแพร่' }),
  ).toBeVisible();
  expect(screen.queryByRole('article')).not.toBeInTheDocument();
});

it('recovers from directory failures without losing the search', async () => {
  fetchMock.mockRejectedValueOnce(new Error('โหลดข้อมูลไม่สำเร็จ'));
  view();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'โหลดข้อมูลไม่สำเร็จ',
  );
  fireEvent.change(screen.getByRole('searchbox', { name: 'ค้นหาร้าน' }), {
    target: { value: 'yam' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'ลองอีกครั้ง' }));
  expect(await screen.findByRole('heading', { name: 'yam' })).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('yam');
  expect(
    screen.queryByRole('heading', { name: 'ร้านพัก' }),
  ).not.toBeInTheDocument();
});

it('filters by saved food category alongside search without treating closed stores as a category', async () => {
  view();
  await screen.findByRole('heading', { name: 'yam' });
  const cafe = typeGroup().getByRole('button', { name: 'เครื่องดื่ม' });
  fireEvent.click(cafe);
  expect(cafe).toHaveAttribute('aria-pressed', 'true');
  expect(
    screen.queryByRole('heading', { name: 'yam' }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'ร้านพัก' })).toBeVisible();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'yam' } });
  expect(screen.getByText('ไม่พบร้านที่ตรงกับคำค้น')).toBeVisible();
  fireEvent.click(typeGroup().getByRole('button', { name: 'ทั้งหมด' }));
  expect(screen.getByRole('heading', { name: 'yam' })).toBeVisible();
  expect(
    typeGroup()
      .getAllByRole('button')
      .map((button) => button.textContent),
  ).not.toContain('ปิดรับออเดอร์ชั่วคราว');
});

it('keeps uncategorized stores in All and ignores old type links', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      data: [
        ...shops,
        { slug: 'unassigned', name: 'yam unassigned', accepting_orders: true },
      ],
    }),
  });
  view('/shop?q=yam&type=cafe');
  expect(
    await screen.findByRole('heading', { name: 'yam unassigned' }),
  ).toBeVisible();
  expect(screen.getByRole('searchbox')).toHaveValue('yam');
  fireEvent.click(typeGroup().getByRole('button', { name: 'ก๋วยเตี๋ยว' }));
  expect(screen.getByRole('heading', { name: /^yam$/ })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'yam unassigned' }),
  ).not.toBeInTheDocument();
});
