import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderInEnglish } from '../../test/render';
import { DiningTablesPage } from './DiningTablesPage';

const mocks = vi.hoisted(() => ({
  organization: '11111111-1111-4111-8111-111111111111',
  request: vi.fn(),
}));
vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: { session: { user: { id: 'owner' }, csrf_token: 'test' } },
  }),
}));
vi.mock('../../app/OrganizationProvider', () => ({
  useOrganization: () => ({
    context: {
      organization: { id: mocks.organization, business_type: 'RESTAURANT' },
      membership: { role: 'OWNER' },
    },
    branchID: '',
    can: () => true,
  }),
}));
vi.mock('../../lib/organization-api', () => ({
  organizationRequest: mocks.request,
}));

beforeEach(() => {
  mocks.request.mockReset();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

it('adds a table from a modal and returns focus to its trigger', async () => {
  mocks.request.mockResolvedValueOnce([]).mockResolvedValueOnce({
    table: { code: 'TABLE_1', name: 'Window', seats: 2, revision: 'new' },
  });
  renderInEnglish(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DiningTablesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const trigger = await screen.findByRole('button', { name: 'Add table' });
  fireEvent.click(trigger);
  const modal = within(screen.getByRole('dialog', { name: 'Add table' }));
  fireEvent.click(modal.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(trigger).toHaveFocus();
  expect(mocks.request).toHaveBeenCalledTimes(1);

  fireEvent.click(trigger);
  fireEvent.change(screen.getByLabelText('Table name'), {
    target: { value: 'Window' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save table' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByText('Window')).toBeVisible();
  expect(trigger).toHaveFocus();
  expect(mocks.request).toHaveBeenNthCalledWith(
    2,
    expect.any(String),
    expect.objectContaining({ method: 'PUT', body: { name: 'Window' } }),
  );
});

it('edits a table without rotating its QR and downloads a separately issued replacement', async () => {
  const table = {
    code: 'T1',
    name: 'Window',
    seats: 2,
    revision: '2026-11-29T05:00:00Z',
  };
  const updated = { ...table, name: 'Patio', revision: '2026-11-29T05:01:00Z' };
  mocks.request
    .mockResolvedValueOnce([table])
    .mockResolvedValueOnce({ table: updated })
    .mockResolvedValueOnce({
      table: updated,
      issued_qr: { table_id: 'table-id', code: 'T1', qr_token: 'a'.repeat(64) },
    })
    .mockResolvedValueOnce([updated]);
  const client = new QueryClient();
  renderInEnglish(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DiningTablesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /edit T1/i }));
  const editor = within(screen.getByRole('dialog', { name: 'Edit table' }));
  fireEvent.change(editor.getByLabelText('Table name'), {
    target: { value: 'Patio' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save table' }));
  expect(await screen.findByText('Patio')).toBeVisible();
  expect(mocks.request).toHaveBeenNthCalledWith(
    2,
    '/organizations/' + mocks.organization + '/restaurant/dining-tables',
    expect.objectContaining({
      method: 'PUT',
      csrf: 'test',
      body: { ...table, name: 'Patio' },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show QR for T1' }));
  const preview = within(
    screen.getByRole('dialog', { name: 'QR code for table T1' }),
  );
  expect(screen.queryByText(/old QR/i)).toBeNull();
  expect(
    await preview.findByRole('button', {
      name: 'Download QR code for table T1',
    }),
  ).toBeVisible();
  expect(
    preview.getByRole('img', { name: 'QR code for table T1' }),
  ).toBeVisible();
  fireEvent.click(preview.getByRole('button', { name: 'Close' }));
  expect(
    screen.queryByRole('img', { name: 'QR code for table T1' }),
  ).toBeNull();
  expect(mocks.request).toHaveBeenNthCalledWith(
    3,
    expect.any(String),
    expect.objectContaining({ body: { ...updated, rotate_qr: true } }),
  );
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((query) => query.state.data),
    ),
  ).not.toContain('a'.repeat(64));
});

it('closes the gap in displayed table numbers after deleting a table', async () => {
  const revision = '2026-11-29T05:00:00Z';
  mocks.request
    .mockResolvedValueOnce([
      { code: 'TABLE_1', name: 'Window', seats: 2, revision },
      { code: 'TABLE_2', name: 'Patio', seats: 2, revision },
      { code: 'TABLE_3', name: 'Garden', seats: 4, revision },
    ])
    .mockResolvedValueOnce(undefined);
  renderInEnglish(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DiningTablesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect(await screen.findByText('Table #3')).toBeVisible();
  fireEvent.click(
    screen.getByRole('button', { name: 'Delete table Table #2' }),
  );
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Delete table',
    }),
  );

  const remaining = within(screen.getByText('Garden').closest('li')!);
  expect(await remaining.findByText('Table #2')).toBeVisible();
  expect(screen.queryByText('Patio')).not.toBeInTheDocument();
  expect(
    await remaining.findByRole(
      'button',
      { name: 'Edit TABLE_3' },
      { timeout: 3500 },
    ),
  ).toBeEnabled();
  expect(mocks.request).toHaveBeenNthCalledWith(
    2,
    '/organizations/' + mocks.organization + '/restaurant/dining-tables',
    expect.objectContaining({
      method: 'DELETE',
      body: { code: 'TABLE_2', revision },
    }),
  );
});

it('adds a table without a manual code input and shows its place in the list', async () => {
  const created = {
    code: 'TABLE_3',
    name: 'Garden',
    seats: 4,
    revision: '2026-11-29T05:02:00Z',
  };
  mocks.request
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce({
      table: created,
      issued_qr: {
        table_id: 'table-3-id',
        code: 'TABLE_3',
        qr_token: 'b'.repeat(64),
      },
    })
    .mockResolvedValueOnce([created]);
  const client = new QueryClient();
  renderInEnglish(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DiningTablesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(
    await screen.findByRole('button', { name: 'Add table' }),
  ).toBeVisible();
  expect(screen.queryByLabelText('Table name')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add table' }));
  expect(screen.getByLabelText('Table name')).toBeVisible();
  expect(screen.queryByLabelText('Table code')).toBeNull();
  fireEvent.change(screen.getByLabelText('Table name'), {
    target: { value: 'Garden' },
  });

  fireEvent.click(screen.getByRole('button', { name: 'Save table' }));
  expect(await screen.findByText('Garden')).toBeVisible();
  expect(mocks.request).toHaveBeenNthCalledWith(
    2,
    '/organizations/' + mocks.organization + '/restaurant/dining-tables',
    expect.objectContaining({
      method: 'PUT',
      csrf: 'test',
      body: { name: 'Garden' },
    }),
  );
  const createdRow = screen.getByText('Garden').closest('li');
  expect(createdRow).not.toBeNull();
  expect(within(createdRow!).getByText('Table #1')).toBeVisible();
  expect(
    within(createdRow!).queryByRole('img', {
      name: 'QR code for table TABLE_3',
    }),
  ).toBeNull();
  expect(
    within(createdRow!).queryByRole('button', {
      name: 'Download QR code for table TABLE_3',
    }),
  ).toBeNull();
});
