import { useQueries } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronRight, ReceiptText } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { Loading } from '../../components/ui/primitives';
import { moneyText } from '../../lib/pos-api';
import type { OnlineOrder } from '../../lib/storefront-api';
import { savedOrderQuery } from '../storefront/saved-order-query';
import { readTableOrders, type TableOrderRef } from './table-session';
import './table-orders-panel.css';

const active = new Set(['PENDING', 'PREPARING', 'READY']);

/** Lists this tab's orders for one table and keeps their status fresh. */
export function TableOrdersPanel({
  scope,
  tableLabel,
  onOrderMore,
}: {
  scope: string;
  tableLabel: string;
  onOrderMore: () => void;
}) {
  const { t } = useLanguage();
  const [orders] = useState(() => readTableOrders(scope));
  const results = useQueries({
    queries: orders.map((entry) => ({
      ...savedOrderQuery({ ...entry, savedAt: 0, onlinePayment: entry.online }),
      // Poll only while the kitchen can still change the order.
      refetchInterval: (query: { state: { data?: OnlineOrder } }) =>
        !query.state.data || active.has(query.state.data.status)
          ? 15000
          : false,
    })),
  });
  const focusHeading = useCallback((node: HTMLHeadingElement | null) => {
    node?.focus();
  }, []);

  return (
    <section
      className="table-orders-panel"
      aria-labelledby="table-orders-heading"
    >
      <div className="shop-page-heading">
        <h2 id="table-orders-heading" ref={focusHeading} tabIndex={-1}>
          {t('restaurant.tableQRMyOrders')}
        </h2>
        <button
          type="button"
          className="shop-secondary-action"
          onClick={onOrderMore}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {t('restaurant.tableQRBackToMenu')}
        </button>
      </div>
      <p className="table-orders-hint">
        {tableLabel} · {t('restaurant.tableQRMyOrdersHint')}
      </p>
      <ul className="table-orders-list">
        {orders.map((entry, index) => (
          <li key={entry.orderId}>
            <TableOrderRow entry={entry} result={results[index]} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="customer-cart-add-more table-qr-add-more"
        onClick={onOrderMore}
      >
        {t('restaurant.tableQROrderMore')}
      </button>
    </section>
  );
}

function TableOrderRow({
  entry,
  result,
}: {
  entry: TableOrderRef;
  result: { data?: OnlineOrder; isError: boolean };
}) {
  const { t } = useLanguage();
  const order = result.data;
  if (!order) {
    return (
      <div className="table-orders-row">
        {result.isError ? (
          <p role="alert">{t('restaurant.tableQROrderUnavailable')}</p>
        ) : (
          <Loading>{t('common.loading')}</Loading>
        )}
      </div>
    );
  }
  const payment =
    order.payment_status === 'PAID_AT_STORE'
      ? t('restaurant.tableQRPaidOnline')
      : order.payment_method === 'CASH'
        ? t('restaurant.tableQRCashUnpaid')
        : entry.online
          ? t('restaurant.tableQRAwaitingOnline')
          : t('restaurant.tableQRCashUnpaid');
  return (
    <article className="table-orders-row" data-status={order.status}>
      <div className="table-orders-row-main">
        <strong>#{order.number}</strong>
        <span className="table-orders-status" data-status={order.status}>
          {t(`restaurant.tableQROrderStatus${order.status}`)}
        </span>
      </div>
      <div className="table-orders-row-meta">
        <span>{payment}</span>
        <strong>
          ฿{moneyText(order.final_total ?? order.estimated_total)}
        </strong>
      </div>
      <Link
        className="table-orders-details"
        to={`/shop/${encodeURIComponent(entry.slug)}/orders/${entry.orderId}#access=${entry.token}`}
        aria-label={t('restaurant.tableQROrderDetails', {
          number: order.number,
        })}
      >
        <ReceiptText size={16} aria-hidden="true" />
        <span aria-hidden="true">
          {t('restaurant.tableQROrderDetails', { number: '' }).replace(
            /\s*#\s*$/,
            '',
          )}
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </Link>
    </article>
  );
}
