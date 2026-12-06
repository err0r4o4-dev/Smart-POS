import { fireEvent, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderInEnglish } from '../../test/render';
import { ApiError } from '../../lib/api';
import { RestaurantOfferings } from './RestaurantOfferings';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  services: vi.fn(),
  payments: vi.fn(),
  profile: vi.fn(),
  onboarding: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('./setup-api', () => ({
  getSetup: api.get,
  addRestaurantServices: api.services,
  addRestaurantPayments: api.payments,
  saveRestaurantProfile: api.profile,
  startStripeOnboarding: api.onboarding,
  refreshStripeAccount: api.refresh,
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

const notConnected = {
  connected: false,
  ready: false,
  details_submitted: false,
  disconnected: false,
};
const readyAccount = {
  connected: true,
  ready: true,
  details_submitted: true,
  disconnected: false,
  bank_name: 'KASIKORNBANK',
  bank_last4: '1234',
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.search}</div>;
}

function view(entry = '/settings') {
  return renderInEnglish(
    <MemoryRouter initialEntries={[entry]}>
      <LocationProbe />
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
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('lets the owner connect a payout account from settings and return here', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  api.get.mockResolvedValue({ ...launched, payment_account: notConnected });
  api.onboarding.mockResolvedValue('https://connect.stripe.com/setup/s/x');
  view();
  expect(await screen.findByText('Payout account')).toBeInTheDocument();
  expect(screen.getByText('Not connected')).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: 'Connect payout account' }),
  );
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith('https://connect.stripe.com/setup/s/x'),
  );
  expect(api.onboarding).toHaveBeenCalledWith(
    { organizationID: 'org', branchID: '' },
    'csrf',
    'settings',
  );
  expect(api.payments).not.toHaveBeenCalled();
});

it('shows the MFA prompt when connecting needs verification', async () => {
  api.get.mockResolvedValue({ ...launched, payment_account: notConnected });
  api.onboarding.mockRejectedValue(
    new ApiError(403, 'Verify MFA', undefined, 'MFA_REQUIRED'),
  );
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Connect payout account' }),
  );
  expect(
    await screen.findByRole('link', { name: /two-step verification/ }),
  ).toHaveAttribute('target', '_blank');
  expect(
    screen.getByRole('button', { name: 'Connect payout account' }),
  ).toBeEnabled();
});

it('rechecks the account after Stripe returns without turning PromptPay on', async () => {
  api.get
    .mockResolvedValueOnce({
      ...launched,
      payment_account: { ...notConnected, connected: true },
    })
    .mockResolvedValue({
      ...launched,
      capabilities: { cardPayments: false, promptPay: true },
      payment_account: readyAccount,
    });
  api.refresh.mockResolvedValue(readyAccount);
  view('/settings?stripe=return');
  await waitFor(() =>
    expect(api.refresh).toHaveBeenCalledWith(
      { organizationID: 'org', branchID: '' },
      'csrf',
    ),
  );
  expect(api.refresh).toHaveBeenCalledTimes(1);
  expect(
    await screen.findByText('Ready to receive into KASIKORNBANK ••••1234'),
  ).toBeInTheDocument();
  const promptPay = await screen.findByRole('button', {
    name: 'Turn on PromptPay QR',
  });
  await waitFor(() => expect(promptPay).toBeEnabled());
  expect(api.payments).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByTestId('location')).toHaveTextContent(''),
  );
  expect(
    screen.queryByRole('button', { name: 'Connect payout account' }),
  ).not.toBeInTheDocument();
});

it('shows a submitted account as under review with a way to continue', async () => {
  api.get.mockResolvedValue({
    ...launched,
    payment_account: {
      ...notConnected,
      connected: true,
      details_submitted: true,
    },
  });
  view();
  expect(
    await screen.findByText('Stripe is reviewing your details'),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Continue on Stripe' }),
  ).toBeInTheDocument();
});

it('rechecks a submitted account on demand without turning PromptPay on', async () => {
  api.get
    .mockResolvedValueOnce({
      ...launched,
      payment_account: {
        ...notConnected,
        connected: true,
        details_submitted: true,
      },
    })
    .mockResolvedValue({
      ...launched,
      capabilities: { cardPayments: false, promptPay: true },
      payment_account: readyAccount,
    });
  api.refresh.mockResolvedValue(readyAccount);
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Check status again' }),
  );
  await waitFor(() =>
    expect(api.refresh).toHaveBeenCalledWith(
      { organizationID: 'org', branchID: '' },
      'csrf',
    ),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Turn on PromptPay QR' }),
    ).toBeEnabled(),
  );
  expect(api.payments).not.toHaveBeenCalled();
});

it('does not offer reconnecting a disconnected account', async () => {
  api.get.mockResolvedValue({
    ...launched,
    payment_account: { ...notConnected, disconnected: true },
  });
  view();
  expect(
    await screen.findByText('Stripe account disconnected'),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /payout account|Stripe/ }),
  ).not.toBeInTheDocument();
});

it('hides the payout section when online payments are not configured', async () => {
  view();
  await screen.findByRole('button', { name: 'Turn on Delivery' });
  expect(screen.queryByText('Payout account')).not.toBeInTheDocument();
});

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
    await screen.findByRole('button', { name: 'Turn on Delivery' }),
  );
  expect(api.services).not.toHaveBeenCalled();
});

it('no longer offers bank transfer as a payment method', async () => {
  view();
  await screen.findByRole('button', { name: 'Turn on Delivery' });
  expect(screen.queryByText('Bank transfer')).not.toBeInTheDocument();
});

it('keeps the list and reloads after a stale revision', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  api.services.mockRejectedValue(new ApiError(409, 'Data changed'));
  view();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Turn on Delivery' }),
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
