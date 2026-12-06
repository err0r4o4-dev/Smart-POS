import { render } from '../../test/render';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { navigation } from '../../app/routes';
import { managementRoles, workspaceHome, type Role } from '../../app/access';
import type { OrganizationContext } from '../../lib/organization-api';
import { RequireSession } from '../../app/ProtectedRoute';
import { OrganizationGate } from '../organization/OrganizationGate';
import { WorkspaceAreaGate } from './WorkspaceRouting';
import { RoleWorkspaceLayout } from '../../layouts/RoleWorkspaceLayout';
import { ManagementHomePage, WorkspaceEntryPage } from './WorkspacePages';
import { posRequest } from '../../lib/pos-api';
import { getRestaurantAvailability } from '../organization/availability-api';

const mocks = vi.hoisted(() => ({
  context: null as OrganizationContext | null,
  storeMode: null as string | null,
  status: 'authenticated',
  loading: false,
  error: '',
  refresh: vi.fn(),
}));
vi.mock('../../lib/pos-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/pos-api')>()),
  posRequest: vi.fn(),
}));
vi.mock('../organization/availability-api', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../organization/availability-api')
  >()),
  getRestaurantAvailability: vi.fn(),
}));
vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: {
      status: mocks.status,
      session:
        mocks.status === 'authenticated'
          ? {
              user: { id: 'user', display_name: 'Test user' },
              csrf_token: 'test-csrf',
            }
          : null,
    },
    refresh: mocks.refresh,
  }),
}));
vi.mock('../organization/setup-api', () => ({
  getSetup: vi.fn(async () => ({ complete: true })),
}));
vi.mock('../../app/OrganizationProvider', () => ({
  OrganizationProvider: ({ children }: { children: ReactNode }) => children,
  useOrganization: () => ({
    context: mocks.context,
    storeMode: mocks.storeMode,
    organizations: mocks.context ? [mocks.context.organization] : [],
    branchID: 'branch',
    loading: mocks.loading,
    error: mocks.error,
    refresh: mocks.refresh,
    select: vi.fn(),
    can: (permission: string) =>
      mocks.context?.permissions.includes(permission) ?? false,
  }),
}));

function selectRole(
  role: string,
  permissions: string[],
  businessType = 'retail',
) {
  mocks.context = {
    organization: {
      id: 'shop',
      name: 'Test shop',
      code: 'TEST',
      business_type: businessType,
      contact_email: '',
      contact_phone: '',
      address: '',
      currency: 'THB',
      status: 'ACTIVE',
    },
    membership: {
      id: 'membership',
      user_id: 'user',
      email: 'user@example.test',
      display_name: 'Test user',
      role: role as Role,
      status: 'ACTIVE',
      branch_ids: ['branch'],
      permissions,
    },
    branches: [
      {
        id: 'branch',
        organization_id: 'shop',
        name: 'Main branch',
        code: 'MAIN',
        address: '',
        phone: '',
        email: '',
        status: 'ACTIVE',
        is_main: true,
      },
    ],
    permissions,
  };
}
function LocationProbe() {
  const location = useLocation();
  return (
    <div aria-label="Location">
      {location.pathname + location.search + location.hash}
    </div>
  );
}
function Harness({ path }: { path: string }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<WorkspaceAreaGate />}>
          <Route element={<RoleWorkspaceLayout />}>
            <Route path="/setup" element={<h1>Setup</h1>} />
            <Route element={<RequireSession />}>
              <Route path="/workspace" element={<WorkspaceEntryPage />} />
              <Route element={<OrganizationGate />}>
                <Route path="/dashboard" element={<ManagementHomePage />} />
              </Route>
              <Route element={<OrganizationGate permission="pos.access" />}>
                <Route path="/pos" element={<h1>POS</h1>} />
              </Route>
              <Route element={<OrganizationGate permission="catalog.read" />}>
                <Route path="/menu/:id" element={<h1>Product details</h1>} />
              </Route>
              <Route element={<OrganizationGate roles={managementRoles} />}>
                <Route
                  path="/settings"
                  element={<h1>Private store settings</h1>}
                />
              </Route>
            </Route>
          </Route>
        </Route>
        <Route path="/403" element={<h1>Forbidden</h1>} />
        <Route path="/login" element={<h1>Sign in</h1>} />
        <Route path="*" element={<h1>Not found</h1>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  );
}
function renderWorkspace(path = '/workspace') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<Harness path={path} />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}
const allPermissions = [
  ...new Set(
    navigation.flatMap((item) => (item.permission ? [item.permission] : [])),
  ),
];

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (
    this: HTMLDialogElement,
  ) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
  mocks.status = 'authenticated';
  mocks.loading = false;
  mocks.error = '';
  mocks.context = null;
  mocks.storeMode = 'multi';
  localStorage.clear();
  vi.clearAllMocks();
  vi.mocked(posRequest).mockImplementation(
    async () =>
      ({
        items: [],
        total: 0,
        page: 1,
        page_size: 100,
      }) as never,
  );
});

it.each<Role>(['OWNER'])(
  'renders the dashboard for %s without shortcut groups or retired links',
  async (role) => {
    selectRole(role, allPermissions);
    expect(workspaceHome(role)).toBe('/dashboard');
    renderWorkspace('/dashboard');
    expect(
      await screen.findByRole('heading', { name: 'สวัสดี, Test shop' }),
    ).toBeVisible();
    expect(
      document.querySelector('[data-workspace="management"]'),
    ).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    expect(
      main.getByRole('link', { name: 'ดูออเดอร์ทั้งหมด' }),
    ).toHaveAttribute('href', '/orders');
    expect(
      main.queryByRole('link', { name: 'สูตรอาหาร' }),
    ).not.toBeInTheDocument();
    expect(
      main.queryByRole('link', { name: 'เพิ่ม / ตรวจนับวัตถุดิบ' }),
    ).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('ค้นหาเมนูหรือสินค้า…')).toBeVisible();
    expect(screen.getByRole('button', { name: 'การแจ้งเตือน' })).toBeVisible();
    expect(screen.queryByText('SAL-28a6e1f3')).not.toBeInTheDocument();
    expect(screen.queryByText('น้ำดื่ม VELO')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'แนวโน้มยอดขาย' }),
    ).not.toBeInTheDocument();
    for (const path of [
      '/purchasing/orders',
      '/purchasing/receipts',
      '/customers',
      '/inventory/balances',
    ]) {
      expect(
        document.querySelector(`a[href="${path}"]`),
      ).not.toBeInTheDocument();
    }
  },
);

it.each([
  'MANAGER',
  'CASHIER',
  'INVENTORY_STAFF',
  'PURCHASING_STAFF',
  'UNKNOWN',
])('denies %s management despite broad permissions', (role) => {
  selectRole(role, allPermissions);
  renderWorkspace();
  expect(screen.getByRole('heading', { name: 'Forbidden' })).toBeVisible();
  expect(
    document.querySelector('[data-workspace="management"]'),
  ).not.toBeInTheDocument();
});

it.each([
  'MANAGER',
  'CASHIER',
  'INVENTORY_STAFF',
  'PURCHASING_STAFF',
  'UNKNOWN',
])('denies management settings on a direct link for %s', (role) => {
  selectRole(role, allPermissions);
  renderWorkspace('/settings');
  expect(screen.getByRole('heading', { name: 'Forbidden' })).toBeVisible();
  expect(screen.queryByText('Private store settings')).not.toBeInTheDocument();
});

it('redirects a signed-in user without a store to setup in multi-store mode', () => {
  renderWorkspace();
  expect(screen.getByRole('heading', { name: 'Setup' })).toBeVisible();
  expect(screen.getByLabelText('Location')).toHaveTextContent('/setup');
});

it.each(['single', null, 'unknown'])(
  'denies workspace entry for a signed-in user without membership when store mode is %s',
  (storeMode) => {
    mocks.storeMode = storeMode;
    renderWorkspace();
    expect(screen.getByRole('heading', { name: 'Forbidden' })).toBeVisible();
    expect(screen.getByLabelText('Location')).toHaveTextContent('/403');
  },
);

it('routes /account to 404 Not found', () => {
  renderWorkspace('/account');
  expect(screen.getByRole('heading', { name: 'Not found' })).toBeVisible();
  expect(screen.getByLabelText('Location')).toHaveTextContent('/account');
});

it('does not render privileged menus while role context loads', () => {
  selectRole('OWNER', allPermissions);
  mocks.loading = true;
  renderWorkspace();
  expect(screen.getByRole('status')).toHaveTextContent(
    'กำลังตรวจสอบพื้นที่จัดการร้าน',
  );
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
});

it('stays on workspace while a multi-store account without context loads', () => {
  mocks.loading = true;
  renderWorkspace();
  expect(screen.getByRole('status')).toHaveTextContent(
    'กำลังตรวจสอบพื้นที่จัดการร้าน',
  );
  expect(screen.getByLabelText('Location')).toHaveTextContent('/workspace');
});

it('shows a context failure instead of pretending a role is available', () => {
  mocks.error = 'Context unavailable';
  renderWorkspace();
  expect(screen.getByRole('alert')).toHaveTextContent('Context unavailable');
  expect(screen.getByLabelText('Location')).toHaveTextContent('/workspace');
  expect(
    document.querySelector('[data-workspace="management"]'),
  ).not.toBeInTheDocument();
});

it('denies access when owner membership changes to cashier', async () => {
  selectRole('OWNER', allPermissions);
  const view = renderWorkspace('/dashboard');
  expect(
    await screen.findByRole('heading', { name: 'สวัสดี, Test shop' }),
  ).toBeVisible();
  selectRole('CASHIER', allPermissions);
  view.rerender(<Harness path="/dashboard" />);
  expect(screen.getByRole('heading', { name: 'Forbidden' })).toBeVisible();
});

it('renders an owner menu path with query and hash intact', async () => {
  selectRole('OWNER', ['catalog.read']);
  renderWorkspace('/menu/item-1?search=abc#details');
  expect(
    await screen.findByRole('heading', { name: 'Product details' }),
  ).toBeVisible();
  expect(screen.getByLabelText('Location')).toHaveTextContent(
    '/menu/item-1?search=abc#details',
  );
});

it.each([
  'MANAGER',
  'CASHIER',
  'INVENTORY_STAFF',
  'PURCHASING_STAFF',
  'UNKNOWN',
])('denies %s menu paths even with permission', (role) => {
  selectRole(role, allPermissions);
  renderWorkspace('/menu/item-1');
  expect(screen.getByRole('heading', { name: 'Forbidden' })).toBeVisible();
});

it('denies menu paths to a cashier even with catalog permission', () => {
  selectRole('CASHIER', allPermissions);
  renderWorkspace('/menu/item-1');
  expect(screen.getByRole('heading', { name: 'Forbidden' })).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Product details' }),
  ).not.toBeInTheDocument();
});

it('keeps operational permission checks authoritative in management', async () => {
  selectRole('OWNER', []);
  renderWorkspace('/menu/item-1');
  expect(
    await screen.findByRole('heading', { name: 'Forbidden' }),
  ).toBeVisible();
});

it('does not show order or sales data to an owner without the corresponding permissions', async () => {
  selectRole('OWNER', ['catalog.read']);
  renderWorkspace('/dashboard');
  const main = within(await screen.findByRole('main'));
  expect(
    main.queryByRole('link', { name: 'เมนูอาหาร' }),
  ).not.toBeInTheDocument();
  expect(
    main.queryByRole('link', { name: 'สูตรอาหาร' }),
  ).not.toBeInTheDocument();
  expect(
    main.queryByRole('link', { name: 'ออเดอร์และคิว' }),
  ).not.toBeInTheDocument();
  expect(
    main.queryByRole('link', { name: 'เพิ่ม / ตรวจนับวัตถุดิบ' }),
  ).not.toBeInTheDocument();
  expect(
    main.queryByLabelText('วันที่ของรายงานยอดขาย'),
  ).not.toBeInTheDocument();
  expect(posRequest).not.toHaveBeenCalled();
});

it('defaults to all dates and sends Bangkok bounds for a chosen month or year', async () => {
  selectRole('OWNER', ['sales.read']);
  const requested = vi.mocked(posRequest);
  requested.mockImplementation(async (_org, path) => {
    const params = new URL(path, 'http://localhost').searchParams;
    const items = ['2025-12-25', '2026-01-02', '2026-01-26', '2026-02-01']
      .map((date, index) => ({
        id: String(index),
        grand_total: '51.50',
        completed_at: `${date}T02:00:00Z`,
      }))
      .filter(
        ({ completed_at }) =>
          (!params.has('from') ||
            Date.parse(completed_at) >= Date.parse(params.get('from')!)) &&
          (!params.has('to') ||
            Date.parse(completed_at) <= Date.parse(params.get('to')!)),
      );
    return { items, total: items.length, page: 1, page_size: 100 } as never;
  });
  renderWorkspace('/dashboard');
  expect(
    await screen.findByText('฿206.00', { selector: 'strong' }),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'ยอดขายรายปี' }),
  ).toBeVisible();
  expect(
    screen.getByText('2026', { selector: '.dashboard-peak-hour' }),
  ).toBeVisible();
  const yearlyDetails = screen
    .getByText('ดูข้อมูลรายปี')
    .closest('details');
  yearlyDetails?.setAttribute('open', '');
  expect(
    within(screen.getByRole('row', { name: '2025 ฿51.50' })).getByText(
      '฿51.50',
    ),
  ).toBeVisible();
  expect(
    within(screen.getByRole('row', { name: '2026 ฿154.50' })).getByText(
      '฿154.50',
    ),
  ).toBeVisible();
  expect(requested).toHaveBeenCalledWith(
    'shop',
    expect.stringMatching(
      /^\/sales\?branch_id=branch&status=COMPLETED&page_size=100&page=1$/,
    ),
    expect.anything(),
  );

  const period = screen.getByLabelText('ช่วงเวลารายงานยอดขาย');
  fireEvent.change(period, { target: { value: 'month' } });
  fireEvent.change(screen.getByLabelText('ปีของรายงานยอดขาย'), {
    target: { value: '2026' },
  });
  fireEvent.change(screen.getByLabelText('เดือนของรายงานยอดขาย'), {
    target: { value: '01' },
  });
  expect(
    await screen.findByText('฿103.00', { selector: 'strong' }),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'ยอดขายรายวัน' }),
  ).toBeVisible();
  const dailyDetails = screen
    .getByText('ดูข้อมูลรายวัน')
    .closest('details');
  dailyDetails?.setAttribute('open', '');
  expect(within(dailyDetails!).getAllByRole('row')).toHaveLength(32);
  expect(
    within(dailyDetails!).getByRole('row', { name: /2 ม\.ค\. ฿51\.50/ }),
  ).toBeVisible();
  expect(
    within(dailyDetails!).getByRole('row', { name: /26 ม\.ค\. ฿51\.50/ }),
  ).toBeVisible();

  fireEvent.change(period, { target: { value: 'year' } });
  expect(
    await screen.findByText('฿154.50', { selector: 'strong' }),
  ).toBeVisible();
  expect(
    screen.getByRole('heading', { name: 'ยอดขายรายเดือน' }),
  ).toBeVisible();
  const monthlyDetails = screen
    .getByText('ดูข้อมูลรายเดือน')
    .closest('details');
  monthlyDetails?.setAttribute('open', '');
  expect(within(monthlyDetails!).getAllByRole('row')).toHaveLength(13);
  expect(
    within(monthlyDetails!).getByRole('row', {
      name: /ม\.ค\. 2026 ฿103\.00/,
    }),
  ).toBeVisible();
  expect(
    within(monthlyDetails!).getByRole('row', {
      name: /ก\.พ\. 2026 ฿51\.50/,
    }),
  ).toBeVisible();
});

it('includes all pages in the all-time sales total', async () => {
  selectRole('OWNER', ['sales.read']);
  vi.mocked(posRequest).mockImplementation(async (_org, path) => {
    const page = Number(
      new URL(path, 'http://localhost').searchParams.get('page'),
    );
    return {
      items: Array.from({ length: page === 1 ? 100 : 1 }, (_, index) => ({
        id: `${page}-${index}`,
        grand_total: page === 1 ? '1.00' : '2.00',
        completed_at: '2026-01-01T02:00:00Z',
      })),
      total: 101,
      page,
      page_size: 100,
    } as never;
  });

  renderWorkspace('/dashboard');

  expect(
    await screen.findByText('฿102.00', { selector: 'strong' }),
  ).toBeVisible();
});

it('shows the chosen Bangkok day with exact completed-sale totals and hourly bill counts', async () => {
  selectRole('OWNER', ['sales.read']);
  const requested = vi.mocked(posRequest);
  requested.mockImplementation(async (_org, path) => {
    const url = new URL(path, 'http://localhost');
    if (
      url.searchParams.get('branch_id') !== 'branch' ||
      url.searchParams.get('from') !== '2026-01-25T17:00:00.000Z' ||
      url.searchParams.get('to') !== '2026-01-26T16:59:59.999999Z' ||
      url.searchParams.get('status') !== 'COMPLETED'
    ) {
      return { items: [], total: 0, page: 1, page_size: 100 } as never;
    }
    return {
      items: [
        {
          id: 'one',
          grand_total: '70.12',
          completed_at: '2026-01-25T17:10:00Z',
        },
        {
          id: 'two',
          grand_total: '30.13',
          completed_at: '2026-01-25T17:55:00Z',
        },
      ],
      total: 2,
      page: 1,
      page_size: 100,
    } as never;
  });
  renderWorkspace('/dashboard');
  fireEvent.change(await screen.findByLabelText('ช่วงเวลารายงานยอดขาย'), {
    target: { value: 'day' },
  });
  fireEvent.change(await screen.findByLabelText('วันที่ของรายงานยอดขาย'), {
    target: { value: '2026-01-26' },
  });
  expect(
    await screen.findByText('฿100.25', { selector: 'strong' }),
  ).toBeVisible();
  expect(screen.getByText('฿50.13')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'จำนวนบิล' }));
  expect(screen.getByRole('button', { name: 'จำนวนบิล' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const details = screen.getByText('ดูข้อมูลรายชั่วโมง').closest('details');
  details?.setAttribute('open', '');
  expect(
    within(screen.getByRole('row', { name: '00:00–01:00 2' })).getByText('2'),
  ).toBeVisible();
});

const storefront = {
  slug: 'shop-fixture',
  name: 'Test shop',
  description: 'Menu',
  contact_phone: '',
  pickup_instructions: 'Front counter',
  delivery_enabled: true,
  shipping_fee: '25.00',
  published: true,
  accepting_orders: true,
  terminal_id: 'terminal',
  online_terminal_id: 'online-terminal',
  revision: 4,
};

it('shows saved restaurant hours even when the storefront is not configured', async () => {
  selectRole(
    'OWNER',
    ['storefront.manage', 'organization.update'],
    'RESTAURANT',
  );
  vi.mocked(posRequest).mockResolvedValue(null as never);
  vi.mocked(getRestaurantAvailability).mockResolvedValue({
    timezone: 'Asia/Bangkok',
    weekly_windows: Array.from({ length: 7 }, (_, index) => [
      { weekday: index + 1, start: '17:00', end: '22:00' },
      { weekday: index + 1, start: '09:00', end: '12:00' },
    ]).flat(),
    global_pause: false,
    dine_in_paused: false,
    takeaway_paused: false,
    pickup_paused: false,
    delivery_paused: false,
    revision: 1,
  });

  renderWorkspace('/dashboard');

  expect(await screen.findByText('09:00–12:00, 17:00–22:00')).toBeVisible();
  expect(getRestaurantAvailability).toHaveBeenCalledWith(
    'shop',
    expect.any(AbortSignal),
  );
});

it('shows manual opening mode and open/paused status from restaurant availability', async () => {
  selectRole(
    'OWNER',
    ['storefront.manage', 'organization.update'],
    'RESTAURANT',
  );
  vi.mocked(posRequest).mockResolvedValue(null as never);
  vi.mocked(getRestaurantAvailability).mockResolvedValue({
    manual_mode: true,
    managed_hours: true,
    timezone: 'Asia/Bangkok',
    weekly_windows: [],
    global_pause: false,
    dine_in_paused: false,
    takeaway_paused: false,
    pickup_paused: false,
    delivery_paused: false,
    revision: 2,
  });

  renderWorkspace('/dashboard');

  expect(await screen.findByText('เปิด–ปิดเอง · เปิดร้าน')).toBeVisible();
});

it('shows manual opening mode as paused when global_pause is active', async () => {
  selectRole(
    'OWNER',
    ['storefront.manage', 'organization.update'],
    'RESTAURANT',
  );
  vi.mocked(posRequest).mockResolvedValue(null as never);
  vi.mocked(getRestaurantAvailability).mockResolvedValue({
    manual_mode: true,
    managed_hours: true,
    timezone: 'Asia/Bangkok',
    weekly_windows: [{ weekday: 1, start: '09:00', end: '18:00' }],
    global_pause: true,
    dine_in_paused: false,
    takeaway_paused: false,
    pickup_paused: false,
    delivery_paused: false,
    revision: 3,
  });

  renderWorkspace('/dashboard');

  expect(await screen.findByText('เปิด–ปิดเอง · ปิดร้าน')).toBeVisible();
});

it('shows 24-hour label for an all-day automatic availability window', async () => {
  selectRole(
    'OWNER',
    ['storefront.manage', 'organization.update'],
    'RESTAURANT',
  );
  vi.mocked(posRequest).mockResolvedValue(null as never);
  vi.mocked(getRestaurantAvailability).mockResolvedValue({
    manual_mode: false,
    managed_hours: true,
    timezone: 'Asia/Bangkok',
    weekly_windows: Array.from({ length: 7 }, (_, index) => ({
      weekday: index + 1,
      start: '00:00',
      end: '24:00',
    })),
    global_pause: false,
    dine_in_paused: false,
    takeaway_paused: false,
    pickup_paused: false,
    delivery_paused: false,
    revision: 4,
  });

  renderWorkspace('/dashboard');

  expect(await screen.findByText('เปิด 24 ชั่วโมง')).toBeVisible();
});

it('pauses and resumes a published storefront using the saved revision each time', async () => {
  selectRole('OWNER', ['storefront.manage']);
  let saved = storefront;
  vi.mocked(posRequest).mockImplementation(async (_org, _path, options) => {
    if (options?.method === 'PUT') {
      expect(options.csrf).toBe('test-csrf');
      expect(options.body).toEqual({
        ...saved,
        accepting_orders: !saved.accepting_orders,
      });
      saved = {
        ...saved,
        accepting_orders: !saved.accepting_orders,
        revision: saved.revision + 1,
      };
    }
    return saved as never;
  });
  renderWorkspace('/dashboard');
  const toggle = await screen.findByRole('switch', {
    name: 'เปิดหรือปิดร้านออนไลน์',
  });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  expect(await screen.findByText('ปิดร้าน')).toBeVisible();
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  expect(await screen.findByText('เปิดร้าน')).toBeVisible();
  expect(toggle).toBeChecked();
});

it('keeps the saved status after a failed write and does not replay it', async () => {
  selectRole('OWNER', ['storefront.manage']);
  let writes = 0;
  vi.mocked(posRequest).mockImplementation(async (_org, _path, options) => {
    if (options?.method === 'PUT') {
      writes++;
      throw new Error('Request failed');
    }
    return storefront as never;
  });
  renderWorkspace('/dashboard');
  const toggle = await screen.findByRole('switch', {
    name: 'เปิดหรือปิดร้านออนไลน์',
  });
  fireEvent.click(toggle);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'เปลี่ยนสถานะเปิดหรือปิดร้านไม่สำเร็จ',
  );
  expect(toggle).toBeChecked();
  expect(writes).toBe(1);
});

it('shows the switch disabled for an unpublished storefront draft', async () => {
  selectRole('OWNER', ['storefront.manage']);
  vi.mocked(posRequest).mockResolvedValue({
    ...storefront,
    terminal_id: undefined,
    published: false,
    accepting_orders: false,
  });
  renderWorkspace('/dashboard');
  const toggle = await screen.findByRole('switch', {
    name: 'เปิดหรือปิดร้านออนไลน์',
  });
  expect(toggle).toBeDisabled();
  expect(toggle).not.toBeChecked();
  expect(toggle).toHaveAccessibleDescription(
    'ใช้ได้เมื่อหน้าร้านเปิดให้ลูกค้าสั่งได้แล้ว',
  );
});

it.each(['/dashboard', '/menu/item-1', '/settings'])(
  'does not render the tenant-switchers bar on %s',
  (path) => {
    selectRole('OWNER', allPermissions);
    renderWorkspace(path);
    expect(document.querySelector('.tenant-switchers')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: 'องค์กรที่ใช้งาน' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: 'สาขาที่ใช้งาน' }),
    ).not.toBeInTheDocument();
  },
);

it('allows an owner with POS permission to access POS', async () => {
  selectRole('OWNER', ['pos.access']);
  renderWorkspace('/pos');
  expect(await screen.findByRole('heading', { name: 'POS' })).toBeVisible();
});

it.each([
  'MANAGER',
  'CASHIER',
  'INVENTORY_STAFF',
  'PURCHASING_STAFF',
  'UNKNOWN',
])('denies %s direct POS access', (role) => {
  selectRole(role, ['pos.access']);
  renderWorkspace('/pos');
  expect(screen.getByRole('heading', { name: 'Forbidden' })).toBeVisible();
});
