import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { posRequest } from '../lib/pos-api';
import { renderInEnglish } from '../test/render';
import { StoreOrderNotifications } from './StoreOrderNotifications';

vi.mock('../lib/pos-api', () => ({ posRequest: vi.fn() }));

it('shows a new order on the next poll and links to its details', async () => {
  vi.useFakeTimers();
  const request = vi.mocked(posRequest);
  request.mockResolvedValue({ items: [], total: 0 });
  try {
    const { unmount } = renderInEnglish(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <StoreOrderNotifications user="owner" org="store" branch="branch" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const bell = screen.getByRole('button', { name: 'Notifications' });
    fireEvent.click(bell);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByText('No new orders.')).toBeVisible();
    fireEvent.click(bell);
    request.mockImplementation(async (org, path) => {
      if (
        org !== 'store' ||
        path !== '/online-orders?branch_id=branch&status=PENDING&page=1'
      ) {
        throw new Error('Unexpected order scope');
      }
      return {
        items: [
          {
            id: 'order-101',
            number: 'WEB-101',
            created_at: '2026-12-06T10:00:00Z',
          },
        ],
        total: 1,
      } as never;
    });
    await act(() => vi.advanceTimersByTimeAsync(30100));
    expect(bell).toHaveAccessibleName('Notifications: new orders (1)');
    fireEvent.click(bell);
    const order = screen.getByRole('link', { name: /WEB-101/ });
    expect(order).toHaveAttribute('href', '/orders/order-101');
    order.focus();
    fireEvent.keyDown(order, { key: 'Escape' });
    expect(bell).toHaveFocus();
    expect(order).not.toBeInTheDocument();
    unmount();
  } finally {
    vi.useRealTimers();
  }
});
