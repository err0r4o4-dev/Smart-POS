import { render } from '../../test/render';
import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { FaqPage } from './FaqPage';

vi.mock('../../app/AuthProvider', () => ({
  useAuth: () => ({
    state: { status: 'anonymous', session: null },
    refresh: vi.fn(),
  }),
  useOptionalAuth: () => ({
    state: { status: 'anonymous', session: null },
    signOut: vi.fn(),
  }),
}));

function renderFaqPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/faq']}>
        <FaqPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('FaqPage', () => {
  it('renders landing header, faq list, and landing footer', () => {
    renderFaqPage();

    // Header exists and has brand
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'VELO POS หน้าแรก' }),
    ).toBeInTheDocument();

    // Page title exists
    expect(
      screen.getByRole('heading', { name: 'คำถามที่พบบ่อย (FAQs)' }),
    ).toBeInTheDocument();

    // Footer exists and has links
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(
      screen.getByText('© 2026 VELOPOS. All rights reserved.'),
    ).toBeInTheDocument();
  });

  it('can expand and collapse FAQ accordion items', () => {
    renderFaqPage();

    const trigger = screen.getByRole('button', {
      name: /ทำไมออเดอร์ใหม่ถึงไม่ปรากฏในหน้าคิวครัว/i,
    });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});
