import {
  QueryClient,
  QueryClientProvider,
  notifyManager,
} from '@tanstack/react-query';
import { act, fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import { render } from '../../test/render';
import { WorkspaceAreaGate } from './WorkspaceRouting';

const mocks = vi.hoisted(() => ({
  getSetup: vi.fn(),
  org: 'org-1',
  branch: 'branch-1',
  user: 'owner-1',
  role: 'OWNER',
  mfaRequired: false,
}));
vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: {
      status: 'authenticated',
      session: {
        user: { id: mocks.user, email_verified: true },
      },
    },
  }),
}));
vi.mock('../../app/OrganizationProvider', () => ({
  useOrganization: () => ({
    context: {
      organization: { id: mocks.org },
      membership: { role: mocks.role },
    },
    branchID: mocks.branch,
    loading: false,
    error: mocks.mfaRequired ? 'Verify MFA' : '',
    errorCode: mocks.mfaRequired ? 'MFA_REQUIRED' : undefined,
    storeMode: 'multi',
  }),
}));
vi.mock('../organization/setup-api', () => ({ getSetup: mocks.getSetup }));

beforeEach(() => {
  notifyManager.setScheduler(queueMicrotask);
  vi.clearAllMocks();
  mocks.org = 'org-1';
  mocks.branch = 'branch-1';
  mocks.user = 'owner-1';
  mocks.role = 'OWNER';
  mocks.mfaRequired = false;
  mocks.getSetup.mockResolvedValue({
    complete: false,
    readiness: { ready: true },
  });
});
it.each(['/workspace', '/dashboard', '/pos/checkout'])(
  'opens the MFA form directly when entering %s requires MFA',
  async (path) => {
    mocks.mfaRequired = true;
    mount(path);
    expect(
      await screen.findByRole('heading', { name: 'Verify your code' }),
    ).toBeInTheDocument();
    expect(mocks.getSetup).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('heading', { name: 'Working page' }),
    ).not.toBeInTheDocument();
  },
);
afterEach(() =>
  notifyManager.setScheduler((callback) => setTimeout(callback, 0)),
);

function mount(
  path = '/dashboard',
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const tree = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<WorkspaceAreaGate />}>
            <Route path="/workspace" element={<h1>Working page</h1>} />
            <Route
              path="/dashboard"
              element={
                <>
                  <h1>Working page</h1>
                  <input aria-label="Draft" />
                </>
              }
            />
            <Route path="/pos/checkout" element={<h1>Working page</h1>} />
            <Route path="/menu/*" element={<h1>Working page</h1>} />
            <Route path="/settings/tables" element={<h1>Tables and QR</h1>} />
            <Route
              path="/settings/storefront"
              element={<h1>Working page</h1>}
            />
            <Route path="/setup" element={<SetupDestination />} />
            <Route path="/help" element={<h1>Help</h1>} />
          </Route>
          <Route path="/security" element={<h1>Verify your code</h1>} />
          <Route path="/403" element={<h1>Forbidden</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, client, redraw: () => view.rerender(tree()) };
}

function SetupDestination() {
  const { search } = useLocation();
  return (
    <h1>
      {new URLSearchParams(search).get('returnTo') === '/settings/tables'
        ? 'Setup for Tables and QR'
        : 'Setup'}
    </h1>
  );
}

it.each(['/dashboard', '/pos/checkout', '/settings/storefront'])(
  'blocks incomplete setup through direct link %s even when ready',
  async (path) => {
    mount(path);
    expect(
      screen.queryByRole('heading', { name: 'Working page' }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: 'Setup' }),
    ).toBeInTheDocument();
    expect(mocks.getSetup).toHaveBeenCalledWith(
      { organizationID: 'org-1', branchID: 'branch-1' },
      expect.any(AbortSignal),
    );
  },
);

it('opens work for a new store whose restaurant setup is complete while its main branch is selected', async () => {
  mocks.getSetup.mockImplementation(async ({ branchID }) => ({
    complete: branchID === '',
  }));
  mount('/dashboard');
  expect(
    await screen.findByRole('heading', { name: 'Working page' }),
  ).toBeVisible();
  expect(mocks.getSetup).toHaveBeenCalledWith(
    { organizationID: 'org-1', branchID: '' },
    expect.any(AbortSignal),
  );
});

it('still opens work for an older store that only completed branch setup', async () => {
  mocks.getSetup.mockImplementation(async ({ branchID }) => ({
    complete: branchID === 'branch-1',
  }));
  mount('/dashboard');
  expect(
    await screen.findByRole('heading', { name: 'Working page' }),
  ).toBeVisible();
});

it('allows work only when the server reports completed setup', async () => {
  mocks.getSetup.mockResolvedValue({
    complete: true,
    readiness: { ready: false },
  });
  mount();
  expect(
    await screen.findByRole('heading', { name: 'Working page' }),
  ).toBeInTheDocument();
});

it.each([
  ['/menu', ''],
  ['/menu', 'legacy-branch'],
  ['/menu/categories', 'legacy-branch'],
])(
  'opens %s using organization setup with old branch selection %j',
  async (path, branch) => {
    mocks.branch = branch;
    mocks.getSetup.mockImplementation(async ({ branchID }) => {
      if (branchID) throw new ApiError(409, 'Legacy setup conflict');
      return { complete: true };
    });
    mount(path);
    expect(
      await screen.findByRole('heading', { name: 'Working page' }),
    ).toBeVisible();
    expect(mocks.getSetup).toHaveBeenCalledTimes(1);
    expect(mocks.getSetup).toHaveBeenCalledWith(
      { organizationID: 'org-1', branchID: '' },
      expect.any(AbortSignal),
    );
  },
);

it('still requires setup for a branchless restaurant with incomplete setup', async () => {
  mocks.branch = '';
  mount('/menu');
  expect(await screen.findByRole('heading', { name: 'Setup' })).toBeVisible();
  expect(mocks.getSetup).toHaveBeenCalledWith(
    { organizationID: 'org-1', branchID: '' },
    expect.any(AbortSignal),
  );
});

it('does not substitute old branch completion for incomplete restaurant setup', async () => {
  mocks.getSetup.mockImplementation(async ({ branchID }) => ({
    complete: branchID === 'branch-1',
  }));
  mount('/menu');
  expect(await screen.findByRole('heading', { name: 'Setup' })).toBeVisible();
  expect(mocks.getSetup).toHaveBeenCalledTimes(1);
  expect(mocks.getSetup).toHaveBeenCalledWith(
    { organizationID: 'org-1', branchID: '' },
    expect.any(AbortSignal),
  );
});

it('opens table management with completed restaurant setup even when a branch remains selected', async () => {
  mocks.getSetup.mockImplementation(async ({ branchID }) => {
    if (branchID) throw new ApiError(409, 'Legacy setup conflict');
    return { complete: true };
  });
  mount('/settings/tables');
  expect(
    await screen.findByRole('heading', { name: 'Tables and QR' }),
  ).toBeVisible();
  expect(mocks.getSetup).toHaveBeenCalledExactlyOnceWith(
    { organizationID: 'org-1', branchID: '' },
    expect.any(AbortSignal),
  );
});

it('sends table management to restaurant setup when only the old branch is complete', async () => {
  mocks.getSetup.mockImplementation(async ({ branchID }) => ({
    complete: branchID === 'branch-1',
  }));
  mount('/settings/tables');
  expect(
    await screen.findByRole('heading', { name: 'Setup for Tables and QR' }),
  ).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: 'Tables and QR' }),
  ).not.toBeInTheDocument();
});

it('does not mount work while completion is unknown', async () => {
  let resolve!: (value: { complete: boolean }) => void;
  mocks.getSetup.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  mount();
  expect(
    screen.queryByRole('heading', { name: 'Working page' }),
  ).not.toBeInTheDocument();
  // The restaurant check runs first, then the older branch check.
  await act(async () => resolve({ complete: false }));
  await act(async () => resolve({ complete: false }));
  expect(
    await screen.findByRole('heading', { name: 'Setup' }),
  ).toBeInTheDocument();
});

it('fails closed on lookup error and recovers on retry', async () => {
  mocks.getSetup.mockRejectedValueOnce(new Error('Setup unavailable'));
  mocks.getSetup.mockResolvedValue({ complete: true });
  mount();
  expect(await screen.findByText('Setup unavailable')).toBeInTheDocument();
  expect(
    screen.queryByRole('heading', { name: 'Working page' }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button'));
  expect(
    await screen.findByRole('heading', { name: 'Working page' }),
  ).toBeInTheDocument();
});

it.each(['org', 'branch', 'user'] as const)(
  'does not reuse another %s completion',
  async (key) => {
    mocks.getSetup.mockResolvedValue({ complete: true });
    const view = mount();
    await screen.findByRole('heading', { name: 'Working page' });
    mocks.getSetup.mockImplementation(() => new Promise(() => {}));
    mocks[key] = 'other';
    view.redraw();
    expect(
      screen.queryByRole('heading', { name: 'Working page' }),
    ).not.toBeInTheDocument();
  },
);

it.each(['/setup', '/help'])(
  'keeps recovery route %s reachable without lookup',
  async (path) => {
    mount(path);
    expect(await screen.findByRole('heading')).toHaveTextContent(
      path === '/help' ? 'Help' : 'Setup',
    );
    expect(mocks.getSetup).not.toHaveBeenCalled();
  },
);

it('denies non-owners without requesting setup', async () => {
  mocks.role = 'CASHIER';
  mount();
  expect(
    await screen.findByRole('heading', { name: 'Forbidden' }),
  ).toBeInTheDocument();
  expect(mocks.getSetup).not.toHaveBeenCalled();
});

it('keeps unsaved work mounted during a background completion check', async () => {
  mocks.getSetup.mockResolvedValue({ complete: true });
  const view = mount();
  fireEvent.change(await screen.findByLabelText('Draft'), {
    target: { value: 'Unsaved work' },
  });
  mocks.getSetup.mockImplementation(() => new Promise(() => {}));
  await act(async () => {
    void view.client.invalidateQueries({ queryKey: ['restaurant-setup'] });
  });
  expect(screen.getByLabelText('Draft')).toHaveValue('Unsaved work');
});

it('revalidates cached completion before mounting a new workspace', async () => {
  const client = new QueryClient();
  client.setQueryData(['restaurant-setup', 'owner-1', 'org-1', 'branch-1'], {
    complete: true,
  });
  mocks.getSetup.mockImplementation(() => new Promise(() => {}));
  mount('/dashboard', client);
  expect(
    screen.queryByRole('heading', { name: 'Working page' }),
  ).not.toBeInTheDocument();
});
