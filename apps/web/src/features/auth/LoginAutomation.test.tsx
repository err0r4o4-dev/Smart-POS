import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../../app/AuthProvider';
import { ApiError, type AuthSession } from '../../lib/api';
import { renderInEnglish as render } from '../../test/render';
import { LoginPage } from './AuthPages';

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  getSession: vi.fn(),
  getGoogleConfig: vi.fn(),
  getMFAStatus: vi.fn(),
}));
vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  login: mocks.login,
  getSession: mocks.getSession,
  getGoogleConfig: mocks.getGoogleConfig,
}));
vi.mock('./mfa-api', () => ({ getMFAStatus: mocks.getMFAStatus }));
vi.mock('../../components/feedback/feedback', async (original) => ({
  ...(await original<typeof import('../../components/feedback/feedback')>()),
  successFeedback: vi.fn(),
  dismissSuccessFeedback: vi.fn(),
}));

// Synthetic fixtures only. These tests never authenticate against a live API.
const session: AuthSession = {
  user: {
    id: 'automation-user',
    email: 'automation@example.test',
    display_name: 'Automation Cashier',
    status: 'ACTIVE',
    email_verified: true,
    onboarding: 'PENDING_ORGANIZATION',
  },
  csrf_token: 'synthetic-csrf',
};

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  mocks.getSession.mockResolvedValue(null);
  mocks.getGoogleConfig.mockResolvedValue({ enabled: false });
  mocks.getMFAStatus.mockResolvedValue({
    enabled: false,
    session_verified: false,
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')));
});
afterEach(() => vi.unstubAllGlobals());

function setup(path = '/login?returnTo=%2Fworkspace') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/workspace" element={<h1>Cashier workspace</h1>} />
          <Route path="/setup" element={<h1>Store setup</h1>} />
          <Route path="/security" element={<h1>MFA challenge</h1>} />
          <Route path="/verify-email" element={<h1>Email verification</h1>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}
function fill(email = session.user.email, password = 'synthetic-password-only') {
  fireEvent.change(screen.getByLabelText('Email address'), {
    target: { value: email },
  });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), {
    target: { value: password },
  });
}

describe('Agentic POS login regression', () => {
  it('AUTH-01 routes a verified cashier to the requested workspace', async () => {
    mocks.login.mockResolvedValue(session);
    setup();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Cashier workspace' })).toBeVisible();
    expect(mocks.login).toHaveBeenCalledExactlyOnceWith(session.user.email, 'synthetic-password-only');
  });

  it.each([
    [401, /check your email and password/i],
    [429, /too many requests/i],
    [503, /check your connection/i],
  ])('AUTH-02 handles HTTP %s without exposing server details or retrying', async (status, message) => {
    mocks.login.mockRejectedValue(new ApiError(status, 'INTERNAL_ONLY_DATABASE_DETAIL'));
    setup();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(document.body).not.toHaveTextContent('INTERNAL_ONLY_DATABASE_DETAIL');
    expect(screen.getByLabelText('Email address')).toHaveValue(session.user.email);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(screen.queryByRole('heading', { name: 'Cashier workspace' })).not.toBeInTheDocument();
    expect(mocks.login).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['', '', 'empty fields'],
    ['invalid-email', 'synthetic-password-only', 'malformed email'],
    [session.user.email, '', 'empty password'],
  ])('AUTH-03 blocks invalid form %s / %s (%s) before authentication', (email, password) => {
    setup();
    fill(email, password);
    const button = screen.getByRole('button', { name: 'Sign in' });
    expect(button.closest('form')!.checkValidity()).toBe(false);
    fireEvent.click(button);
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it('AUTH-04 sends one request while sign-in is pending', async () => {
    let resolve!: (value: AuthSession) => void;
    mocks.login.mockReturnValue(new Promise<AuthSession>((done) => { resolve = done; }));
    setup();
    fill();
    const form = screen.getByRole('button', { name: 'Sign in' }).closest('form')!;
    fireEvent.submit(form);
    expect(screen.getByLabelText('Email address')).toBeDisabled();
    expect(screen.getByLabelText('Password', { exact: true })).toBeDisabled();
    fireEvent.submit(form);
    expect(mocks.login).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(session); });
    expect(await screen.findByRole('heading', { name: 'Cashier workspace' })).toBeVisible();
  });

  it('AUTH-05 allows an explicit successful retry after invalid credentials', async () => {
    mocks.login.mockRejectedValueOnce(new ApiError(401, 'Synthetic invalid credentials')).mockResolvedValueOnce(session);
    setup();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('alert');
    fill(session.user.email, 'corrected-synthetic-password');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Cashier workspace' })).toBeVisible();
    expect(mocks.login).toHaveBeenCalledTimes(2);
    expect(mocks.login).toHaveBeenLastCalledWith(session.user.email, 'corrected-synthetic-password');
  });

  it('AUTH-06 does not grant workspace navigation before email verification', async () => {
    mocks.login.mockResolvedValue({ ...session, user: { ...session.user, email_verified: false } });
    setup();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Email verification' })).toBeVisible();
    expect(mocks.getMFAStatus).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Cashier workspace' })).not.toBeInTheDocument();
  });

  it('AUTH-07 opens MFA before a protected workspace when required', async () => {
    mocks.login.mockResolvedValue(session);
    mocks.getMFAStatus.mockResolvedValue({ enabled: true, session_verified: false });
    setup();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'MFA challenge' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Cashier workspace' })).not.toBeInTheDocument();
  });

  it('AUTH-08 rejects an external post-login redirect', async () => {
    mocks.login.mockResolvedValue(session);
    setup('/login?returnTo=https%3A%2F%2Fexternal.example.test');
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Store setup' })).toBeVisible());
  });
});
