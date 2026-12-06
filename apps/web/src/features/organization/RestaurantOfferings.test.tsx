import { fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderInEnglish } from '../../test/render';
import { ApiError } from '../../lib/api';
import { RestaurantOfferings } from './RestaurantOfferings';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  services: vi.fn(),
  payments: vi.fn(),
  profile: vi.fn(),
}));
vi.mock('./setup-api', () => ({
  getSetup: api.get,
  addRestaurantServices: api.services,
  addRestaurantPayments: api.payments,
  saveRestaurantProfile: api.profile,
}));
vi.mock('./SetupLocationPicker', () => ({
  SetupLocationPicker: () => <div data-testid="location-picker" />,
}));

const launched = {
  current_step: 'review',
  complete: true,
  revision: 4,
  steps: [],
  readiness: { ready: true, incomplete: [] },
  capabilities: { cardPayments: false, promptPay: false },
  profile: {
    organization: {
      name: 'Shop',
      code: 'SHOP',
      business_type: 'RESTAURANT',
      contact_email: '',
      contact_phone: '',
      address: 'Road',
    },
    service_modes: { dine_in: true, takeaway: false, delivery: false },
  },
  services: {
    service_modes: {
      dine_in: true,
      takeaway: false,
      delivery: false,
      pickup: false,
    },
  },
  payments: {
    cash: true,
    bank_transfer: false,
    promptpay: false,
    card: false,
  },
};

function view() {
  return renderInEnglish(
    <MemoryRouter>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <RestaurantOfferings user="owner" organization="org" csrf="csrf" />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  Object.values(api).forEach((mock) => mock.mockReset());
  api.get.mockResolvedValue(launched);
});
afterEach(() => vi.restoreAllMocks());

it('locks options already on and offers only the ones still off', async () => {
  view();
  expect(
    await screen.findByRole('button', { name: 'Turn on Delivery' }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Turn on Dine in' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Turn on Cash' }),
  ).not.toBeInTheDocument();
  expect(
    screen.getAllByText((_, element) => element?.textContent === 'On'),
  ).toHaveLength(2);
  expect(
    screen.getByRole('button', { name: 'Turn on Delivery' }),
  ).toBeEnabled();
  expect(
    screen.getByRole('button', { name: 'Turn on PromptPay QR' }),
  ).toBeDisabled();
  expect(
    screen.getByText(
      'Connect a ready payout account before turning on PromptPay.',
    ),
  ).toBeInTheDocument();
});

it('confirms before turning a mode on and sends only that mode with the revision', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  api.services.mockResolvedValue({
    ...launched,
    revision: 5,
    services: {
      service_modes: { ...launched.services.service_modes, delivery: true },
    },
  });
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Turn on Delivery' }),
  );
  expect(confirm).toHaveBeenCalledWith(
    'Turn on Delivery? Once on, it cannot be turned off or changed later.',
  );
  await waitFor(() =>
    expect(api.services).toHaveBeenCalledWith(
      'org',
      { revision: 4, delivery: true },
      'csrf',
    ),
  );
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Delivery turned on',
  );
  expect(
    screen.queryByRole('button', { name: 'Turn on Delivery' }),
  ).not.toBeInTheDocument();
});

it('does nothing when the owner cancels the confirmation', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Turn on Bank transfer' }),
  );
  expect(api.payments).not.toHaveBeenCalled();
});

it('keeps the list and reloads after a stale revision', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  api.payments.mockRejectedValue(new ApiError(409, 'Data changed'));
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Turn on Bank transfer' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Data changed');
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
});

it('shows options read-only before the restaurant opens', async () => {
  api.get.mockResolvedValue({ ...launched, complete: false });
  view();
  expect(
    await screen.findByText('Available after the restaurant opens'),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Turn on Delivery' }),
  ).toBeDisabled();
});

it('keeps services and payments separate from store address settings', async () => {
  view();
  await screen.findByRole('button', { name: 'Turn on Delivery' });
  expect(
    screen.queryByRole('heading', { name: 'Store address' }),
  ).not.toBeInTheDocument();
  expect(screen.queryByTestId('location-picker')).not.toBeInTheDocument();
  expect(api.profile).not.toHaveBeenCalled();
  expect(api.get).toHaveBeenCalledWith(
    { organizationID: 'org', branchID: '' },
    expect.any(AbortSignal),
  );
});
