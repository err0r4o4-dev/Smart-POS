import { useEffect, useState } from 'react';
import { useQueries, type Query } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import {
  orderStatusLabels,
  StorefrontError,
  type OnlineOrder,
} from '../../lib/storefront-api';
import { savedOrderQuery } from './saved-order-query';
import {
  readSavedOrders,
  savedOrderKey,
  savedOrderPath,
} from './shop-saved-orders';

function loadOrders() {
  try {
    return readSavedOrders();
  } catch {
    return null;
  }
}

export function CustomerOrderNotifications() {
  const { t } = useLanguage();
  const [orders, setOrders] = useState(loadOrders);
  useEffect(() => {
    const reload = () => setOrders(loadOrders());
    window.addEventListener('storage', reload);
    window.addEventListener('pageshow', reload);
    document.addEventListener('visibilitychange', reload);
    return () => {
      window.removeEventListener('storage', reload);
      window.removeEventListener('pageshow', reload);
      document.removeEventListener('visibilitychange', reload);
    };
  }, []);

  return orders?.length ? (
    <OrderUpdates orders={orders} />
  ) : (
    <p>
      {t(
        orders
          ? 'storefront.customer.notificationsEmpty'
          : 'storefront.customer.notificationsError',
      )}
    </p>
  );
}

function OrderUpdates({
  orders,
}: {
  orders: NonNullable<ReturnType<typeof loadOrders>>;
}) {
  const { t, localize, formatDateTime } = useLanguage();
  const results = useQueries({
    queries: orders.map((entry) => ({
      ...savedOrderQuery(entry),
      refetchInterval: (
        query: Query<OnlineOrder, Error, OnlineOrder, string[]>,
      ) => {
        if (
          query.state.error instanceof StorefrontError &&
          [404, 429].includes(query.state.error.status)
        )
          return false;
        const status = query.state.data?.status;
        return status === 'PENDING' ||
          status === 'PREPARING' ||
          status === 'READY'
          ? 30000
          : false;
      },
    })),
  });
  const updates = results
    .flatMap(({ data, isError }, index) => {
      if (!data || isError) return [];
      const entry = orders[index];
      const seen = new Set(['PENDING']);
      return (data.events ?? []).flatMap(({ status, created_at }) => {
        // The event log also contains actions that leave the order at the same status.
        if (seen.has(status)) return [];
        seen.add(status);
        return [
          {
            key: `${savedOrderKey(entry)}:${status}`,
            path: savedOrderPath(entry),
            number: data.number,
            store: data.store_name,
            status,
            at: created_at,
          },
        ];
      });
    })
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const failed = results.filter((result) => result.isError);
  const loading = results.some((result) => result.isPending);

  return (
    <>
      {updates.length > 0 && (
        <ul className="marketplace-notifications-list">
          {updates.map((update) => (
            <li key={update.key}>
              <Link to={update.path}>
                <strong>{localize(orderStatusLabels[update.status])}</strong>
                <span>
                  {update.number} &middot; {update.store}
                </span>
                <time dateTime={update.at}>{formatDateTime(update.at)}</time>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {loading && (
        <p role="status">{t('storefront.customer.notificationsLoading')}</p>
      )}
      {failed.length > 0 && (
        <>
          <p role="status">{t('storefront.customer.notificationsError')}</p>
          <button
            className="marketplace-nav-link"
            type="button"
            onClick={() => {
              for (const result of failed) void result.refetch();
            }}
          >
            {t('storefront.customer.notificationsRetry')}
          </button>
        </>
      )}
      {!updates.length && !loading && !failed.length && (
        <p>{t('storefront.customer.notificationsEmpty')}</p>
      )}
    </>
  );
}
