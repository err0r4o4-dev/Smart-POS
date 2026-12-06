import { render, renderInEnglish } from '../../test/render';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SetupPage, setupKey } from './OrganizationPages';
import { webcrypto } from 'node:crypto';
import { ApiError } from '../../lib/api';
import { reserveCompletionKey } from './completion-operation';
import {
  saveSetupStep,
  type SetupProfileInput,
  type SetupServicesInput,
  type SetupMenuInput,
  type SetupPaymentsInput,
  type SetupOrdersInput,
} from './setup-api';

it('creates UUID idempotency keys when randomUUID is unavailable', () => {
  const originalCrypto = globalThis.crypto;
  vi.stubGlobal('crypto', {
    getRandomValues: (bytes: Uint8Array) => bytes.fill(0xab),
  });

  const key = setupKey();
  vi.stubGlobal('crypto', originalCrypto);

  expect(key).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
});

const standardAddress =
  '99/9, แขวง พระบรมมหาราชวัง, เขต พระนคร, จังหวัด กรุงเทพมหานคร, รหัสไปรษณีย์ 10200';

const setupState = {
  organization_id: 'org-1',
  branch_id: 'branch',
  current_step: 'profile',
  ready: true,
  completed: false,
  readiness: { ready: true, incomplete: [] },
  steps: [],
  menu: {
    categories: [{ name: 'อาหาร' }],
    items: [{ name: 'ข้าว', price: '45', category: 'อาหาร' }],
  },
  profile: {
    organization: {
      name: 'ร้านเดิม',
      business_type: 'RESTAURANT',
      contact_email: '',
      contact_phone: '0812345678',
      address: standardAddress,
    },
    service_modes: { dine_in: true, takeaway: true, delivery: false },
  },
  location: {
    latitude: 13.75,
    longitude: 100.5,
    address: standardAddress,
    details: '',
    confirmed: true,
  },
  tables: {
    zones: [{ name: 'โซนหลัก' }],
    tables: [{ name: 'โต๊ะ 1', zone: 'โซนหลัก', seats: 4 }],
    qr_enabled: true,
  },
};

it('saves tables to the scoped route and assigns each table to its named zone', async () => {
  await saveSetupStep(
    'tables',
    {
      zones: [{ name: 'A' }, { name: 'B' }],
      tables: [
        { name: 'One', zone: 'B', seats: 3 },
        { name: 'Two', zone: 'B', seats: 4 },
      ],
      qr_enabled: true,
    },
    { organizationID: 'org-1', branchID: 'branch' },
    'csrf',
    'key',
  );
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/tables',
    expect.objectContaining({
      body: expect.objectContaining({
        branch_id: 'branch',
        tables: [
          expect.objectContaining({ zone_code: 'ZONE_2' }),
          expect.objectContaining({ zone_code: 'ZONE_2' }),
        ],
      }),
    }),
  );
});

it('keeps PromptPay distinct from bank transfer in the payment payload', async () => {
  await saveSetupStep(
    'payments',
    { cash: false, bank_transfer: true, promptpay: false, card: false },
    { organizationID: 'org-1', branchID: 'branch' },
    'csrf',
    'key',
  );
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/payments',
    expect.objectContaining({
      body: expect.objectContaining({
        cash: false,
        bank_transfer: true,
        promptpay: false,
        card: false,
      }),
    }),
  );
});

it.each([
  [
    'profile',
    {
      organization: {
        name: 'A',
        contact_email: '',
        contact_phone: '',
        address: '',
      },
      service_modes: { dine_in: true, takeaway: false, delivery: false },
    },
  ],
  [
    'services',
    { service_modes: { dine_in: true, takeaway: false, delivery: false } },
  ],
  ['menu', { categories: [], items: [] }],
  [
    'payments',
    { cash: true, bank_transfer: false, promptpay: false, card: false },
  ],
  [
    'orders',
    {
      qr_ordering: false,
      kitchen_queue: false,
      auto_confirm: false,
      vat_percent: '0',
      service_charge_percent: '0',
    },
  ],
] satisfies Array<
  [
    'profile' | 'services' | 'menu' | 'payments' | 'orders',
    (
      | SetupProfileInput
      | SetupServicesInput
      | SetupMenuInput
      | SetupPaymentsInput
      | SetupOrdersInput
    ),
  ]
>)('uses the scoped %s route and branch payload', async (step, body) => {
  await saveSetupStep(
    step,
    body,
    { organizationID: 'org-1', branchID: 'branch' },
    'csrf',
    'key',
  );
  expect(mocks.request).toHaveBeenCalledWith(
    `/organizations/org-1/restaurant/setup/${step}`,
    expect.objectContaining({
      body: expect.objectContaining({ branch_id: 'branch' }),
    }),
  );
});

const mocks = vi.hoisted(() => ({
  mfaStatus: vi.fn(),
  request: vi.fn(),
  storefrontRequest: vi.fn(),
  refresh: vi.fn(),
  select: vi.fn(),
  authStatus: 'authenticated' as 'authenticated' | 'anonymous',
  storeMode: 'multi' as 'single' | 'multi',
  role: 'OWNER' as string | null,
  userID: 'user',
  branchID: 'branch',
  context: null as null | {
    organization: { id: string };
    membership: { role: string };
  },
}));

const nativeCreateObjectURL = URL.createObjectURL;
const nativeRevokeObjectURL = URL.revokeObjectURL;

vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state:
      mocks.authStatus === 'authenticated'
        ? {
            status: 'authenticated',
            session: {
              user: {
                id: mocks.userID,
                email: 'owner@example.test',
                display_name: 'Owner',
              },
              csrf_token: 'csrf',
            },
          }
        : { status: 'anonymous', session: null },
  }),
}));

vi.mock('../../app/OrganizationProvider', () => ({
  useOrganization: () => ({
    storeMode: mocks.storeMode,
    organizations: [],
    context: mocks.context
      ? {
          organization: mocks.context.organization,
          membership: { role: mocks.role },
        }
      : mocks.role
        ? { membership: { role: mocks.role } }
        : null,
    branchID: mocks.branchID,
    loading: false,
    error: '',
    refresh: mocks.refresh,
    select: mocks.select,
    can: () => true,
  }),
}));

vi.mock('../../lib/organization-api', () => ({
  organizationRequest: (path: string, options: unknown) =>
    path.endsWith('/storefront')
      ? mocks.storefrontRequest(path, options)
      : mocks.request(path, options),
}));
vi.mock('../auth/mfa-api', () => ({ getMFAStatus: mocks.mfaStatus }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('crypto', webcrypto);
  sessionStorage.clear();
  mocks.mfaStatus.mockResolvedValue({ enabled: true, session_verified: true });
  mocks.authStatus = 'authenticated';
  mocks.storeMode = 'multi';
  mocks.role = 'OWNER';
  mocks.context = null;
  mocks.userID = 'user';
  mocks.branchID = 'branch';
  mocks.refresh.mockResolvedValue(undefined);
  mocks.request.mockResolvedValue({ ...setupState });
  mocks.storefrontRequest.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: nativeCreateObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: nativeRevokeObjectURL,
  });
});

it('creates a store before MFA so the owner can finish the setup details first', async () => {
  mocks.role = null;
  mocks.mfaStatus.mockResolvedValue({
    enabled: false,
    session_verified: false,
  });
  mocks.request.mockImplementation((path: string) =>
    Promise.resolve(
      path === '/organizations'
        ? {
            organization: { id: 'org-new' },
            branches: [{ id: 'branch-new' }],
          }
        : { ...setupState },
    ),
  );
  renderSetup(['/setup'], true);
  fireEvent.change(screen.getByLabelText('Store name'), {
    target: { value: 'New store' },
  });
  fillRequiredContactAndAddress(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations',
      expect.objectContaining({ method: 'POST' }),
    ),
  );
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/org-new/restaurant/setup/profile',
      expect.objectContaining({ method: 'PUT' }),
    ),
  );
  expect(mocks.mfaStatus).not.toHaveBeenCalled();
  expect(
    screen.queryByRole('link', {
      name: 'Open two-step verification (new tab)',
    }),
  ).not.toBeInTheDocument();
});

it('keeps the same creation key across MFA errors and remounts, and blocks changed details', async () => {
  mocks.role = null;
  mocks.request.mockRejectedValue(
    new ApiError(403, 'MFA required', undefined, 'MFA_REQUIRED'),
  );
  const fill = (name = 'New store') => {
    fireEvent.change(screen.getByLabelText('Store name'), {
      target: { value: name },
    });
    fillRequiredContactAndAddress(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  };
  const first = renderSetup(['/setup'], true);
  fill();
  await screen.findByRole('link', {
    name: 'Open two-step verification (new tab)',
  });
  const firstKey = mocks.request.mock.calls[0][1].key;
  expect(
    JSON.parse(sessionStorage.getItem('smartpos-creation:user')!).key,
  ).toBe(firstKey);
  first.unmount();
  renderSetup(['/setup'], true);
  fill('Different store');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Restore the original store details',
  );
  expect(mocks.request).toHaveBeenCalledTimes(1);
  fill();
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
  expect(mocks.request.mock.calls[1][1].key).toBe(firstKey);
});

it('retains the creation key when a success response has no store identity', async () => {
  mocks.role = null;
  mocks.request.mockResolvedValue({ organization: {} });
  renderSetup(['/setup'], true);
  fireEvent.change(screen.getByLabelText('Store name'), {
    target: { value: 'New store' },
  });
  fillRequiredContactAndAddress(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'creation outcome is unknown',
  );
  expect(sessionStorage.getItem('smartpos-creation:user')).not.toBeNull();
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('allows correcting details after the server definitively rejects creation input', async () => {
  mocks.role = null;
  mocks.request.mockRejectedValue(
    new ApiError(
      400,
      'Check the submitted details',
      undefined,
      'INVALID_INPUT',
    ),
  );
  renderSetup(['/setup'], true);
  fireEvent.change(screen.getByLabelText('Store name'), {
    target: { value: 'New store' },
  });
  fillRequiredContactAndAddress(true);
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Check the submitted details',
  );
  expect(sessionStorage.getItem('smartpos-creation:user')).toBeNull();
  const firstKey = mocks.request.mock.calls[0][1].key;
  fireEvent.change(screen.getByLabelText('Store name'), {
    target: { value: 'Corrected store' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
  expect(mocks.request.mock.calls[1][1].key).not.toBe(firstKey);
});

it.each([401, 400, 503])(
  'keeps an older unknown creation key after a later %s response',
  async (status) => {
    mocks.role = null;
    mocks.request.mockRejectedValue(
      new ApiError(0, 'Synthetic connection failure'),
    );
    renderSetup(['/setup'], true);
    fireEvent.change(screen.getByLabelText('Store name'), {
      target: { value: 'New store' },
    });
    fillRequiredContactAndAddress(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'creation outcome is unknown',
    );
    const firstKey = mocks.request.mock.calls[0][1].key;
    mocks.request.mockRejectedValue(
      new ApiError(
        status,
        'Synthetic error',
        undefined,
        status === 400 ? 'INVALID_INPUT' : undefined,
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
    expect(mocks.request.mock.calls[1][1].key).toBe(firstKey);
    expect(
      JSON.parse(sessionStorage.getItem('smartpos-creation:user')!).key,
    ).toBe(firstKey);
    if (status === 401)
      expect(
        await screen.findByRole('link', { name: 'Sign in again' }),
      ).toHaveAttribute('href', '/login?returnTo=%2Fsetup');
  },
);

function renderSetup(initialEntries = ['/setup'], english = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/dashboard" element={<h1>แดชบอร์ด</h1>} />
          <Route path="/settings" element={<h1>Settings</h1>} />
          <Route path="/settings/tables" element={<h1>Tables and QR</h1>} />
          <Route path="/account" element={<h1>บัญชี</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const result = (english ? renderInEnglish : render)(page());
  return { ...result, client, refreshView: () => result.rerender(page()) };
}

it('saves food categories when the setup profile has no business type field', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  const { name, contact_email, contact_phone, address } =
    setupState.profile.organization;
  mocks.request.mockResolvedValue({
    ...setupState,
    profile: {
      ...setupState.profile,
      organization: { name, contact_email, contact_phone, address },
    },
  });
  const storefront = {
    slug: 'existing-shop',
    name: 'Existing public name',
    description: 'Existing public description',
    contact_phone: '0898765432',
    pickup_instructions: 'Pickup counter',
    delivery_enabled: true,
    shipping_fee: '35.50',
    category_codes: ['noodles', 'desserts'],
    published: false,
    accepting_orders: false,
    revision: 4,
  };
  mocks.storefrontRequest.mockResolvedValue(storefront);
  renderSetup(['/setup'], true);

  const picker = screen.getByRole('button', { name: /^Food categories/i });
  expect(picker).toHaveAttribute('aria-expanded', 'false');
  expect(
    screen.queryByRole('checkbox', { name: 'Noodles' }),
  ).not.toBeInTheDocument();
  fireEvent.click(picker);
  const categories = within(
    await screen.findByRole('group', { name: 'Food categories' }),
  );
  await waitFor(() =>
    expect(categories.getByRole('checkbox', { name: 'Noodles' })).toBeChecked(),
  );
  fireEvent.click(categories.getByRole('checkbox', { name: 'Desserts' }));
  const drinks = categories.getByRole('checkbox', { name: 'Drinks' });
  fireEvent.click(drinks);
  expect(picker).toHaveAccessibleName('Food categories 2 selected');
  fireEvent.keyDown(drinks, { key: 'Escape' });
  expect(picker).toHaveFocus();
  expect(picker).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));

  await screen.findByRole('heading', { name: 'Payments' });
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/profile',
    expect.objectContaining({
      method: 'PUT',
      body: expect.objectContaining({
        business_type: 'RESTAURANT',
        organization: expect.objectContaining({ business_type: 'RESTAURANT' }),
      }),
    }),
  );
  expect(mocks.storefrontRequest).toHaveBeenCalledWith(
    '/organizations/org-1/storefront',
    expect.objectContaining({
      method: 'PUT',
      csrf: 'csrf',
      body: expect.objectContaining({
        ...storefront,
        category_codes: ['noodles', 'drinks'],
      }),
    }),
  );
});

it('keeps food categories selected when saving the first storefront fails', async () => {
  mocks.role = null;
  mocks.branchID = '';
  mocks.request.mockImplementation(async (path: string) =>
    path === '/organizations'
      ? { organization: { id: 'new-org' }, branches: [] }
      : setupState,
  );
  let attempts = 0;
  mocks.storefrontRequest.mockImplementation(async (_path, options) => {
    if (options?.method !== 'PUT') return null;
    if (++attempts === 1) throw new Error('Could not save storefront');
    return { ...options.body, revision: 1 };
  });
  renderSetup(['/setup'], true);
  fireEvent.change(screen.getByLabelText('Store name'), {
    target: { value: 'New store' },
  });
  fillRequiredContactAndAddress(true);
  fireEvent.click(screen.getByRole('button', { name: /^Food categories/i }));
  const noodles = screen.getByRole('checkbox', { name: 'Noodles' });
  fireEvent.click(noodles);
  const save = screen.getByRole('button', { name: 'Save and continue' });
  fireEvent.click(save);

  expect(await screen.findByText('Could not save storefront')).toBeVisible();
  expect(noodles).toBeChecked();
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Save and continue' }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  await screen.findByRole('heading', { name: 'Payments' });
  expect(
    mocks.request.mock.calls.filter(([path]) => path === '/organizations'),
  ).toHaveLength(1);
  expect(mocks.storefrontRequest).toHaveBeenLastCalledWith(
    '/organizations/new-org/storefront',
    expect.objectContaining({
      method: 'PUT',
      body: expect.objectContaining({
        name: 'New store',
        category_codes: ['noodles'],
        published: false,
        revision: 0,
      }),
    }),
  );
});

it('explains why a selected retail store cannot finish restaurant setup', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    profile: {
      ...setupState.profile,
      organization: {
        ...setupState.profile.organization,
        business_type: 'RETAIL',
      },
    },
  });
  renderSetup(['/setup'], true);
  const save = screen.getByRole('button', { name: 'Save and continue' });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  expect(
    await screen.findByText(/choose a restaurant from your account/i),
  ).toHaveAttribute('role', 'alert');
  expect(
    mocks.request.mock.calls.some(([, options]) => options?.method === 'PUT'),
  ).toBe(false);
});

it.each([false, true])(
  'completes setup with no menu items (English=%s)',
  async (english) => {
    mocks.context = {
      organization: { id: 'org-1' },
      membership: { role: 'OWNER' },
    };
    mocks.request.mockImplementation((path: string) =>
      Promise.resolve({
        ...setupState,
        current_step: 'payments',
        completed: path.endsWith('/complete'),
        menu: { categories: [], items: [] },
      }),
    );
    renderSetup(['/setup'], english);
    await screen.findByRole('heading', {
      name: english ? 'Payments' : 'การชำระเงิน',
    });
    expect(screen.queryByLabelText('ชื่อเมนูแรก')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('First menu item')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', {
        name: english ? 'Save and continue' : 'บันทึกและถัดไป',
      }),
    );
    const activate = await screen.findByRole('button', {
      name: english ? 'Open store' : 'เปิดใช้งานร้าน',
    });
    await waitFor(() => expect(activate).toBeEnabled());
    fireEvent.click(activate);
    expect(
      await screen.findByRole('heading', { name: 'Settings' }),
    ).toBeInTheDocument();
    expect(
      mocks.request.mock.calls.some(([path]) => path.endsWith('/menu')),
    ).toBe(false);
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/org-1/restaurant/setup/complete',
      expect.objectContaining({
        method: 'POST',
        key: expect.any(String),
        body: {},
      }),
    );
  },
);

it('adds and removes draft tables while preserving rows when dine-in is toggled', () => {
  renderSetup();
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มโต๊ะ' }));
  expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 2')).toHaveValue('โต๊ะ 2');
  fireEvent.change(screen.getByLabelText('ชื่อ/เลขโต๊ะ 2'), {
    target: { value: 'A2' },
  });
  fireEvent.click(screen.getByLabelText('ทานที่ร้าน'));
  expect(screen.queryByLabelText('ชื่อ/เลขโต๊ะ 2')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('ทานที่ร้าน'));
  expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 2')).toHaveValue('A2');
  fireEvent.click(screen.getByRole('button', { name: 'ลบโต๊ะ 2' }));
  expect(screen.queryByLabelText('ชื่อ/เลขโต๊ะ 2')).not.toBeInTheDocument();
  expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1')).toHaveValue('โต๊ะ 1');
});

it('removes a saved table and saves a separate replacement without reusing its code', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  const original = {
    ...setupState,
    tables: {
      qr_enabled: true,
      zones: [{ code: 'MAIN', name: 'โซนหลัก' }],
      tables: [
        { code: 'TABLE_1', name: 'A1', zone: 'โซนหลัก', seats: 4 },
        { code: 'TABLE_2', name: 'A2', zone: 'โซนหลัก', seats: 4 },
      ],
    },
  };
  const saved = {
    ...original,
    tables: {
      ...original.tables,
      tables: [
        original.tables.tables[1],
        { code: 'TABLE_3', name: 'โต๊ะ 2', zone: 'โซนหลัก', seats: 2 },
      ],
    },
  };
  mocks.request.mockImplementation(
    (path: string, options?: { method?: string }) =>
      Promise.resolve(
        options?.method === 'PUT' && path.endsWith('/tables')
          ? saved
          : original,
      ),
  );
  renderSetup();
  await screen.findByDisplayValue('A1');
  fireEvent.click(screen.getByRole('button', { name: 'ลบโต๊ะ 1' }));
  expect(screen.queryByDisplayValue('A1')).not.toBeInTheDocument();
  expect(screen.getByDisplayValue('A2')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'เพิ่มโต๊ะ' }));
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByText('ขั้นตอนที่ 2 จาก 3');
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/tables',
    expect.objectContaining({
      body: {
        qr_enabled: true,
        zones: [{ code: 'MAIN', name: 'โซนหลัก' }],
        tables: [
          { code: 'TABLE_2', name: 'A2', zone_code: 'MAIN', seats: 4 },
          { name: 'โต๊ะ 2', zone_code: 'MAIN', seats: 2 },
        ],
      },
    }),
  );

  fireEvent.click(screen.getByRole('button', { name: 'ย้อนกลับ' }));
  await screen.findByDisplayValue('A2');
  fireEvent.click(screen.getByRole('button', { name: 'ลบโต๊ะ 1' }));
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByText('ขั้นตอนที่ 2 จาก 3');
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/tables',
    expect.objectContaining({
      body: expect.objectContaining({
        tables: [
          { code: 'TABLE_3', name: 'โต๊ะ 2', zone_code: 'MAIN', seats: 2 },
        ],
      }),
    }),
  );
});

it('hides ordering and charge inputs without changing hydrated settings on save', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    orders: {
      qr_ordering: false,
      kitchen_queue: true,
      auto_confirm: false,
      vat_percent: '7',
      service_charge_percent: '10',
    },
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ร้านเดิม'),
  );
  expect(screen.queryByLabelText('รับออเดอร์ผ่าน QR')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('ใช้คิวครัว')).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText('ยืนยันออเดอร์อัตโนมัติ'),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByText('ขั้นตอนที่ 2 จาก 3');
  await completeServicesAndTables();
  expect(screen.queryByLabelText('VAT (%)')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('ค่าบริการ (%)')).not.toBeInTheDocument();
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/orders',
    expect.objectContaining({
      body: {
        qr_ordering: false,
        kitchen_queue: true,
        auto_confirm: false,
        vat_rate: '7',
        service_charge_rate: '10',
      },
    }),
  );
});

it.each(['', 'branch'])(
  'validates table rows and enables QR with branch selector %j',
  async (branchID) => {
    mocks.branchID = branchID;
    mocks.context = {
      organization: { id: 'org-1' },
      membership: { role: 'OWNER' },
    };
    renderSetup();
    await waitFor(() =>
      expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ร้านเดิม'),
    );
    expect(
      screen.queryByRole('button', { name: 'เพิ่มโซน' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('เปิดใช้ QR สำหรับโต๊ะ'),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('จำนวนที่นั่ง 1')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('โซนของโต๊ะ 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่มโต๊ะ' }));
    expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 2')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('ชื่อ/เลขโต๊ะ 2'), {
      target: { value: ' ' },
    });
    fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('ชื่อโต๊ะ');
    expect(
      mocks.request.mock.calls.some(([path]) => path.endsWith('/tables')),
    ).toBe(false);
    fireEvent.change(screen.getByLabelText('ชื่อ/เลขโต๊ะ 2'), {
      target: { value: 'โต๊ะ 2' },
    });
    fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
    await screen.findByText('ขั้นตอนที่ 2 จาก 3');
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/org-1/restaurant/setup/tables',
      expect.objectContaining({
        // Setup is organization-only whichever branch is selected.
        body: expect.objectContaining({
          qr_enabled: true,
          zones: [{ name: 'โซนหลัก', code: 'ZONE_1' }],
          tables: [
            { name: 'โต๊ะ 1', zone_code: 'ZONE_1', seats: 4 },
            { name: 'โต๊ะ 2', zone_code: 'ZONE_1', seats: 2 },
          ],
        }),
      }),
    );
  },
);

it('requires a service mode and a table only when dine-in is selected', () => {
  renderSetup();
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านใหม่' },
  });
  fillRequiredContactAndAddress(false);
  fireEvent.click(screen.getByRole('button', { name: 'ลบโต๊ะ 1' }));
  expect(screen.getByRole('status')).toHaveTextContent('ยังไม่มีโต๊ะ');
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  expect(screen.getByRole('alert')).toHaveTextContent('ชื่อโต๊ะ');
  fireEvent.click(screen.getByLabelText('ทานที่ร้าน'));
  fireEvent.click(screen.getByLabelText('ซื้อกลับบ้าน'));
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  expect(screen.getByRole('alert')).toHaveTextContent('อย่างน้อยหนึ่งรูปแบบ');
});

it('shows setup labels and validation in English', () => {
  mocks.role = null;
  renderSetup(['/setup'], true);
  expect(screen.getByLabelText('Store name')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  expect(screen.getByLabelText('Store name')).toHaveAccessibleDescription(
    'Enter a store name',
  );
});

it('does not prompt for a business type in the restaurant setup', () => {
  renderSetup(['/setup'], true);
  expect(screen.queryByLabelText('Store type')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Store name')).toBeVisible();
});

it('shows name-only tables and setup progress in English', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue(tableSetup);
  renderSetup(['/setup'], true);
  await waitFor(() =>
    expect(screen.getByLabelText('Table name / number 1')).toHaveValue('โต๊ะ'),
  );
  expect(
    screen.getByRole('complementary', { name: 'Setup progress' }),
  ).toHaveTextContent('Store and services');
  expect(
    screen.queryByRole('combobox', { name: /Zone/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('spinbutton', { name: /Seats/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText('Enable QR for tables'),
  ).not.toBeInTheDocument();
});

it('shows the readiness review in English', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({ ...setupState, current_step: 'review' });
  renderSetup(['/setup'], true);
  expect(await screen.findByText('Store ready to open')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open store' })).toBeEnabled();
});

it('explains unavailable payment methods in English and keeps them disabled', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({ ...setupState, current_step: 'payments' });
  renderSetup(['/setup'], true);
  expect(await screen.findByLabelText(/Credit card/)).toBeDisabled();
  expect(screen.getByLabelText(/PromptPay/)).toBeDisabled();
  expect(
    screen.getByText(/payment provider connection required/),
  ).toBeInTheDocument();
  expect(screen.getByText(/Stripe not connected/)).toBeInTheDocument();
});

function stripeSetupState(paymentAccount: Record<string, unknown>) {
  return {
    ...setupState,
    branch_id: undefined,
    current_step: 'payments',
    capabilities: {
      cardPayments: false,
      promptPay: paymentAccount.ready === true,
    },
    payment_account: paymentAccount,
  };
}

function renderOrganizationSetup(
  paymentAccount: Record<string, unknown>,
  initialEntries = ['/setup'],
) {
  mocks.branchID = '';
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/stripe/onboarding')
        ? { url: 'https://connect.stripe.com/setup/s/synthetic' }
        : path.endsWith('/stripe/refresh')
          ? paymentAccount
          : stripeSetupState(paymentAccount),
    ),
  );
  return renderSetup(initialEntries);
}

it('ticking PromptPay asks to connect Stripe before leaving the page', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  renderOrganizationSetup({
    connected: false,
    ready: false,
    details_submitted: false,
    disconnected: false,
  });
  // No separate connect button: PromptPay itself is the entry point.
  expect(
    screen.queryByRole('button', { name: 'เชื่อมบัญชี Stripe' }),
  ).not.toBeInTheDocument();
  const promptPay = await screen.findByRole('checkbox', { name: /PromptPay/ });
  expect(promptPay).toBeEnabled();
  fireEvent.click(promptPay);
  // Nothing leaves the page until the owner confirms.
  const confirm = await screen.findByRole('button', {
    name: 'ไปกรอกข้อมูลที่ Stripe',
  });
  expect(assign).not.toHaveBeenCalled();
  expect(
    screen.getByText(
      'ต้องเชื่อมบัญชี Stripe เพื่อรับเงินพร้อมเพย์ เมื่อเปิดรับเงินจริง Stripe จะโอนยอดเข้าบัญชีธนาคารของร้านตามรอบโอน',
    ),
  ).toBeInTheDocument();
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith(
      'https://connect.stripe.com/setup/s/synthetic',
    ),
  );
  // The other payment choices are saved first; PromptPay stays off until ready.
  const calls = mocks.request.mock.calls.map(([path]) => String(path));
  const saved = calls.indexOf('/organizations/org-1/restaurant/setup/payments');
  const onboarding = calls.indexOf(
    '/organizations/org-1/restaurant/setup/payments/stripe/onboarding',
  );
  expect(saved).toBeGreaterThanOrEqual(0);
  expect(onboarding).toBeGreaterThan(saved);
  expect(mocks.request.mock.calls[saved][1].body).toMatchObject({
    promptpay: false,
  });
});

it('does not open Stripe if saving the current payment choices fails', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  const account = {
    connected: false,
    ready: false,
    details_submitted: false,
    disconnected: false,
  };
  renderOrganizationSetup(account);
  mocks.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/setup/payments')) throw new Error('save failed');
    return stripeSetupState(account);
  });
  fireEvent.click(await screen.findByRole('checkbox', { name: /PromptPay/ }));
  fireEvent.click(
    screen.getByRole('button', { name: 'ไปกรอกข้อมูลที่ Stripe' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'เชื่อมบัญชี Stripe ไม่สำเร็จ',
  );
  expect(assign).not.toHaveBeenCalled();
  expect(
    mocks.request.mock.calls.some(([path]) =>
      String(path).endsWith('/stripe/onboarding'),
    ),
  ).toBe(false);
});

it('cancelling the Stripe prompt leaves PromptPay unticked and stays on the page', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  renderOrganizationSetup({
    connected: false,
    ready: false,
    details_submitted: false,
    disconnected: false,
  });
  const promptPay = await screen.findByRole('checkbox', { name: /PromptPay/ });
  fireEvent.click(promptPay);
  fireEvent.click(await screen.findByRole('button', { name: 'ยกเลิก' }));
  expect(promptPay).not.toBeChecked();
  expect(
    screen.queryByRole('button', { name: 'ไปกรอกข้อมูลที่ Stripe' }),
  ).not.toBeInTheDocument();
  expect(assign).not.toHaveBeenCalled();
  expect(
    mocks.request.mock.calls.some(([path]) =>
      String(path).endsWith('/stripe/onboarding'),
    ),
  ).toBe(false);
});

it('offers Stripe through PromptPay even while a branch is selected', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  const account = {
    connected: false,
    ready: false,
    details_submitted: false,
    disconnected: false,
  };
  mocks.branchID = 'branch';
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  // Mirrors the real API: the branch-level setup read has no payment_account;
  // only the organization-level read carries it.
  const { payment_account: _omitted, ...branchLevel } =
    stripeSetupState(account);
  void _omitted;
  mocks.request.mockImplementation((path: string) =>
    Promise.resolve(
      path.endsWith('/stripe/onboarding')
        ? { url: 'https://connect.stripe.com/setup/s/synthetic' }
        : path.includes('branch_id=')
          ? { ...branchLevel, branch_id: 'branch' }
          : stripeSetupState(account),
    ),
  );
  renderSetup();
  fireEvent.click(await screen.findByRole('checkbox', { name: /PromptPay/ }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'ไปกรอกข้อมูลที่ Stripe' }),
  );
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith(
      'https://connect.stripe.com/setup/s/synthetic',
    ),
  );
  // The payout account belongs to the restaurant, never to a branch.
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/payments/stripe/onboarding',
    expect.objectContaining({ method: 'POST', csrf: 'csrf' }),
  );
  // Setup is organization-only: no request carries a branch.
  expect(
    mocks.request.mock.calls.some(([path]) =>
      String(path).includes('branch_id='),
    ),
  ).toBe(false);
});

it('asks for MFA when connecting Stripe from a session without MFA', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  renderOrganizationSetup({
    connected: false,
    ready: false,
    details_submitted: false,
    disconnected: false,
  });
  mocks.request.mockImplementation((path: string) =>
    path.endsWith('/stripe/onboarding')
      ? Promise.reject(
          new ApiError(403, 'MFA required', undefined, 'MFA_REQUIRED'),
        )
      : Promise.resolve(
          stripeSetupState({
            connected: false,
            ready: false,
            details_submitted: false,
            disconnected: false,
          }),
        ),
  );
  fireEvent.click(await screen.findByRole('checkbox', { name: /PromptPay/ }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'ไปกรอกข้อมูลที่ Stripe' }),
  );
  expect(
    await screen.findByRole('link', {
      name: 'ไปที่การยืนยันตัวตน 2 ขั้นตอน (เปิดแท็บใหม่)',
    }),
  ).toHaveAttribute('href', '/security');
  expect(assign).not.toHaveBeenCalled();
});

it('enables PromptPay and shows the masked payout bank once Stripe is ready', async () => {
  renderOrganizationSetup({
    connected: true,
    ready: true,
    details_submitted: true,
    disconnected: false,
    bank_name: 'KASIKORNBANK',
    bank_last4: '1234',
  });
  expect(await screen.findByLabelText(/PromptPay/)).toBeEnabled();
  expect(screen.getByText(/KASIKORNBANK ••••1234/)).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'ไปกรอกข้อมูลที่ Stripe' }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText('Stripe หักค่าธรรมเนียมต่อรายการจากยอดที่ร้านได้รับ'),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'เชื่อมบัญชี Stripe' }),
  ).not.toBeInTheDocument();
});

it('shows that Stripe is still reviewing a submitted account', async () => {
  renderOrganizationSetup({
    connected: true,
    ready: false,
    details_submitted: true,
    disconnected: false,
  });
  expect(
    await screen.findByText('Stripe กำลังตรวจสอบข้อมูล'),
  ).toBeInTheDocument();
  expect(screen.getByLabelText(/PromptPay/)).toBeDisabled();
});

it('shows a disconnected Stripe account without offering PromptPay', async () => {
  renderOrganizationSetup({
    connected: false,
    ready: false,
    details_submitted: true,
    disconnected: true,
  });
  expect(
    await screen.findByText('บัญชี Stripe ถูกยกเลิกการเชื่อมต่อ'),
  ).toBeInTheDocument();
  expect(screen.getByLabelText(/PromptPay/)).toBeDisabled();
  expect(
    screen.queryByRole('button', { name: 'เชื่อมบัญชี Stripe' }),
  ).not.toBeInTheDocument();
});

it('refreshes the Stripe account once after returning from onboarding', async () => {
  renderOrganizationSetup(
    {
      connected: true,
      ready: false,
      details_submitted: true,
      disconnected: false,
    },
    ['/setup?stripe=return'],
  );
  await screen.findByText('Stripe กำลังตรวจสอบข้อมูล');
  await waitFor(() =>
    expect(
      mocks.request.mock.calls.filter(([path]) =>
        String(path).endsWith('/stripe/refresh'),
      ),
    ).toHaveLength(1),
  );
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/payments/stripe/refresh',
    expect.objectContaining({ method: 'POST', csrf: 'csrf' }),
  );
});

it('returns to payments with PromptPay selected but not saved after a ready Stripe refresh', async () => {
  const key = 'smartpos:promptpay:user:org-1';
  sessionStorage.setItem(key, 'requested');
  try {
    renderOrganizationSetup(
      {
        connected: true,
        ready: true,
        details_submitted: true,
        disconnected: false,
      },
      ['/setup?stripe=return'],
    );
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: /PromptPay/ })).toBeChecked(),
    );
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(
      mocks.request.mock.calls.some(([path]) =>
        String(path).endsWith('/setup/payments'),
      ),
    ).toBe(false);
  } finally {
    sessionStorage.removeItem(key);
  }
});

it('does not offer Stripe until the server reports the restaurant account', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  // A response without payment_account (payments not configured) shows no button.
  mocks.request.mockResolvedValue({ ...setupState, current_step: 'payments' });
  renderSetup();
  expect(await screen.findByLabelText(/PromptPay/)).toBeDisabled();
  expect(
    screen.queryByRole('button', { name: 'ไปกรอกข้อมูลที่ Stripe' }),
  ).not.toBeInTheDocument();
});

it('creates and saves a profile using only visible store fields', async () => {
  mocks.role = null;
  mocks.request.mockImplementation((path: string) =>
    path === '/organizations'
      ? Promise.resolve({
          organization: { id: 'new-org' },
          branches: [{ id: 'branch' }],
        })
      : Promise.resolve({ ...setupState }),
  );
  renderSetup();
  expect(screen.queryByLabelText('รหัสร้าน')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('ชื่อสาขาหลัก')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('รหัสสาขาหลัก')).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText('สั่งล่วงหน้าแล้วมารับ'),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านใหม่' },
  });
  expect(screen.queryByLabelText('ประเภทร้าน')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('อีเมลร้าน')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('หมายเลขโทรศัพท์ร้าน'), {
    target: { value: '0812345678' },
  });
  fireEvent.change(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน'), {
    target: { value: '99/9' },
  });
  fireEvent.change(screen.getByLabelText('จังหวัด'), {
    target: { value: 'กรุงเทพมหานคร' },
  });
  fireEvent.change(screen.getByLabelText('อำเภอ / เขต'), {
    target: { value: 'พระนคร' },
  });
  fireEvent.change(screen.getByLabelText('ตำบล / แขวง'), {
    target: { value: 'พระบรมมหาราชวัง' },
  });

  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  const organization = {
    name: 'ร้านใหม่',
    business_type: 'RESTAURANT',
    contact_email: '',
    contact_phone: '0812345678',
    address: standardAddress,
  };
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations',
      expect.objectContaining({
        body: organization,
        csrf: 'csrf',
        key: expect.any(String),
      }),
    ),
  );
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/new-org/restaurant/setup/profile',
      expect.objectContaining({
        body: {
          organization,
          ...organization,
          service_modes: { dine_in: true, takeaway: true, delivery: false },
        },
        csrf: 'csrf',
        key: expect.any(String),
      }),
    ),
  );
});

it('omits existing metadata when saving a hydrated profile', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  const profile = {
    organization: {
      name: 'ร้านเดิม',
      code: 'EXISTING',
      business_type: 'RESTAURANT',
      contact_email: 'saved@example.test',
      contact_phone: '0812345678',
      address: standardAddress,
    },
    branch: {
      name: 'สาขาเดิม',
      code: 'OLD',
      address: 'เดิม',
      phone: '',
      email: '',
    },
    service_modes: { dine_in: true, takeaway: true, delivery: false },
  };
  mocks.request.mockResolvedValue({ ...setupState, profile });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ร้านเดิม'),
  );
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านแก้ไข' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  const organization = {
    name: 'ร้านแก้ไข',
    business_type: 'RESTAURANT',
    contact_email: 'saved@example.test',
    contact_phone: '0812345678',
    address: standardAddress,
  };
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/org-1/restaurant/setup/profile',
      expect.objectContaining({
        body: {
          organization,
          ...organization,
          service_modes: profile.service_modes,
          location: setupState.location,
        },
      }),
    ),
  );
});

const tableSetup = {
  ...setupState,
  current_step: 'tables',
  tables: {
    zones: [{ code: 'Z1', name: 'โซน' }],
    tables: [{ code: 'T1', name: 'โต๊ะ', zone: 'โซน', seats: 4 }],
    qr_enabled: true,
  },
};
const issuedTokens = [
  { table_id: 'table-1', code: 'T1', qr_token: 'a'.repeat(64) },
];

it('does not display or cache issued table QR codes in setup', async () => {
  mocks.context = {
    organization: { id: '11111111-1111-4111-8111-111111111111' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockImplementation(
    (path: string, options?: { method?: string }) =>
      Promise.resolve(
        options?.method === 'PUT' && path.endsWith('/tables')
          ? { ...tableSetup, issued_table_qr_tokens: issuedTokens }
          : tableSetup,
      ),
  );
  const view = renderSetup(['/setup'], true);
  await screen.findByDisplayValue('โต๊ะ');
  fireEvent.click(screen.getByRole('button', { name: /save and continue/i }));
  await screen.findByRole('heading', { name: 'Payments' });
  expect(
    screen.queryByRole('region', { name: 'Printable table QR codes' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /save and continue/i }));
  await screen.findByRole('button', { name: 'Recheck readiness' });
  expect(
    screen.queryByRole('region', { name: 'Printable table QR codes' }),
  ).not.toBeInTheDocument();
  expect(
    JSON.stringify(
      view.client
        .getQueryCache()
        .getAll()
        .map((query) => query.state.data),
    ),
  ).not.toContain(issuedTokens[0].qr_token);
});

it('does not rotate existing completed tables when advancing without table edits', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...tableSetup,
    steps: [{ key: 'tables', status: 'COMPLETE', ready: true }],
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1')).toHaveValue('โต๊ะ'),
  );
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByRole('heading', { name: 'การชำระเงิน' });
  expect(
    mocks.request.mock.calls.filter(
      ([path, options]) =>
        path.endsWith('/tables') && options?.method === 'PUT',
    ),
  ).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: /ย้อนกลับ/ }));
  fireEvent.change(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1'), {
    target: { value: 'โต๊ะใหม่' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByRole('heading', { name: 'การชำระเงิน' });
  expect(
    mocks.request.mock.calls.filter(
      ([path, options]) =>
        path.endsWith('/tables') && options?.method === 'PUT',
    ),
  ).toHaveLength(1);
});

it('never displays or caches a deferred table token response after the user changes', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  let finishSave!: (value: unknown) => void;
  mocks.request.mockImplementation(
    (path: string, options?: { method?: string }) =>
      options?.method === 'PUT' && path.endsWith('/tables')
        ? new Promise((resolve) => {
            finishSave = resolve;
          })
        : Promise.resolve(tableSetup),
  );
  const view = renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1')).toHaveValue('โต๊ะ'),
  );
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await waitFor(() => expect(finishSave).toBeDefined());
  mocks.userID = 'another-user';
  view.refreshView();
  await act(async () => {
    finishSave({ ...tableSetup, issued_table_qr_tokens: issuedTokens });
    await Promise.resolve();
  });
  await screen.findByLabelText('ชื่อ/เลขโต๊ะ 1');
  await waitFor(() =>
    expect(
      screen.queryByRole('heading', { name: 'QR สำหรับติดโต๊ะ' }),
    ).not.toBeInTheDocument(),
  );
  expect(
    screen.queryByRole('link', { name: /ดาวน์โหลด QR/ }),
  ).not.toBeInTheDocument();
  expect(
    JSON.stringify(
      view.client
        .getQueryCache()
        .getAll()
        .map((query) => query.state.data),
    ),
  ).not.toContain('a'.repeat(64));
});

it.each(['บันทึกไม่สำเร็จ', ''])(
  'warns about uncertain rotation after table failure %j and allows retry',
  async (message) => {
    mocks.context = {
      organization: { id: '11111111-1111-4111-8111-111111111111' },
      membership: { role: 'OWNER' },
    };
    let saves = 0;
    mocks.request.mockImplementation(
      (path: string, options?: { method?: string }) => {
        if (options?.method === 'PUT' && path.endsWith('/tables')) {
          saves++;
          return saves === 2
            ? Promise.reject(new Error(message))
            : Promise.resolve({
                ...tableSetup,
                issued_table_qr_tokens: issuedTokens,
              });
        }
        return Promise.resolve(tableSetup);
      },
    );
    renderSetup();
    await waitFor(() =>
      expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1')).toHaveValue('โต๊ะ'),
    );
    fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
    await screen.findByRole('heading', { name: 'การชำระเงิน' });
    fireEvent.click(screen.getByRole('button', { name: /ย้อนกลับ/ }));
    fireEvent.change(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1'), {
      target: { value: 'โต๊ะใหม่' },
    });
    fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
    expect(await screen.findByRole('alert')).not.toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The secret rotation status may be uncertain.',
    );
    expect(
      screen.queryByRole('heading', { name: 'Printable table QR codes' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Save and continue/ }));
    expect(
      await screen.findByRole('heading', { name: 'Payments' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  },
);

it('does not export deferred secrets after an owner becomes a non-owner', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  let finishSave!: (value: unknown) => void;
  mocks.request.mockImplementation(
    (path: string, options?: { method?: string }) =>
      options?.method === 'PUT' && path.endsWith('/tables')
        ? new Promise((resolve) => {
            finishSave = resolve;
          })
        : Promise.resolve(tableSetup),
  );
  const view = renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1')).toHaveValue('โต๊ะ'),
  );
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await waitFor(() => expect(finishSave).toBeDefined());
  mocks.role = null;
  view.refreshView();
  expect(await screen.findByText('บัญชี')).toBeInTheDocument();
  await act(async () => {
    finishSave({ ...tableSetup, issued_table_qr_tokens: issuedTokens });
    await Promise.resolve();
  });
  expect(
    screen.queryByRole('button', { name: /ดาวน์โหลดรหัสลับ/ }),
  ).not.toBeInTheDocument();
});

it('saves current service modes when returning to the profile', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  const profile = {
    organization: {
      name: 'ร้าน',
      code: 'SHOP',
      business_type: 'RESTAURANT',
      contact_email: '',
      contact_phone: '0812345678',
      address: standardAddress,
    },
    branch: { name: 'สาขา', code: 'MAIN', address: '', phone: '', email: '' },
    service_modes: { dine_in: true, takeaway: true, delivery: false },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'services',
    profile,
    services: profile.service_modes,
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue(
      profile.organization.name,
    ),
  );
  // Organization-level setup offers Pickup as its own service mode.
  expect(screen.getByLabelText('สั่งล่วงหน้าแล้วมารับ')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('เดลิเวอรี'));
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByRole('heading', { name: 'การชำระเงิน' });
  fireEvent.click(screen.getByRole('button', { name: /ย้อนกลับ/ }));
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/org-1/restaurant/setup/profile',
      expect.objectContaining({
        body: expect.objectContaining({
          service_modes: { dine_in: true, takeaway: true, delivery: true },
        }),
      }),
    ),
  );
});

it('saves Pickup alone for organization setup without needing a table', async () => {
  mocks.branchID = '';
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({ ...setupState, current_step: 'services' });
  renderSetup(['/setup'], true);
  await screen.findByLabelText('Pickup');
  fireEvent.change(screen.getByLabelText('Store name'), {
    target: { value: 'Test restaurant' },
  });
  fillRequiredContactAndAddress(true);
  fireEvent.click(screen.getByLabelText('Dine in'));
  fireEvent.click(screen.getByLabelText('Takeaway'));
  fireEvent.click(screen.getByLabelText('Pickup'));
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
  await screen.findByRole('heading', { name: 'Payments' });
  const modes = {
    dine_in: false,
    takeaway: false,
    delivery: false,
    pickup: true,
  };
  for (const step of ['profile', 'services']) {
    expect(mocks.request).toHaveBeenCalledWith(
      `/organizations/org-1/restaurant/setup/${step}`,
      expect.objectContaining({
        body: expect.objectContaining({ service_modes: modes }),
      }),
    );
  }
});

it('prevents editing until the initial saved profile has loaded', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  let resolveSetup!: (value: unknown) => void;
  mocks.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveSetup = resolve;
      }),
  );
  renderSetup();
  expect(screen.getByLabelText('ชื่อร้าน')).toBeDisabled();
  resolveSetup({
    ...setupState,
    profile: {
      organization: {
        name: 'ร้านเดิม',
        code: 'SAVED',
        business_type: 'RESTAURANT',
        contact_email: 'saved@example.test',
        contact_phone: '',
        address: '',
      },
      branch: { name: 'สาขา', code: 'MAIN', address: '', phone: '', email: '' },
      service_modes: { dine_in: true, takeaway: true, delivery: false },
    },
  });
  await waitFor(() => expect(screen.getByLabelText('ชื่อร้าน')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ชื่อใหม่' },
  });
  expect(screen.queryByLabelText('อีเมลร้าน')).not.toBeInTheDocument();
});

it.each(['user', 'organization'])(
  'clears dirty wizard data when %s changes',
  async (scope) => {
    mocks.context = {
      organization: { id: 'org-1' },
      membership: { role: 'OWNER' },
    };
    const view = renderSetup();
    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
      target: { value: 'ข้อมูลเดิม' },
    });
    if (scope === 'user') mocks.userID = 'another-user';
    if (scope === 'organization')
      mocks.context = {
        organization: { id: 'org-2' },
        membership: { role: 'OWNER' },
      };
    view.refreshView();
    await waitFor(() =>
      expect(screen.getByLabelText('ชื่อร้าน')).not.toHaveValue('ข้อมูลเดิม'),
    );
  },
);

it('keeps wizard data when only the selected branch changes', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  const view = renderSetup();
  await waitFor(() => expect(mocks.request).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ข้อมูลเดิม' },
  });
  // Setup is organization-only, so a branch switch must not reset it.
  mocks.branchID = 'branch-2';
  view.refreshView();
  expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ข้อมูลเดิม');
});

it('does not select or save a newly created store after the user changes', async () => {
  mocks.role = null;
  let finishCreation!: (value: unknown) => void;
  mocks.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishCreation = resolve;
      }),
  );
  const view = renderSetup();
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านเดิม' },
  });

  fillRequiredContactAndAddress(false);
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
  mocks.userID = 'another-user';
  view.refreshView();
  finishCreation({
    organization: { id: 'created-org' },
    branches: [{ id: 'created-branch' }],
  });
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1));
  await Promise.resolve();
  expect(mocks.select).not.toHaveBeenCalled();
  expect(mocks.request).toHaveBeenCalledTimes(1);
});

it('saves the profile before a refreshed organization selection remounts the wizard', async () => {
  mocks.role = null;
  mocks.request.mockImplementation((path: string) =>
    path === '/organizations'
      ? Promise.resolve({
          organization: { id: 'new-org' },
          branches: [{ id: 'branch' }],
        })
      : Promise.resolve({ ...setupState }),
  );
  const view = renderSetup();
  mocks.refresh.mockImplementation(async () => {
    mocks.role = 'OWNER';
    mocks.context = {
      organization: { id: 'new-org' },
      membership: { role: 'OWNER' },
    };
    view.refreshView();
  });
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านใหม่' },
  });

  fillRequiredContactAndAddress(false);
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/new-org/restaurant/setup/profile',
      expect.objectContaining({ method: 'PUT' }),
    ),
  );
});

it('moves a new store to payments after the auto-created main branch is selected', async () => {
  // POST /organizations still creates a main branch; setup saves at restaurant
  // level, so the wizard must keep reading restaurant level after the refresh.
  mocks.role = null;
  mocks.context = null;
  mocks.branchID = '';
  const saved = { current: false };
  mocks.request.mockImplementation(async (path: string) => {
    if (path === '/organizations')
      return {
        organization: { id: 'new-org' },
        branches: [{ id: 'main-branch' }],
      };
    if (path.includes('branch_id='))
      return { ...setupState, current_step: 'profile', steps: [] };
    if (path.includes('/restaurant/setup/')) {
      saved.current = true;
      return { ...setupState, current_step: 'payments' };
    }
    return {
      ...setupState,
      current_step: saved.current ? 'payments' : 'profile',
    };
  });
  const view = renderSetup();
  mocks.refresh.mockImplementation(async () => {
    mocks.role = 'OWNER';
    mocks.context = {
      organization: { id: 'new-org' },
      membership: { role: 'OWNER' },
    };
    mocks.branchID = 'main-branch';
    view.refreshView();
  });
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านใหม่' },
  });
  fillRequiredContactAndAddress(false);
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));

  expect(
    await screen.findByRole('heading', { level: 2, name: 'การชำระเงิน' }),
  ).toBeInTheDocument();
  expect(
    mocks.request.mock.calls.some(([path]) =>
      String(path).includes('branch_id='),
    ),
  ).toBe(false);
});

it('leaves existing menu items untouched when saving payment settings', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'payments',
    menu: {
      categories: [{ id: 'category', name: 'Food' }],
      items: [
        {
          product_id: 'product',
          variant_id: 'variant',
          category_id: 'category',
          sku: 'EXISTING',
          name: 'Rice',
          price: '45.00',
          category: 'Food',
        },
      ],
    },
  });
  renderSetup();
  await screen.findByRole('heading', { level: 2, name: 'การชำระเงิน' });
  expect(screen.queryByLabelText('ชื่อเมนูแรก')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกและถัดไป' }));
  await screen.findByRole('button', { name: 'เปิดใช้งานร้าน' });
  expect(
    mocks.request.mock.calls
      .filter(([, options]) => options?.method === 'PUT')
      .map(([path]) => path),
  ).toEqual([
    '/organizations/org-1/restaurant/setup/payments',
    '/organizations/org-1/restaurant/setup/orders',
  ]);
});

it('preserves server table and zone codes on save', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'tables',
    tables: {
      zones: [
        { code: 'PATIO', name: 'นอกอาคาร' },
        { code: 'INSIDE', name: 'ในอาคาร' },
      ],
      tables: [
        {
          code: 'P-8',
          name: 'แปด',
          zone: 'นอกอาคาร',
          zone_code: 'PATIO',
          seats: 4,
        },
        {
          code: 'I-3',
          name: 'สาม',
          zone: 'ในอาคาร',
          zone_code: 'INSIDE',
          seats: 2,
        },
      ],
      qr_enabled: true,
    },
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1')).toHaveValue('แปด'),
  );
  expect(screen.queryByLabelText('ชื่อโซน 1')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('ชื่อ/เลขโต๊ะ 1'), {
    target: { value: 'โต๊ะแปด' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/org-1/restaurant/setup/tables',
      expect.objectContaining({
        body: expect.objectContaining({
          zones: [
            { code: 'PATIO', name: 'นอกอาคาร' },
            { code: 'INSIDE', name: 'ในอาคาร' },
          ],
          tables: [
            { code: 'P-8', name: 'โต๊ะแปด', zone_code: 'PATIO', seats: 4 },
            { code: 'I-3', name: 'สาม', zone_code: 'INSIDE', seats: 2 },
          ],
        }),
      }),
    ),
  );
});

function fillRequiredContactAndAddress(english = false) {
  fireEvent.change(
    screen.getByLabelText(
      english ? 'Store phone number' : 'หมายเลขโทรศัพท์ร้าน',
    ),
    { target: { value: '0812345678' } },
  );
  fireEvent.change(
    screen.getByLabelText(
      english ? 'House number / store address' : 'บ้านเลขที่ / เลขที่ตั้งร้าน',
    ),
    { target: { value: '99/9' } },
  );
  fireEvent.change(screen.getByLabelText(english ? 'Province' : 'จังหวัด'), {
    target: { value: 'กรุงเทพมหานคร' },
  });
  fireEvent.change(
    screen.getByLabelText(english ? 'District' : 'อำเภอ / เขต'),
    { target: { value: 'พระนคร' } },
  );
  fireEvent.change(
    screen.getByLabelText(english ? 'Subdistrict' : 'ตำบล / แขวง'),
    { target: { value: 'พระบรมมหาราชวัง' } },
  );
}

async function completeProfile() {
  if (!mocks.context)
    mocks.request.mockResolvedValueOnce({ organization: { id: 'new-org' } });
  if (mocks.context)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /บันทึกและถัดไป/ }),
      ).toBeEnabled(),
    );
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านตัวอย่าง' },
  });
  fireEvent.change(screen.getByLabelText('หมายเลขโทรศัพท์ร้าน'), {
    target: { value: '0812345678' },
  });
  fireEvent.change(screen.getByLabelText('จังหวัด'), {
    target: { value: 'กรุงเทพมหานคร' },
  });
  fireEvent.change(screen.getByLabelText('อำเภอ / เขต'), {
    target: { value: 'พระนคร' },
  });
  fireEvent.change(screen.getByLabelText('ตำบล / แขวง'), {
    target: { value: 'พระบรมมหาราชวัง' },
  });

  fireEvent.change(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน'), {
    target: { value: '99/9 หมู่ 3' },
  });

  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByText('ขั้นตอนที่ 2 จาก 3');
}

async function completeServicesAndTables() {
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByText('ขั้นตอนที่ 3 จาก 3');
}

it('keeps setup within one named main region with a clear page heading', () => {
  renderSetup();

  const main = screen.getByRole('main', { name: 'เริ่มต้นใช้งานร้านอาหาร' });
  expect(within(main).getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(
    within(main).getByRole('heading', {
      level: 1,
      name: 'เริ่มต้นใช้งานร้านอาหาร',
    }),
  ).toBeVisible();
  expect(
    within(main).getByRole('heading', { level: 2, name: 'ร้านและบริการ' }),
  ).toBeVisible();
  expect(within(main).getByLabelText('ชื่อร้าน')).toBeVisible();
});

it('renders three accessible steps and keeps the first step blocked by validation', () => {
  renderSetup();

  const progress = screen.getByRole('complementary', {
    name: 'ความคืบหน้าการตั้งค่า',
  });
  const steps = within(progress).getAllByRole('listitem');
  expect(steps).toHaveLength(3);
  const names = ['ร้านและบริการ', 'การชำระเงิน', 'ตรวจสอบความพร้อม'];
  steps.forEach((item, index) => {
    const button = within(item).getByRole('button', {
      name: new RegExp(names[index]),
    });
    if (index === 0) {
      expect(button).toHaveAttribute('aria-current', 'step');
      expect(button).toBeEnabled();
    } else {
      expect(button).not.toHaveAttribute('aria-current');
      expect(button).toBeDisabled();
    }
  });
  expect(screen.getByText('ขั้นตอนที่ 1 จาก 3')).toBeInTheDocument();
  expect(screen.getAllByText('ร้านและบริการ').length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: /บันทึกและถัดไป/ })).toBeEnabled();

  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));

  expect(screen.getByLabelText('ชื่อร้าน')).toHaveAccessibleDescription(
    'กรอกชื่อร้านให้ครบ',
  );
  expect(screen.getByText('ขั้นตอนที่ 1 จาก 3')).toBeInTheDocument();
});

it('supports forward and backward navigation while preserving values', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  renderSetup();
  await completeProfile();

  expect(screen.getByRole('heading', { name: 'การชำระเงิน' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /ย้อนกลับ/ }));
  expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ร้านตัวอย่าง');
  expect(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน')).toHaveValue(
    '99/9 หมู่ 3',
  );
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByRole('heading', { name: 'การชำระเงิน' });
});

it('disables editing and navigation while saving a step', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  let finishSave!: (value: unknown) => void;
  mocks.request.mockImplementation(
    (path: string, options?: { method?: string }) =>
      options?.method === 'PUT' && path.endsWith('/profile')
        ? new Promise((resolve) => {
            finishSave = resolve;
          })
        : Promise.resolve({ ...setupState }),
  );
  renderSetup();
  await waitFor(() => expect(screen.getByLabelText('ชื่อร้าน')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านตัวอย่าง' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));

  expect(
    await screen.findByRole('button', { name: /กำลังบันทึก/ }),
  ).toBeDisabled();
  expect(screen.getByLabelText('ชื่อร้าน')).toBeDisabled();
  expect(screen.getByRole('button', { name: /ย้อนกลับ/ })).toBeDisabled();
  const progress = screen.getByRole('complementary', {
    name: 'ความคืบหน้าการตั้งค่า',
  });
  expect(
    within(progress)
      .getAllByRole('button')
      .every((button) => button.hasAttribute('disabled')),
  ).toBe(true);
  expect(
    mocks.request.mock.calls.filter(
      ([path, options]) =>
        path.endsWith('/profile') && options?.method === 'PUT',
    ),
  ).toHaveLength(1);

  await act(async () => {
    finishSave({ ...setupState });
  });
  expect(
    await screen.findByRole('heading', { name: 'การชำระเงิน' }),
  ).toBeVisible();
});

it('shows card payments as unavailable instead of allowing false completion', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  renderSetup();
  await completeProfile();
  const card = screen.getByLabelText(/บัตรเครดิต/);
  expect(card).toBeDisabled();
  expect(screen.getByText(/รอเชื่อมต่อผู้ให้บริการ/)).toBeInTheDocument();
  const promptPay = screen.getByLabelText(/PromptPay/);
  expect(promptPay).toBeDisabled();
  expect(screen.getByText(/ยังไม่ได้เชื่อม Stripe/)).toBeInTheDocument();
});

it('recovers from initial setup loading errors with retry before editing', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockRejectedValueOnce(new Error('โหลดข้อมูลไม่สำเร็จ'));
  renderSetup();

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'โหลดข้อมูลไม่สำเร็จ',
  );
  expect(screen.getByLabelText('ชื่อร้าน')).toBeDisabled();
  mocks.request.mockResolvedValueOnce({ ...setupState });
  fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));

  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByLabelText('ชื่อร้าน')).toBeEnabled());
});

it('does not write menu data when revisiting payment settings', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'payments',
    menu: { categories: [], items: [] },
  });
  renderSetup();
  await screen.findByRole('heading', { level: 2, name: 'การชำระเงิน' });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกและถัดไป' }));
  await screen.findByRole('button', { name: 'เปิดใช้งานร้าน' });
  fireEvent.click(screen.getByRole('button', { name: 'ย้อนกลับ' }));
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกและถัดไป' }));
  await screen.findByRole('button', { name: 'เปิดใช้งานร้าน' });
  expect(
    mocks.request.mock.calls.some(([path]) => path.endsWith('/menu')),
  ).toBe(false);
  const payments = mocks.request.mock.calls.filter(([path]) =>
    path.endsWith('/payments'),
  );
  // Unchanged payments are saved once; revisiting does not resend them.
  expect(payments).toHaveLength(1);
  expect(payments[0][1].body).toMatchObject({
    cash: true,
    bank_transfer: false,
  });
});

it('requires cash and no longer offers bank transfer during setup', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'payments',
  });
  renderSetup();
  await screen.findByRole('heading', { level: 2, name: 'การชำระเงิน' });
  const cash = screen.getByRole('checkbox', { name: /เงินสด/ });
  expect(cash).toBeChecked();
  expect(cash).toBeDisabled();
  expect(
    screen.queryByRole('checkbox', { name: /โอนเงิน/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกและถัดไป' }));
  await screen.findByRole('button', { name: 'เปิดใช้งานร้าน' });
  const payments = mocks.request.mock.calls.filter(([path]) =>
    path.endsWith('/payments'),
  );
  expect(payments.at(-1)?.[1].body).toMatchObject({
    cash: true,
    bank_transfer: false,
  });
});

it('resumes legacy menu progress at payment settings without showing menu fields', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'menu',
    menu: { categories: [], items: [] },
  });
  renderSetup();
  expect(
    await screen.findByRole('heading', { level: 2, name: 'การชำระเงิน' }),
  ).toBeVisible();
  expect(screen.queryByLabelText('ชื่อเมนูแรก')).not.toBeInTheDocument();
  expect(
    screen.getByRole('complementary', { name: 'ความคืบหน้าการตั้งค่า' }),
  ).not.toHaveTextContent('เมนูและรับเงิน');
});

it('never enables activation when server readiness is false', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'review',
    readiness: {
      ready: false,
      incomplete: [
        { key: 'other', label: 'ข้อกำหนด', reason: 'ยังไม่ผ่านการตรวจสอบ' },
      ],
    },
  });
  renderSetup();
  expect(
    await screen.findByRole('button', { name: /เปิดใช้งานร้าน/ }),
  ).toBeDisabled();
  expect(screen.getByText(/ยังไม่ผ่านการตรวจสอบ/)).toBeInTheDocument();
});

it('resumes service modes from the flat backend response', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'services',
    services: { dine_in: false, takeaway: true, delivery: true },
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ทานที่ร้าน')).not.toBeChecked(),
  );
  expect(screen.getByLabelText('ซื้อกลับบ้าน')).toBeChecked();
  expect(screen.getByLabelText('เดลิเวอรี')).toBeChecked();
});

it('does not validate legacy menu prices when saving payment settings', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'payments',
    menu: {
      categories: [{ name: 'Food' }],
      items: [{ name: 'Rice', price: '1.234', category: 'Food' }],
    },
  });
  renderSetup();
  await screen.findByRole('heading', { level: 2, name: 'การชำระเงิน' });
  fireEvent.click(screen.getByRole('button', { name: 'บันทึกและถัดไป' }));
  await screen.findByRole('button', { name: 'เปิดใช้งานร้าน' });
  expect(
    screen.queryByText('กรอกหมวดหมู่ เมนู และราคาที่ถูกต้อง'),
  ).not.toBeInTheDocument();
  expect(
    mocks.request.mock.calls.some(([path]) => path.endsWith('/menu')),
  ).toBe(false);
});

it('shows required payment prerequisites and keeps activation disabled without a menu', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'review',
    menu: { categories: [], items: [] },
    readiness: {
      ready: false,
      incomplete: [
        {
          key: 'payments',
          label: 'Payments',
          reason: 'Choose a payment method',
        },
      ],
    },
  });
  renderSetup();
  const activate = await screen.findByRole('button', {
    name: 'เปิดใช้งานร้าน',
  });
  expect(screen.getByText(/Payments: Choose a payment method/)).toBeVisible();
  expect(activate).toBeDisabled();
  fireEvent.submit(activate.closest('form')!);
  expect(
    mocks.request.mock.calls.some(([path]) => path.endsWith('/complete')),
  ).toBe(false);
});

it('adds valid ordering hours to the launch request and blocks overlapping windows', async () => {
  mocks.branchID = '';
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockImplementation((path: string) =>
    Promise.resolve({
      ...setupState,
      current_step: 'review',
      completed: path.endsWith('/setup/complete'),
    }),
  );
  renderSetup(['/setup'], true);
  const launch = await screen.findByRole('button', { name: 'Open store' });
  fireEvent.click(
    screen.getByRole('checkbox', { name: 'Set ordering hours now' }),
  );
  fireEvent.change(screen.getByLabelText('Opens at'), {
    target: { value: '09:00' },
  });
  fireEvent.change(screen.getByLabelText('Closes at'), {
    target: { value: '18:00' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Add window' }));
  fireEvent.change(screen.getAllByLabelText('Opens at')[1], {
    target: { value: '17:00' },
  });
  fireEvent.change(screen.getAllByLabelText('Closes at')[1], {
    target: { value: '19:00' },
  });
  fireEvent.click(launch);
  expect(await screen.findByText(/avoid overlapping windows/)).toBeVisible();
  expect(
    mocks.request.mock.calls.some(([path]) => path.endsWith('/setup/complete')),
  ).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Remove window 2' }));
  fireEvent.click(launch);
  await waitFor(() =>
    expect(mocks.request).toHaveBeenCalledWith(
      '/organizations/org-1/restaurant/setup/complete',
      expect.objectContaining({
        body: {
          ordering_hours: {
            weekly_windows: [{ weekday: 1, start: '09:00', end: '18:00' }],
          },
        },
      }),
    ),
  );
});

it('does not infer server readiness from an empty prerequisite list', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'review',
    ready: false,
    readiness: { ready: false, incomplete: [] },
  });
  renderSetup();
  expect(
    await screen.findByRole('button', { name: /เปิดใช้งานร้าน/ }),
  ).toBeDisabled();
  expect(screen.getByText('ยังตั้งค่าไม่ครบ')).toBeInTheDocument();
});

it('does not activate with contradictory server readiness', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'review',
    readiness: {
      ready: true,
      incomplete: [
        { key: 'menu', label: 'Menu', reason: 'Publish a menu item' },
      ],
    },
  });
  renderSetup();
  expect(
    await screen.findByRole('button', { name: /เปิดใช้งานร้าน/ }),
  ).toBeDisabled();
  expect(screen.getByText(/Publish a menu item/)).toBeInTheDocument();
});

it.each([
  [403, 'MFA_REQUIRED', 'Open two-step verification (new tab)'],
  [401, 'UNAUTHENTICATED', 'Sign in again'],
])(
  'recovers completion denial %s without changing its operation key',
  async (status, code, link) => {
    mocks.branchID = '';
    mocks.context = {
      organization: { id: 'org-1' },
      membership: { role: 'OWNER' },
    };
    const keys: string[] = [];
    mocks.request.mockImplementation(
      (path: string, options?: { key?: string }) => {
        if (path.endsWith('/setup/complete')) {
          keys.push(options!.key!);
          return keys.length === 1
            ? Promise.reject(
                new ApiError(status, 'Verify account', undefined, code),
              )
            : Promise.resolve({ ...setupState, ready: true, completed: true });
        }
        return Promise.resolve({ ...setupState, current_step: 'review' });
      },
    );
    const view = renderSetup(['/setup'], true);
    fireEvent.click(await screen.findByRole('button', { name: 'Open store' }));
    expect(await screen.findByRole('link', { name: link })).toHaveAttribute(
      'href',
      status === 403 ? '/security' : '/login?returnTo=%2Fsetup',
    );
    expect(keys).toHaveLength(1);
    expect(screen.getByText('Store ready to open')).toBeVisible();
    if (status === 401) {
      fireEvent.click(screen.getByRole('link', { name: link }));
      view.unmount();
      renderSetup(['/setup'], true);
      await screen.findByRole('button', { name: 'Open store' });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Open store' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).toBe(keys[0]);
    await screen.findByRole('heading', { name: 'Settings' });
    expect(
      Object.keys(sessionStorage).some((name) =>
        name.startsWith('smartpos-completion:'),
      ),
    ).toBe(false);
  },
);

it.each(['unavailable', 'discarded', 'corrupt'])(
  'does not send completion when recovery storage is %s',
  async (failure) => {
    mocks.branchID = '';
    mocks.context = {
      organization: { id: 'org-1' },
      membership: { role: 'OWNER' },
    };
    mocks.request.mockResolvedValue({ ...setupState, current_step: 'review' });
    renderSetup(['/setup'], true);
    const complete = await screen.findByRole('button', { name: 'Open store' });
    let restore = () => {};
    if (failure === 'corrupt') {
      reserveCompletionKey(
        'user',
        { organizationID: 'org-1', branchID: '' },
        setupKey,
      );
      sessionStorage.setItem(sessionStorage.key(0)!, 'corrupt');
    } else {
      const spy = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementationOnce(() => {
          if (failure === 'unavailable') throw new Error('denied');
        });
      restore = () => spy.mockRestore();
    }
    fireEvent.click(complete);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'no open-store request was sent',
    );
    expect(
      mocks.request.mock.calls.some(([path]) => path.endsWith('/complete')),
    ).toBe(false);
    restore();
  },
);

it('retains an uncertain completion key through remount and only clears confirmed success', async () => {
  mocks.branchID = '';
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  const keys: string[] = [];
  mocks.request.mockImplementation(
    (path: string, options?: { key?: string }) => {
      if (path.endsWith('/complete')) {
        keys.push(options!.key!);
        if (keys.length === 1)
          return Promise.reject(new TypeError('Network unavailable'));
        return Promise.resolve({ ...setupState, completed: keys.length === 3 });
      }
      return Promise.resolve({ ...setupState, current_step: 'review' });
    },
  );
  const view = renderSetup(['/setup'], true);
  fireEvent.click(await screen.findByRole('button', { name: 'Open store' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Network unavailable',
  );
  view.unmount();
  renderSetup(['/setup'], true);
  fireEvent.click(await screen.findByRole('button', { name: 'Open store' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The server has not confirmed the store is ready',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open store' }));
  await screen.findByRole('heading', { name: 'Settings' });
  expect(keys).toHaveLength(3);
  expect(new Set(keys).size).toBe(1);
  expect(
    Object.keys(sessionStorage).some((name) =>
      name.startsWith('smartpos-completion:'),
    ),
  ).toBe(false);
});

it('completes readiness review once and returns to settings', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockImplementation((path: string) => {
    if (path === '/organizations/org-1/restaurant/setup/complete')
      return Promise.resolve({ ...setupState, ready: true, completed: true });
    return Promise.resolve({ ...setupState });
  });
  renderSetup();
  await completeProfile();
  await completeServicesAndTables();
  await screen.findByText('ขั้นตอนที่ 3 จาก 3');
  await screen.findByRole('button', { name: /เปิดใช้งานร้าน/ });

  expect(await screen.findByText('ร้านพร้อมเปิดใช้งาน')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /เปิดใช้งานร้าน/ }));

  expect(
    await screen.findByRole('heading', { name: 'Settings' }),
  ).toBeInTheDocument();
  expect(
    mocks.request.mock.calls.filter(
      ([path]) => path === '/organizations/org-1/restaurant/setup/complete',
    ),
  ).toHaveLength(1);
  expect(
    mocks.request.mock.calls.some(([path]) =>
      String(path).includes('branch_id='),
    ),
  ).toBe(false);
});

it('completes restaurant setup without a branch and returns to table management', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockImplementation(async (path: string) => ({
    ...setupState,
    current_step: 'review',
    completed: path.endsWith('/complete'),
  }));
  renderSetup(['/setup?returnTo=%2Fsettings%2Ftables'], true);
  fireEvent.click(await screen.findByRole('button', { name: 'Open store' }));

  expect(
    await screen.findByRole('heading', { name: 'Tables and QR' }),
  ).toBeVisible();
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup',
    expect.anything(),
  );
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/complete',
    expect.objectContaining({ body: {} }),
  );
  expect(mocks.request.mock.calls.map(([path]) => path)).not.toContain(
    '/organizations/org-1/restaurant/setup?branch_id=branch',
  );
});

it('does not offer setup to an account outside the configured store', () => {
  mocks.storeMode = 'single';
  mocks.role = null;
  renderSetup();

  expect(screen.queryByLabelText('ชื่อร้าน')).not.toBeInTheDocument();
  expect(mocks.request).not.toHaveBeenCalled();
});

it.each(['MANAGER', 'CASHIER', 'INVENTORY_STAFF', 'PURCHASING_STAFF'])(
  'redirects non-owner role %s away from setup',
  (role) => {
    mocks.role = role;
    mocks.context = { organization: { id: 'org-1' }, membership: { role } };
    renderSetup();
    expect(screen.getByText('บัญชี')).toBeInTheDocument();
  },
);

it('renders standalone form layout without backoffice sidebar or hero panel', () => {
  mocks.role = null;
  renderSetup();

  expect(document.querySelector('aside.sidebar')).not.toBeInTheDocument();
  const topbar = document.querySelector('header.topbar.setup-topbar');
  expect(topbar).toBeInTheDocument();
  expect(
    document.querySelector('.topbar .breadcrumb strong'),
  ).toHaveTextContent('เริ่มต้นใช้งานร้านอาหาร');
  expect(topbar?.querySelector('.workspace-area-link')).not.toBeInTheDocument();
  expect(topbar?.querySelector('.tag')).not.toBeInTheDocument();
  expect(
    within(topbar as HTMLElement).queryByText('ดูหน้าร้าน'),
  ).not.toBeInTheDocument();
  expect(
    within(topbar as HTMLElement).queryByText('เจ้าของร้าน'),
  ).not.toBeInTheDocument();

  const stepper = screen.getByRole('complementary', {
    name: 'ความคืบหน้าการตั้งค่า',
  });
  expect(stepper).toHaveClass('setup-top-stepper');
  expect(stepper).not.toHaveClass('visually-hidden');
  expect(stepper.querySelector('.setup-top-stepper-line')).toBeInTheDocument();
  const badges = Array.from(
    stepper.querySelectorAll('.setup-top-step-badge'),
  ).map((el) => el.textContent?.trim());
  expect(badges).toEqual(['1', '2', '3']);
  const layout = document.querySelector('.setup-layout');
  expect(layout).not.toBeNull();
  expect(
    stepper.compareDocumentPosition(layout!) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(within(stepper).getByText('ตั้งค่าข้อมูลพื้นฐาน')).toBeVisible();
  expect(within(stepper).getByText('ตรวจทานและเริ่มใช้งาน')).toBeVisible();

  expect(
    screen.queryByRole('complementary', {
      name: 'จุดเด่นและบริการ VELOPOS',
    }),
  ).not.toBeInTheDocument();
  expect(document.querySelector('.setup-hero-card')).not.toBeInTheDocument();

  expect(screen.getByPlaceholderText('เช่น ร้านอาหารของคุณ')).toBeVisible();
  expect(
    screen.queryByPlaceholderText('เช่น contact@velocafe.com'),
  ).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText('เช่น 081-234-5678')).toBeVisible();
  expect(screen.getByPlaceholderText('เช่น 99/9 หมู่ 3 ถนน...')).toBeVisible();
  expect(
    screen.getByPlaceholderText(
      'เช่น ร้านอาหารและคาเฟ่ อาหารไทย เครื่องดื่ม และเบเกอรี่',
    ),
  ).toBeVisible();
  expect(document.querySelector('.setup-select-overlay')).toBeNull();
  expect(
    screen.getByText(
      /คุณสามารถแก้ไขข้อมูลเหล่านี้ได้ในภายหลัง เช่น ชื่อร้าน ที่อยู่ รูปภาพ และคำอธิบายร้าน/,
    ),
  ).toBeVisible();
  expect(screen.getByText('ถัดไป')).toBeVisible();
});

it('saves a manually edited first-step address without coordinates', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'profile',
    location: undefined,
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ร้านเดิม'),
  );
  expect(screen.queryByText(/OpenStreetMap/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /ยืนยันตำแหน่ง|ตำแหน่งปัจจุบัน/ }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน'), {
    target: { value: '99/9 หมู่ 3' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByRole('heading', { name: 'การชำระเงิน' });
  const profileCall = mocks.request.mock.calls.find(
    ([path, options]) =>
      path.endsWith('/setup/profile') && options?.method === 'PUT',
  );
  expect(profileCall).toBeDefined();
  expect(profileCall![1].body.organization.address).toBe(
    standardAddress.replace('99/9,', '99/9 หมู่ 3,'),
  );
  expect(profileCall![1].body).not.toHaveProperty('location');
});

it('allows review without legacy location coordinates', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'review',
    location: undefined,
  });
  renderSetup(['/setup'], true);
  expect(await screen.findByText('Store ready to open')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Open store' })).toBeEnabled();
});

it('resumes a legacy location step at the editable first screen', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'location',
    location: undefined,
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ร้านเดิม'),
  );
  expect(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน')).toBeVisible();
  expect(screen.getByText('ขั้นตอนที่ 1 จาก 3')).toBeVisible();
});

it('saves standard address fields in the existing profile contract and restores them on return', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'profile',
    location: undefined,
  });
  renderSetup();
  await waitFor(() =>
    expect(screen.getByLabelText('ชื่อร้าน')).toHaveValue('ร้านเดิม'),
  );
  fireEvent.change(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน'), {
    target: { value: '99/9' },
  });
  fireEvent.change(screen.getByLabelText('จังหวัด'), {
    target: { value: 'กรุงเทพมหานคร' },
  });
  fireEvent.change(screen.getByLabelText('อำเภอ / เขต'), {
    target: { value: '' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  expect(screen.getByLabelText('อำเภอ / เขต')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(
    mocks.request.mock.calls.filter(([, options]) => options?.method === 'PUT'),
  ).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('อำเภอ / เขต'), {
    target: { value: 'พระนคร' },
  });
  fireEvent.change(screen.getByLabelText('ตำบล / แขวง'), {
    target: { value: 'พระบรมมหาราชวัง' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  await screen.findByRole('heading', { name: 'การชำระเงิน' });
  expect(mocks.request).toHaveBeenCalledWith(
    '/organizations/org-1/restaurant/setup/profile',
    expect.objectContaining({
      body: expect.objectContaining({
        organization: expect.objectContaining({
          address:
            '99/9, แขวง พระบรมมหาราชวัง, เขต พระนคร, จังหวัด กรุงเทพมหานคร, รหัสไปรษณีย์ 10200',
        }),
      }),
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: /ย้อนกลับ/ }));
  expect(screen.getByLabelText('จังหวัด')).toHaveValue('กรุงเทพมหานคร');
  expect(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน')).toHaveValue(
    '99/9',
  );
});

it('requires visible profile fields but keeps description optional', async () => {
  renderSetup();
  expect(screen.getByLabelText('คำอธิบายร้าน')).not.toBeRequired();
  expect(screen.getByLabelText('หมายเลขโทรศัพท์ร้าน')).toBeRequired();
  expect(screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน')).toBeRequired();
  expect(screen.getByLabelText('จังหวัด')).toBeRequired();
  fireEvent.change(screen.getByLabelText('ชื่อร้าน'), {
    target: { value: 'ร้านใหม่' },
  });
  fireEvent.click(screen.getByRole('button', { name: /บันทึกและถัดไป/ }));
  expect(
    screen.getByLabelText('หมายเลขโทรศัพท์ร้าน'),
  ).toHaveAccessibleDescription('กรุณากรอกหมายเลขโทรศัพท์ร้าน');
  expect(
    screen.getByLabelText('บ้านเลขที่ / เลขที่ตั้งร้าน'),
  ).toHaveAccessibleDescription('กรอกบ้านเลขที่ / เลขที่ตั้งร้าน');
  expect(screen.getByLabelText('จังหวัด')).toHaveAccessibleDescription(
    'เลือกจังหวัด',
  );
  expect(
    mocks.request.mock.calls.filter(
      ([, options]) => options?.method === 'PUT' || options?.method === 'POST',
    ),
  ).toHaveLength(0);
});
it('blocks legacy review when required profile fields are missing', async () => {
  mocks.context = {
    organization: { id: 'org-1' },
    membership: { role: 'OWNER' },
  };
  mocks.request.mockResolvedValue({
    ...setupState,
    current_step: 'review',
    profile: {
      ...setupState.profile,
      organization: {
        ...setupState.profile.organization,
        contact_phone: '',
        address: '',
      },
    },
  });
  renderSetup(['/setup'], true);
  expect(
    await screen.findByRole('button', { name: 'Open store' }),
  ).toBeDisabled();
});

it('displays selected plan and 30-day free trial banner in setup when plan parameters are present', () => {
  const first = renderSetup(['/setup?plan=pro&billing=yearly']);

  const banner = screen.getByRole('region', { name: 'แพ็กเกจที่เลือก' });
  expect(within(banner).getByText('Pro · รายปี')).toBeVisible();
  expect(
    within(banner).getByText(
      /ช่วง Pilot Program: หลังตั้งค่าร้านครบ 3 ขั้นตอน ระบบจะเปิดสิทธิ์ทดลองใช้งานฟรี 30 วัน/,
    ),
  ).toBeVisible();
  expect(
    within(banner).getByRole('link', { name: 'เปลี่ยนแพ็กเกจ' }),
  ).toHaveAttribute('href', '/merchants/pricing?billing=yearly');

  first.unmount();
  renderSetup(['/setup?plan=unknown&billing=weekly']);
  expect(
    screen.queryByRole('region', { name: 'แพ็กเกจที่เลือก' }),
  ).not.toBeInTheDocument();
});

it('preserves selected plan parameters in unauthenticated setup auth links', () => {
  mocks.authStatus = 'anonymous';
  renderSetup(['/setup?plan=pro&billing=yearly'], true);

  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/login?returnTo=%2Fsetup%3Fplan%3Dpro%26billing%3Dyearly',
  );
  expect(
    screen.getByRole('link', { name: 'Register account' }),
  ).toHaveAttribute(
    'href',
    '/register?returnTo=%2Fsetup%3Fplan%3Dpro%26billing%3Dyearly',
  );
});
