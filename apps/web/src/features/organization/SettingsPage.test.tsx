import { render, renderInEnglish } from '../../test/render';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { SettingsPage } from './SettingsPage';
import { useLanguage } from '../../app/language';

const mocks = vi.hoisted(() => ({
  posRequest: vi.fn(),
  orgRequest: vi.fn(),
  canUpdate: true,
  userID: 'user-1',
  branch: 'branch-1',
  businessType: 'restaurant',
  getSetup: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: {
      status: 'authenticated',
      session: {
        user: { id: mocks.userID, display_name: 'Owner' },
        csrf_token: 'test-csrf-token',
      },
    },
  }),
}));

vi.mock('../../app/OrganizationProvider', () => ({
  useOrganization: () => ({
    context: {
      organization: {
        id: 'org-123',
        name: 'Test Restaurant',
        code: 'VELO-01',
        business_type: mocks.businessType,
        contact_phone: '',
        contact_email: 'owner@example.test',
        address: '123 ถ.สุขุมวิท ต.คลองตัน อ.คลองตัน จ.กรุงเทพฯ 26120',
      },
      membership: { role: 'OWNER' },
    },
    branchID: mocks.branch,
    refresh: mocks.refresh,
    can: (permission: string) =>
      permission === 'organization.update' ? mocks.canUpdate : true,
  }),
}));

vi.mock('../../lib/pos-api', () => ({
  posRequest: mocks.posRequest,
}));

vi.mock('../../lib/organization-api', () => ({
  organizationRequest: mocks.orgRequest,
}));

vi.mock('./setup-api', async (original) => ({
  ...(await original<typeof import('./setup-api')>()),
  getSetup: mocks.getSetup,
}));

function LanguageSwitch() {
  const { setLanguage } = useLanguage();
  return <button onClick={() => setLanguage('th')}>Thai</button>;
}

function renderPage(english = false) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return (english ? renderInEnglish : render)(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SettingsPage />
        <LanguageSwitch />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('shows the saved Setup address inside Store information', async () => {
  mocks.businessType = 'RESTAURANT';
  mocks.getSetup.mockResolvedValue({
    complete: true,
    capabilities: { promptPay: false },
    profile: { organization: { address: 'Setup address' } },
  });
  mocks.orgRequest.mockResolvedValue({
    timezone: 'Asia/Bangkok',
    weekly_windows: [],
  });
  renderPage(true);
  const info = screen.getByRole('region', { name: 'Store information' });
  expect(await within(info).findByText('Setup address')).toBeInTheDocument();
  expect(mocks.getSetup).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole('region', { name: 'Store address' }),
  ).not.toBeInTheDocument();
});

it('shows only the store profile controls and preserves existing storefront settings', async () => {
  const existing = {
    slug: 'current-shop',
    name: 'Public restaurant',
    description: 'Old description',
    contact_phone: '',
    pickup_instructions: 'Back door',
    delivery_enabled: true,
    shipping_fee: '25.00',
    terminal_id: 'existing-terminal',
    online_terminal_id: 'online-terminal',
    published: true,
    accepting_orders: true,
    category_codes: ['noodles'],
    revision: 7,
  };
  mocks.posRequest.mockImplementation(async (_org, path, options) =>
    path === '/storefront' && options?.method === 'PUT'
      ? { ...existing, ...options.body, revision: 8 }
      : existing,
  );
  renderPage();
  fireEvent.change(await screen.findByLabelText('อธิบายร้าน'), {
    target: { value: 'New description' },
  });
  const categories = screen.getByRole('button', { name: 'เลือกหมวดอาหาร (1)' });
  expect(categories).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(categories);
  expect(categories).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(screen.getByRole('checkbox', { name: 'ซีฟู้ด' }));
  fireEvent.keyDown(screen.getByRole('checkbox', { name: 'ซีฟู้ด' }), {
    key: 'Escape',
  });
  expect(categories).toHaveFocus();
  expect(categories).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกข้อมูลหน้าร้าน' }));
  await waitFor(() =>
    expect(mocks.posRequest).toHaveBeenCalledWith(
      'org-123',
      '/storefront',
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          description: 'New description',
          category_codes: ['noodles', 'seafood'],
          revision: 7,
          terminal_id: 'existing-terminal',
          online_terminal_id: 'online-terminal',
          delivery_enabled: true,
          published: true,
          accepting_orders: true,
          shipping_fee: '25.00',
        }),
      }),
    ),
  );
  for (const label of [
    'เครื่องขายและแหล่งสต็อก',
    'การรับสินค้าและจัดส่ง',
    'การเผยแพร่',
  ]) {
    expect(
      screen.queryByRole('heading', { name: label }),
    ).not.toBeInTheDocument();
  }
});

it('changes language without losing edited store details', () => {
  renderPage(true);
  fireEvent.change(screen.getByLabelText(/Restaurant name/), {
    target: { value: 'My restaurant' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Thai' }));
  expect(screen.getByLabelText(/ชื่อร้านอาหาร/)).toHaveValue('My restaurant');
  expect(
    screen.queryByRole('option', { name: 'ร้านอาหาร' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('option', { name: 'ร้านอาหาร (Restaurant)' }),
  ).not.toBeInTheDocument();
});

const hours = {
  branch_id: 'branch-1',
  closing_time: '21:45',
  timezone: 'Asia/Bangkok',
  revision: 7,
};
function mockHours(overrides = {}) {
  mocks.posRequest.mockImplementation(async (_org, path) =>
    path.startsWith('/restaurant/settings?')
      ? { ...hours, ...overrides }
      : null,
  );
}

beforeEach(() => {
  mocks.posRequest.mockReset();
  mocks.orgRequest.mockReset();
  mocks.canUpdate = true;
  mocks.userID = 'user-1';
  mocks.branch = 'branch-1';
  mocks.businessType = 'restaurant';
  mocks.getSetup.mockReset();
  mockHours();
});

it('sends the existing organization code and does not save branch hours with store details', async () => {
  mocks.posRequest.mockResolvedValue({
    branch_id: 'branch-1',
    closing_time: '21:45',
    timezone: 'Asia/Bangkok',
    revision: 7,
  });
  mocks.orgRequest.mockResolvedValue({});
  renderPage(true);
  fireEvent.change(screen.getByLabelText(/Restaurant name/), {
    target: { value: 'Updated restaurant' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(mocks.orgRequest).toHaveBeenCalledWith(
      '/organizations/org-123',
      expect.objectContaining({
        body: expect.objectContaining({
          name: 'Updated restaurant',
          code: 'VELO-01',
        }),
      }),
    ),
  );
  expect(
    mocks.posRequest.mock.calls.some(
      ([, , options]) => options?.method === 'PATCH',
    ),
  ).toBe(false);
});

it('renders the supported settings without exposing controls that cannot be saved', async () => {
  renderPage(true);
  expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
  expect(screen.getByLabelText(/Restaurant name/)).toHaveValue(
    'Test Restaurant',
  );
  expect(
    screen.queryByRole('checkbox', { name: 'Cash' }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText('Change logo')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('link', { name: 'Go to online store settings' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('heading', { name: 'Online storefront settings' }),
  ).not.toBeInTheDocument();
});

it.each(['', 'branch-1'])(
  'does not load the old branch closing-time form (%s)',
  (branch) => {
    mocks.branch = branch;
    renderPage();
    expect(
      screen.queryByRole('button', { name: 'บันทึกเวลาปิดร้าน' }),
    ).not.toBeInTheDocument();
    expect(
      mocks.posRequest.mock.calls.some(([, path]) =>
        path.startsWith('/restaurant/settings'),
      ),
    ).toBe(false);
  },
);

it('links the storefront button to the store website using active slug', async () => {
  mocks.posRequest.mockImplementation((_org: string, path: string) => {
    if (path === '/storefront') {
      return Promise.resolve({ slug: 'velocafe', name: 'VELO Cafe' });
    }
    return Promise.resolve({});
  });
  renderPage();

  const link = await screen.findByRole('link', { name: 'ดูหน้าร้าน' });
  await waitFor(() => expect(link).toHaveAttribute('href', '/shop/velocafe'));
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noreferrer');
});

it('loads the storefront link separately for each account in the same organization', async () => {
  mocks.posRequest.mockImplementation(async (_org, path) =>
    path === '/storefront'
      ? { slug: mocks.userID === 'user-1' ? 'first-store' : 'second-store' }
      : hours,
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = renderInEnglish(page());
  const link = screen.getByRole('link', { name: 'View storefront' });
  await waitFor(() =>
    expect(link).toHaveAttribute('href', '/shop/first-store'),
  );

  mocks.userID = 'user-2';
  rerender(page());
  expect(screen.getByRole('link', { name: 'View storefront' })).toHaveAttribute(
    'href',
    '/shop',
  );
  await waitFor(() =>
    expect(
      screen.getByRole('link', { name: 'View storefront' }),
    ).toHaveAttribute('href', '/shop/second-store'),
  );
});

it('keeps the current account storefront link when a prior request resolves late', async () => {
  let resolvePriorRequest!: (settings: { slug: string }) => void;
  const priorRequest = new Promise<{ slug: string }>((resolve) => {
    resolvePriorRequest = resolve;
  });
  let calls = 0;
  mocks.posRequest.mockImplementation((_org, path) =>
    path === '/storefront'
      ? ++calls === 1
        ? priorRequest
        : Promise.resolve({ slug: 'current-store' })
      : Promise.resolve(hours),
  );

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = renderInEnglish(page());
  await waitFor(() =>
    expect(mocks.posRequest).toHaveBeenCalledWith(
      'org-123',
      '/storefront',
      expect.anything(),
    ),
  );
  const priorSignal = mocks.posRequest.mock.calls.find(
    ([, path]) => path === '/storefront',
  )![2].signal;

  mocks.userID = 'user-2';
  rerender(page());
  expect(screen.getByRole('link', { name: 'View storefront' })).toHaveAttribute(
    'href',
    '/shop',
  );
  await waitFor(() =>
    expect(
      screen.getByRole('link', { name: 'View storefront' }),
    ).toHaveAttribute('href', '/shop/current-store'),
  );
  expect(priorSignal.aborted).toBe(true);

  await act(async () => {
    resolvePriorRequest({ slug: 'prior-store' });
    await priorRequest;
  });
  expect(screen.getByRole('link', { name: 'View storefront' })).toHaveAttribute(
    'href',
    '/shop/current-store',
  );
});

it('saves the store phone and invalidates the public storefront settings cache', async () => {
  mocks.posRequest.mockImplementation(async (_org, path) =>
    path === '/storefront' ? { slug: 'current-store' } : hours,
  );
  mocks.orgRequest.mockResolvedValue({
    id: 'org-123',
    name: 'Test Restaurant',
    code: 'VELO-01',
    business_type: 'restaurant',
    contact_phone: '0615071665',
    contact_email: 'owner@example.test',
    address: '123 ถ.สุขุมวิท ต.คลองตัน อ.คลองตัน จ.กรุงเทพฯ 26120',
  });
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  await waitFor(() =>
    expect(screen.getByRole('link', { name: 'ดูหน้าร้าน' })).toHaveAttribute(
      'href',
      '/shop/current-store',
    ),
  );
  fireEvent.change(screen.getByLabelText('เบอร์โทรศัพท์'), {
    target: { value: '0615071665' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกการเปลี่ยนแปลง' }));

  await waitFor(() =>
    expect(mocks.orgRequest).toHaveBeenCalledWith(
      '/organizations/org-123',
      expect.objectContaining({
        method: 'PATCH',
        body: expect.objectContaining({ contact_phone: '0615071665' }),
      }),
    ),
  );
  expect(invalidateSpy).toHaveBeenCalledWith({
    queryKey: ['storefront', 'current-store', 'settings'],
  });
});
