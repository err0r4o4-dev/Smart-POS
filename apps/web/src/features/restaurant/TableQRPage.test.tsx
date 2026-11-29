import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { StorefrontError } from '../../lib/storefront-api';
import { renderInEnglish } from '../../test/render';
import { TableQRPage } from './TableQRPage';
import { tableQRRoute } from './table-qr-link';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../lib/storefront-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/storefront-api')>()),
  storefrontRequest: request,
}));

const restaurantID = '11111111-1111-4111-8111-111111111111';
const token = 'a'.repeat(64);
const table = { code: 'T1', name: 'Window' };

function scan(qr = token) {
  renderInEnglish(
    <MemoryRouter initialEntries={[`/table/${restaurantID}#${qr}`]}>
      <Routes>
        <Route path={tableQRRoute} element={<TableQRPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  request.mockReset();
});

it('opens the scanned restaurant with its table and menu without a shop directory', async () => {
  request.mockResolvedValue({
    ...table,
    restaurant: {
      name: 'Baan Khao',
      menu: [
        { name: 'Basil rice', category: 'Rice', variant: 'Regular', price: '65.50' },
      ],
    },
  });
  scan();
  expect(await screen.findByRole('heading', { name: 'Baan Khao' })).toBeVisible();
  expect(screen.getByText('Window')).toBeVisible();
  expect(screen.getByText('Basil rice')).toBeVisible();
  expect(screen.getByText('฿65.50')).toBeVisible();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith(
    '/table-qr/resolve',
    expect.objectContaining({ body: { organization_id: restaurantID, table_token: token } }),
  );
});

it('keeps an incomplete restaurant at the table-only screen', async () => {
  request.mockResolvedValue(table);
  scan();
  expect(await screen.findByRole('heading', { name: 'Window' })).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Menu' })).not.toBeInTheDocument();
});

it('rejects an invalid QR without requesting the menu', async () => {
  scan('invalid');
  expect(await screen.findByRole('status')).toHaveTextContent('This QR code is unavailable');
  expect(request).not.toHaveBeenCalled();
});

it('shows no restaurant for a rejected QR', async () => {
  request.mockRejectedValue(new StorefrontError(404, 'NOT_FOUND', 'Not found'));
  scan();
  expect(await screen.findByText(/^This QR code is unavailable/)).toHaveAttribute('role', 'status');
  expect(screen.queryByRole('heading', { name: 'Menu' })).not.toBeInTheDocument();
});

it('lets the guest retry a failed scan and explains an empty menu', async () => {
  request
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ ...table, restaurant: { name: 'Baan Khao', menu: [] } });
  scan();
  expect(await screen.findByRole('alert')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Try loading again' }));
  expect(await screen.findByText('No menu items yet.')).toBeVisible();
});
