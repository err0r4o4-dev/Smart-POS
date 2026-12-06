import { useEffect, useId, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useLanguage } from '../app/language';
import { paths } from '../app/routes';
import { WorkspaceLink } from '../app/WorkspaceNavigation';
import { ApiError } from '../lib/api';
import { posRequest } from '../lib/pos-api';
import type { OnlineOrder, ShopPage } from '../lib/storefront-api';
import './store-order-notifications.css';

export function StoreOrderNotifications({
  user,
  org,
  branch,
}: {
  user: string;
  org: string;
  branch: string;
}) {
  const { t, formatDateTime } = useLanguage();
  const location = useLocation();
  const [openOn, setOpenOn] = useState<string>();
  const open = openOn === location.key;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelID = useId();
  const orders = useQuery({
    queryKey: ['tenant', user, org, branch, 'storefront-admin', 'new-orders'],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        branch_id: branch,
        status: 'PENDING',
        page: '1',
      });
      const { items, total } = await posRequest<ShopPage<OnlineOrder>>(
        org,
        `/online-orders?${params}`,
        { signal },
      );
      return {
        items: items.map(({ id, number, created_at }) => ({
          id,
          number,
          created_at,
        })),
        total,
      };
    },
    retry: false,
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.error instanceof ApiError &&
      [401, 403, 429].includes(state.error.status)
        ? false
        : 30000,
  });
  const count = orders.isSuccess ? orders.data.total : 0;

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpenOn(undefined);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return (
    <div
      className="store-order-notifications"
      ref={root}
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') return;
        event.preventDefault();
        setOpenOn(undefined);
        trigger.current?.focus();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="topbar-bell"
        aria-label={
          count
            ? t('shell.newOrderNotificationsCount', { value0: count })
            : t('shell.notifications')
        }
        aria-expanded={open}
        aria-controls={panelID}
        onClick={() => setOpenOn(open ? undefined : location.key)}
      >
        <Bell size={18} aria-hidden="true" />
        {count > 0 && <span className="topbar-bell-dot" aria-hidden="true" />}
      </button>
      <div
        id={panelID}
        className="store-order-notifications-panel"
        hidden={!open}
      >
        {open && (
          <>
            <strong>{t('shell.newOrderNotifications')}</strong>
            {orders.isPending && <p role="status">{t('shell.loadingData')}</p>}
            {orders.isError && (
              <>
                <p role="status">{t('shell.unableToLoadData')}</p>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void orders.refetch()}
                >
                  {t('shell.tryAgain')}
                </button>
              </>
            )}
            {orders.isSuccess && orders.data.items.length === 0 && (
              <p>{t('shell.noNewOrderNotifications')}</p>
            )}
            {orders.isSuccess && orders.data.items.length > 0 && (
              <ul>
                {orders.data.items.map((order) => (
                  <li key={order.id}>
                    <WorkspaceLink
                      to={`${paths.orders}/${encodeURIComponent(order.id)}`}
                      onClick={() => setOpenOn(undefined)}
                    >
                      <strong>{order.number}</strong>
                      <time dateTime={order.created_at}>
                        {formatDateTime(order.created_at)}
                      </time>
                    </WorkspaceLink>
                  </li>
                ))}
              </ul>
            )}
            <WorkspaceLink
              className="store-order-notifications-all"
              to={paths.orders}
              onClick={() => setOpenOn(undefined)}
            >
              {t('storefront.allOrders')}
            </WorkspaceLink>
          </>
        )}
      </div>
    </div>
  );
}
