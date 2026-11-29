import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { render } from '../test/render';
import { HelpRouteLayout } from './HelpRouteLayout';

const mocks = vi.hoisted(() => ({
  status: 'anonymous' as 'anonymous' | 'authenticated',
}));

vi.mock('../app/AuthProvider', () => ({
  useAuth: () => ({
    state: {
      status: mocks.status,
      session:
        mocks.status === 'authenticated'
          ? { user: { id: 'u1', display_name: 'Owner', email_verified: true } }
          : null,
    },
    signOut: vi.fn(),
  }),
  useOptionalAuth: () => ({
    state: {
      status: mocks.status,
      session:
        mocks.status === 'authenticated'
          ? { user: { id: 'u1', display_name: 'Owner', email_verified: true } }
          : null,
    },
    signOut: vi.fn(),
  }),
}));

vi.mock('./RoleWorkspaceLayout', () => ({
  RoleWorkspaceLayout: () => <div>Workspace Shell Mock</div>,
}));

function renderHelpRoute() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/help']}>
        <Routes>
          <Route element={<HelpRouteLayout />}>
            <Route path="/help" element={<h1>Help Content</h1>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.status = 'anonymous';
});

it('renders public header and footer on /help when not logged in', () => {
  renderHelpRoute();

  expect(screen.getByRole('banner')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Help Content' })).toBeVisible();
  expect(screen.getByRole('contentinfo')).toBeVisible();
  expect(screen.queryByText('Workspace Shell Mock')).not.toBeInTheDocument();
});

it('delegates /help to RoleWorkspaceLayout when signed in', () => {
  mocks.status = 'authenticated';
  renderHelpRoute();

  expect(screen.getByText('Workspace Shell Mock')).toBeVisible();
  expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
});
