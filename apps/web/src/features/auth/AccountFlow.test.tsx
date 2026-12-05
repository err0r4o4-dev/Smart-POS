import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderInEnglish as render } from '../../test/render';
import { AuthProvider } from '../../app/AuthProvider';
import { RequireSession } from '../../app/ProtectedRoute';
import { LoginPage } from './AuthPages';
import type { AuthSession } from '../../lib/api';

const requests = vi.hoisted(() => ({
  getSession: vi.fn(),
  login: vi.fn(),
  getGoogleConfig: vi.fn(),
}));
vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  ...requests,
}));
const mfa = vi.hoisted(() => ({ getMFAStatus: vi.fn() }));
vi.mock('./mfa-api', () => mfa);

const session: AuthSession = {
  user: {
    id: 'user-1',
    email: 'person@example.test',
    display_name: 'Person',
    status: 'ACTIVE',
    email_verified: false,
    onboarding: 'PENDING_ORGANIZATION',
  },
  csrf_token: 'synthetic-csrf',
};

beforeEach(() => {
  vi.resetAllMocks();
  window.history.replaceState(null, '', '/');
  requests.getSession.mockResolvedValue(null);
  requests.getGoogleConfig.mockResolvedValue({ enabled: false });
  // A failed status check must never block sign-in.
  mfa.getMFAStatus.mockRejectedValue(new Error('unavailable'));
});

function journey(path = '/login') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<h1>Public home</h1>} />
          <Route path="/setup" element={<h1>Store setup</h1>} />
          <Route path="/security" element={<h1>Two-step verification</h1>} />
          <Route path="/shop/:slug/cart" element={<h1>Original cart</h1>} />
          <Route
            path="/verify-email"
            element={<h1>Awaiting verification</h1>}
          />
          <Route element={<RequireSession />}>
            <Route path="/workspace" element={<h1>Private workspace</h1>} />
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

it('routes a valid unverified login to email verification instead of the workspace', async () => {
  requests.login.mockResolvedValue(session);
  journey();
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: session.user.email },
  });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), {
    target: { value: 'a-valid-long-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(
    await screen.findByRole('heading', { name: 'Awaiting verification' }),
  ).toBeVisible();
  expect(screen.queryByText('Private workspace')).not.toBeInTheDocument();
});

it('keeps an existing unverified session out of a direct private route', async () => {
  requests.getSession.mockResolvedValue(session);
  journey('/workspace');
  expect(
    await screen.findByRole('heading', { name: 'Awaiting verification' }),
  ).toBeVisible();
  expect(screen.queryByText('Private workspace')).not.toBeInTheDocument();
});

it.each([
  ['/login', 'Store setup'],
  ['/login?returnTo=%2F', 'Public home'],
  [
    '/login?returnTo=%2Fshop%2Fbistro%2Fcart%3Ffulfillment%3DPICKUP',
    'Original cart',
  ],
  ['/login?returnTo=%2Fworkspace', 'Private workspace'],
  ['/login?returnTo=%2F%2Fexample.test', 'Store setup'],
])('routes a verified login from %s to %s', async (path, heading) => {
  requests.login.mockResolvedValue({
    ...session,
    user: { ...session.user, email_verified: true },
  });
  journey(path);
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: session.user.email },
  });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), {
    target: { value: 'a-valid-long-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('heading', { name: heading })).toBeVisible();
});

function signInVerified(path: string) {
  requests.login.mockResolvedValue({
    ...session,
    user: { ...session.user, email_verified: true },
  });
  journey(path);
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: session.user.email },
  });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), {
    target: { value: 'a-valid-long-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

it.each(['/login', '/login?returnTo=%2Fworkspace'])(
  'opens the code challenge right after sign-in from %s when MFA is on but unverified',
  async (path) => {
    mfa.getMFAStatus.mockResolvedValue({
      enabled: true,
      session_verified: false,
    });
    signInVerified(path);
    expect(
      await screen.findByRole('heading', { name: 'Two-step verification' }),
    ).toBeVisible();
    expect(screen.queryByText('Private workspace')).not.toBeInTheDocument();
  },
);

it.each([
  ['/login', 'Store setup'],
  ['/login?returnTo=%2Fworkspace', 'Private workspace'],
])(
  'keeps the original destination from %s when MFA is off',
  async (path, heading) => {
    mfa.getMFAStatus.mockResolvedValue({
      enabled: false,
      session_verified: false,
    });
    signInVerified(path);
    expect(await screen.findByRole('heading', { name: heading })).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'Two-step verification' }),
    ).not.toBeInTheDocument();
  },
);

it('goes straight to the workspace when the session is already verified', async () => {
  mfa.getMFAStatus.mockResolvedValue({ enabled: true, session_verified: true });
  signInVerified('/login?returnTo=%2Fworkspace');
  expect(
    await screen.findByRole('heading', { name: 'Private workspace' }),
  ).toBeVisible();
});

it('keeps public destinations free of the two-step redirect', async () => {
  mfa.getMFAStatus.mockResolvedValue({
    enabled: false,
    session_verified: false,
  });
  signInVerified(
    '/login?returnTo=%2Fshop%2Fbistro%2Fcart%3Ffulfillment%3DPICKUP',
  );
  expect(
    await screen.findByRole('heading', { name: 'Original cart' }),
  ).toBeVisible();
  expect(mfa.getMFAStatus).not.toHaveBeenCalled();
});
