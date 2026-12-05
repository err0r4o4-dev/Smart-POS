import { render } from '../../test/render';
import { fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LandingPage } from './LandingPage';

const mocks = vi.hoisted(() => ({ status: 'anonymous' }));
const fetchMock = vi.fn();
const mockSession = {
  user: {
    id: 'test-customer',
    display_name: 'Test Customer',
    email_verified: true,
  },
};
const shops = [
  {
    slug: 'krapao',
    name: 'ครัวกะเพรา',
    accepting_orders: true,
    category_codes: ['noodles'],
  },
  {
    slug: 'tea',
    name: 'ร้านชาริมคลอง',
    accepting_orders: false,
    category_codes: ['drinks'],
  },
];
vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: {
      status: mocks.status,
      session: mocks.status === 'authenticated' ? mockSession : null,
    },
    refresh: vi.fn(),
  }),
  useOptionalAuth: () => ({
    state: {
      status: mocks.status,
      session: mocks.status === 'authenticated' ? mockSession : null,
    },
    signOut: vi.fn(),
  }),
}));

function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname + location.search}</p>;
}

function renderLanding() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/shop" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.status = 'anonymous';
  localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({ data: shops }),
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

it('shows a directory rating, distinguishes zero reviews, and omits unavailable scores', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      data: [
        {
          ...shops[0],
          average_rating: 4.8,
          review_count: 126,
          delivery_enabled: true,
        },
        { ...shops[1], average_rating: null, review_count: 0 },
        { ...shops[1], name: 'ร้านไม่มีข้อมูลคะแนน', slug: 'unavailable' },
      ],
    }),
  });
  renderLanding();
  const cards = within(
    await screen.findByRole('list', { name: 'ร้านแนะนำ' }),
  ).getAllByRole('article');
  expect(within(cards[0]).getByText('4.8 / 5')).toBeVisible();
  expect(within(cards[0]).getByText('126 รีวิว')).toBeVisible();
  expect(within(cards[0]).getByText('มีจัดส่ง')).toBeVisible();
  expect(within(cards[1]).getByText('ยังไม่มีรีวิว')).toBeVisible();
  expect(within(cards[2]).queryByText(/รีวิว|\/ 5/)).not.toBeInTheDocument();
});

it('enriches a known pilot store with categories and keeps the unrated state on the home page', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      data: [
        {
          slug: 'market-sen-soi-ha',
          name: 'เส้นซอยห้า',
          accepting_orders: true,
          category_codes: ['noodles'],
          average_rating: null,
          review_count: 0,
        },
      ],
    }),
  });
  renderLanding();
  const card = within(
    await screen.findByRole('article', { name: 'เส้นซอยห้า' }),
  );
  expect(card.getByText('ยังไม่มีรีวิว')).toBeVisible();
  expect(card.getByText('ก๋วยเตี๋ยว · อาหารทานเล่น')).toBeVisible();
});

it('links directly to sign-in and keeps the full directory link outside the hero', () => {
  renderLanding();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    'ค้นหาร้านอาหารในชุมชนของคุณ',
  );
  const banner = within(screen.getByRole('banner'));
  const nav = within(banner.getByRole('navigation', { name: 'เมนูหน้าแรก' }));
  expect(nav.getByRole('link', { name: 'หน้าแรก' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(nav.getByRole('link', { name: 'ค้นหาร้าน' })).toHaveAttribute(
    'href',
    '/shop',
  );
  expect(
    within(screen.getByRole('banner')).getByRole('link', {
      name: 'เข้าสู่ระบบ',
    }),
  ).toHaveAttribute('href', '/login');
  expect(nav.queryByRole('link', { name: 'สำหรับร้านค้า' })).toBeNull();
  const merchant = within(
    screen.getByRole('region', { name: 'มีร้านอาหารเป็นของตัวเอง?' }),
  );
  expect(merchant.getByRole('link', { name: 'เริ่มร้านค้า' })).toHaveAttribute(
    'href',
    '/login',
  );
  const hero = within(
    screen.getByRole('region', { name: 'ค้นหาร้านอาหารในชุมชนของคุณ' }),
  );
  expect(hero.queryByRole('link', { name: 'ดูร้านทั้งหมด' })).toBeNull();
  const categories = within(
    screen.getByRole('region', { name: 'ประเภทอาหาร' }),
  );
  expect(
    categories.getByRole('link', { name: 'ดูร้านทั้งหมด' }),
  ).toHaveAttribute('href', '/shop');
  expect(banner.getByRole('button', { name: 'English' })).toBeVisible();
  expect(
    nav.queryByRole('link', { name: 'ตะกร้าสินค้า' }),
  ).not.toBeInTheDocument();
  for (const name of [
    'ประเภทอาหาร',
    'ร้านแนะนำ',
    'สั่งอาหารง่าย ๆ ใน 3 ขั้นตอน',
    'มีร้านอาหารเป็นของตัวเอง?',
  ])
    expect(screen.getByRole('heading', { name })).toBeVisible();
  expect(document.querySelector('#landing-main')).toHaveAttribute(
    'tabindex',
    '-1',
  );
});

it('opens published restaurants and keeps favorites after returning to the home page', async () => {
  const home = renderLanding();
  const list = await screen.findByRole('list', {
    name: 'ร้านแนะนำ',
  });
  expect(
    within(list).getByRole('link', { name: 'ครัวกะเพรา' }),
  ).toHaveAttribute('href', '/shop/krapao');
  expect(
    within(list).getByRole('link', { name: 'ร้านชาริมคลอง' }),
  ).toBeVisible();
  const name = 'บันทึก ครัวกะเพรา เป็นร้านโปรด';
  const favourite = within(list).getByRole('button', { name });
  fireEvent.click(favourite);
  expect(favourite).toHaveAttribute('aria-pressed', 'true');
  home.unmount();
  renderLanding();
  expect(await screen.findByRole('button', { name })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

it('recovers when the published restaurants request fails', async () => {
  fetchMock.mockRejectedValueOnce(new Error('Offline'));
  renderLanding();
  const retry = await screen.findByRole('button', { name: 'ลองอีกครั้ง' });
  fireEvent.click(retry);
  expect(await screen.findByRole('link', { name: 'ครัวกะเพรา' })).toBeVisible();
});

it('includes an orderable store even when it follows four closed stores', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      data: [
        ...['a', 'b', 'c', 'd'].map((slug) => ({
          ...shops[1],
          slug,
          name: `Closed ${slug}`,
        })),
        shops[0],
      ],
    }),
  });
  renderLanding();

  const list = await screen.findByRole('list', { name: 'ร้านแนะนำ' });
  expect(within(list).getAllByRole('link')).toHaveLength(4);
  expect(within(list).getByRole('link', { name: 'ครัวกะเพรา' })).toBeVisible();
});

it('sends hero searches to the shop directory', () => {
  renderLanding();
  fireEvent.change(screen.getByRole('searchbox', { name: 'ค้นหาร้านอาหาร' }), {
    target: { value: ' ข้าวมันไก่ ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'ค้นหา' }));
  expect(screen.getByTestId('location')).toHaveTextContent(
    `/shop?q=${encodeURIComponent('ข้าวมันไก่')}`,
  );
});

it('links directly to the directory and food categories without area browsing', () => {
  renderLanding();
  const categories = within(screen.getByRole('list', { name: 'ประเภทอาหาร' }));
  expect(categories.getAllByRole('listitem', { hidden: true })).toHaveLength(
    13,
  );
  expect(categories.getByText('ซีฟู้ด').closest('a')).toHaveAttribute(
    'href',
    '/shop?category=seafood',
  );
  expect(categories.getByRole('link', { name: 'ก๋วยเตี๋ยว' })).toHaveAttribute(
    'href',
    '/shop?category=noodles',
  );
  expect(
    screen.queryByRole('heading', { name: 'สำรวจร้านตามพื้นที่' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'ดูทุกพื้นที่' }),
  ).not.toBeInTheDocument();
  const footer = within(screen.getByRole('contentinfo'));
  expect(footer.getByRole('link', { name: 'สำรวจร้าน' })).toHaveAttribute(
    'href',
    '/shop',
  );
  expect(
    footer.queryByRole('link', { name: 'พื้นที่' }),
  ).not.toBeInTheDocument();
});

it('provides the reference footer without a duplicate language selector', () => {
  renderLanding();
  const footer = within(screen.getByRole('contentinfo'));
  expect(
    footer.queryByRole('combobox', { name: 'ภาษา' }),
  ).not.toBeInTheDocument();
  expect(
    footer.getByRole('link', { name: 'คำถามที่พบบ่อย (FAQ)' }),
  ).toHaveAttribute('href', '/faq');
  for (const name of [
    'เกี่ยวกับ VELOPOS',
    'เมนูหลัก',
    'สำหรับร้านค้า',
    'ช่วยเหลือ',
    'ติดตามเรา',
  ])
    expect(footer.getByRole('heading', { name })).toBeVisible();
  expect(footer.queryByRole('link', { name: 'นโยบายความเป็นส่วนตัว' })).not.toBeInTheDocument();
  expect(footer.getByRole('link', { name: 'สมัครร้านค้า' })).toHaveAttribute(
    'href',
    '/merchants',
  );
  expect(
    footer.getByRole('link', { name: 'วิธีใช้งานร้านค้า' }),
  ).toHaveAttribute('href', '/merchants#guide');
  expect(
    footer.getByRole('link', { name: 'แพ็กเกจและค่าบริการ' }),
  ).toHaveAttribute('href', '/merchants/pricing');
  expect(footer.getByRole('link', { name: 'หมวดหมู่อาหาร' })).toHaveAttribute(
    'href',
    '#landing-categories',
  );
});

function mockStoreStatus(hasStore: boolean, canCreateStore: boolean) {
  fetchMock.mockImplementation(async (path) => ({
    ok: true,
    json: async () => ({
      data:
        path === '/api/v1/organizations/store-status'
          ? { has_store: hasStore, can_create_store: canCreateStore }
          : shops,
    }),
  }));
}

it('displays the signed-in account and keeps store setup an explicit choice', async () => {
  mocks.status = 'authenticated';
  mockStoreStatus(false, true);
  renderLanding();
  expect(screen.getByRole('button', { name: 'Test Customer' })).toBeVisible();
  expect(
    await screen.findByRole('link', { name: 'เริ่มร้านค้า' }),
  ).toHaveAttribute('href', '/login');
  expect(
    screen.queryByRole('link', { name: /เข้าสู่ระบบ/ }),
  ).not.toBeInTheDocument();
});

it('shows the owner action before the account menu is opened', async () => {
  mocks.status = 'authenticated';
  mockStoreStatus(true, false);
  renderLanding();
  const merchant = within(
    screen.getByRole('region', { name: 'มีร้านอาหารเป็นของตัวเอง?' }),
  );
  expect(
    await merchant.findByRole('link', { name: 'จัดการร้าน' }),
  ).toHaveAttribute('href', '/workspace');
  expect(
    merchant.queryByRole('link', { name: 'เริ่มร้านค้า' }),
  ).not.toBeInTheDocument();
  expect(
    fetchMock.mock.calls.some(([path]) => path === '/api/v1/organizations'),
  ).toBe(false);
});

it('does not offer setup when creation is disabled', async () => {
  mocks.status = 'authenticated';
  mockStoreStatus(false, false);
  renderLanding();
  expect(
    await screen.findByText('ระบบนี้ไม่เปิดให้สร้างร้านเพิ่ม'),
  ).toBeVisible();
  expect(
    screen.queryByRole('link', { name: 'เริ่มร้านค้า' }),
  ).not.toBeInTheDocument();
});

it('keeps session actions disabled while checking authentication', () => {
  mocks.status = 'loading';
  renderLanding();
  const pending = screen.getAllByRole('button', { name: 'กำลังตรวจสอบ…' });
  expect(pending.length).toBeGreaterThan(0);
  for (const action of pending) expect(action).toBeDisabled();
});

it('shows the same four public recommendations in the same order after signing in', async () => {
  const publicShops = [
    shops[1],
    { slug: 'bakery', name: 'ร้านขนม', accepting_orders: false },
    { slug: 'grill', name: 'ร้านปิ้งย่าง', accepting_orders: false },
    { slug: 'cafe', name: 'ร้านกาแฟ', accepting_orders: false },
    shops[0],
  ];
  fetchMock.mockImplementation(async (path) => ({
    ok: true,
    json: async () => ({
      data:
        path === '/api/v1/organizations/store-status'
          ? { has_store: true, can_create_store: false }
          : path === '/api/v1/storefronts/mine'
            ? [{ slug: 'mine', name: 'ร้านของฉัน', accepting_orders: true }]
            : publicShops,
    }),
  }));
  const shopLinks = async () => {
    const list = await screen.findByRole('list', {
      name: /ร้านแนะนำ|ร้านค้าใกล้เคียง|ร้านค้าของคุณ/,
    });
    return within(list)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
  };

  const guest = renderLanding();
  const guestLinks = await shopLinks();
  expect(guestLinks).toEqual([
    '/shop/krapao',
    '/shop/tea',
    '/shop/bakery',
    '/shop/grill',
  ]);
  guest.unmount();

  mocks.status = 'authenticated';
  renderLanding();
  expect(await shopLinks()).toEqual(guestLinks);
  expect(screen.getByRole('heading', { name: 'ร้านแนะนำ' })).toBeVisible();
  expect(
  expect(
    within(screen.getByRole('region', { name: 'ร้านแนะนำ' })).getByRole(
      'link',
      {
        name: 'ดูร้านทั้งหมด',
      },
    ),
  ).toHaveAttribute('href', '/shop');
});

it.each(['anonymous', 'authenticated'])(
  'shows the public empty message when no stores are published (%s)',
  async (status) => {
    mocks.status = status;
    fetchMock.mockImplementation(async (path) => ({
      ok: true,
      json: async () => ({
        data:
          path === '/api/v1/organizations/store-status'
            ? { has_store: false, can_create_store: true }
            : [],
      }),
    }));
    renderLanding();
    const recommendations = within(
      screen.getByRole('region', { name: 'ร้านแนะนำ' }),
    );
    expect(
      await recommendations.findByText('ยังไม่มีร้านที่เปิดเผยแพร่'),
    ).toHaveAttribute('role', 'status');
  },
);
