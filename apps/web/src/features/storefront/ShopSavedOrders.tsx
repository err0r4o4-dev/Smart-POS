import { useEffect, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import {
  Check,
  ChefHat,
  ChevronRight,
  CircleAlert,
  Clock,
  History,
  Info,
  Package,
  Phone,
  ShoppingBag,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import { Button, Card, Loading } from '../../components/ui/primitives';
import { moneyText } from '../../lib/pos-api';
import {
  orderStatusLabels,
  storefrontRequest,
  type OnlineOrder,
  type OrderStatus,
} from '../../lib/storefront-api';
import { timelineSteps } from './customer-order-timeline';
import {
  readSavedOrders,
  savedOrderKey,
  savedOrderPath,
} from './shop-saved-orders';
import './shop-saved-orders.css';

const orderIcons = {
  PENDING: Clock,
  PREPARING: ChefHat,
  READY: ShoppingBag,
  COMPLETED: Check,
  REJECTED: CircleAlert,
  CANCELLED: CircleAlert,
  EXPIRED: Clock,
} satisfies Record<OrderStatus, typeof Check>;

function isActive(status: OrderStatus) {
  return status === 'PENDING' || status === 'PREPARING' || status === 'READY';
}

function OrderStatusBadge({
  status,
  label,
}: {
  status: OrderStatus;
  label: string;
}) {
  const Icon = orderIcons[status];
  return (
    <span className="saved-orders-badge" data-status={status}>
      <Icon size={16} aria-hidden="true" />
      {label}
    </span>
  );
}

function SavedOrderDetails({
  order,
  label,
  path,
  needsPayment,
}: {
  order: OnlineOrder;
  label: string;
  path: string;
  needsPayment: boolean;
}) {
  const { t, language, localize, formatDateTime } = useLanguage();
  const th = language === 'th';
  const steps = timelineSteps(order);
  const note = steps.find((step) => step.state === 'current')?.note;
  const phone = order.store_phone?.replace(/[\s().-]/g, '');

  return (
    <section
      className="saved-orders-panel saved-orders-detail"
      id="saved-order-details"
      aria-labelledby="saved-order-number"
    >
      <div className="saved-orders-detail-heading">
        <div className="saved-orders-copy">
          <h2 id="saved-order-number">{order.number}</h2>
          <span className="saved-orders-store">
            <Store size={17} aria-hidden="true" />
            {order.store_name}
          </span>
          <time dateTime={order.created_at}>
            {formatDateTime(order.created_at)}
          </time>
        </div>
        <OrderStatusBadge status={order.status} label={label} />
      </div>

      <ol
        className="saved-orders-timeline"
        aria-label={t('storefront.customer.trackingTimeline')}
      >
        {steps.map(({ status, state, at }) => {
          const Icon = state === 'done' ? Check : orderIcons[status];
          return (
            <li
              key={status}
              data-state={state}
              aria-current={state === 'current' ? 'step' : undefined}
            >
              <span className="saved-orders-marker">
                <Icon size={20} aria-hidden="true" />
              </span>
              <strong>
                {status === 'PENDING'
                  ? t('storefront.customer.trackingStepReceived')
                  : localize(orderStatusLabels[status])}
              </strong>
              {at && <time dateTime={at}>{formatDateTime(at)}</time>}
            </li>
          );
        })}
      </ol>

      {(isActive(order.status) || note) && (
        <div className="saved-orders-notice">
          <Info size={19} aria-hidden="true" />
          <div>
            <strong>{label}</strong>
            {note && <p>{note}</p>}
            {!note && order.status === 'PREPARING' && (
              <p>
                {th
                  ? 'ร้านกำลังเตรียมอาหารของคุณ'
                  : 'The store is preparing your order.'}
              </p>
            )}
            {!note && order.status === 'READY' && order.pickup_instructions && (
              <p>{order.pickup_instructions}</p>
            )}
          </div>
        </div>
      )}

      <div className="saved-orders-items">
        <h3>{th ? 'รายการสั่งซื้อ' : 'Order items'}</h3>
        <ul>
          {order.items.map((line) => (
            <li key={line.line_key ?? line.variant_id}>
              <span className="saved-orders-thumb">
                <UtensilsCrossed size={18} aria-hidden="true" />
              </span>
              <div className="saved-orders-copy">
                <strong>{line.product_name}</strong>
                <span>{line.variant_name}</span>
                {Boolean(line.selected_options?.length) && (
                  <span>
                    {line.selected_options
                      ?.map((option) => option.option_label)
                      .join(', ')}
                  </span>
                )}
              </div>
              <span>
                {line.quantity} {line.unit}
              </span>
              <strong>฿{moneyText(line.line_total)}</strong>
            </li>
          ))}
        </ul>
      </div>

      <div className="saved-orders-total">
        <strong>
          {order.final_total === null
            ? th
              ? 'ยอดรวมโดยประมาณ'
              : 'Estimated total'
            : th
              ? 'ยอดรวมสุทธิ'
              : 'Order total'}
        </strong>
        <strong>
          ฿{moneyText(order.final_total ?? order.estimated_total)}
        </strong>
      </div>

      {phone && /^\+?\d+$/.test(phone) && (
        <div className="saved-orders-actions">
          <a className="shop-secondary-action" href={`tel:${phone}`}>
            <Phone size={17} aria-hidden="true" />
            {th ? 'ติดต่อร้าน' : 'Contact store'}
          </a>
        </div>
      )}
      <Link className="saved-orders-full-link" to={path}>
        {needsPayment
          ? th
            ? 'ตรวจสถานะการชำระเงิน'
            : 'Check payment'
          : th
            ? 'ดูรายละเอียดทั้งหมด'
            : 'View full order details'}
        <ChevronRight size={15} aria-hidden="true" />
      </Link>
    </section>
  );
}

function loadOrders() {
  try {
    return readSavedOrders();
  } catch {
    return null;
  }
}

export function ShopSavedOrders() {
  const { t, language, localize, formatDateTime } = useLanguage();
  const th = language === 'th';
  const [entries, setEntries] = useState(loadOrders);
  const [history, setHistory] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>();
  const results = useQueries({
    queries: (entries ?? []).map(({ slug, orderId, token }) => ({
      queryKey: ['storefront-saved-order', slug, orderId, token],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        storefrontRequest<OnlineOrder>(`/${encodeURIComponent(slug)}/track`, {
          body: { order_id: orderId, access_token: token },
          signal,
        }),
      retry: false as const,
      gcTime: 0,
    })),
  });
  const rows = (entries ?? []).map((entry, index) => ({
    entry,
    result: results[index],
  }));
  const visible = rows
    .flatMap(({ entry, result }) => {
      const order = result.data;
      if (!order || result.isError || (history && isActive(order.status)))
        return [];
      const needsPayment =
        order.status === 'PENDING' &&
        entry.onlinePayment &&
        order.payment_status !== 'PAID_AT_STORE';
      const label = needsPayment
        ? th
          ? 'ตรวจสถานะการชำระเงิน'
          : 'Check payment'
        : order.status === 'PENDING' && entry.onlinePayment
          ? t('storefront.paymentStates.PAID')
          : localize(orderStatusLabels[order.status]);
      return [
        {
          entry,
          order,
          label,
          needsPayment,
          key: savedOrderKey(entry),
        },
      ];
    })
    .sort(
      (a, b) => Date.parse(b.order.created_at) - Date.parse(a.order.created_at),
    );
  const selected =
    visible.find(({ key }) => key === selectedKey) ??
    visible.find(({ order }) => isActive(order.status)) ??
    visible[0];
  const unavailable = rows.filter(({ result }) => result.isError);
  const loading = rows.some(({ result }) => result.isPending);
  const trackingTitle = th ? 'ติดตามคำสั่งซื้อ' : 'Track orders';

  useEffect(() => {
    const reload = () => setEntries(loadOrders());
    window.addEventListener('storage', reload);
    window.addEventListener('pageshow', reload);
    return () => {
      window.removeEventListener('storage', reload);
      window.removeEventListener('pageshow', reload);
    };
  }, []);

  return (
    <div className="saved-orders-page">
      <header className="saved-orders-heading">
        <Package size={40} aria-hidden="true" />
        <div>
          <h1>{trackingTitle}</h1>
          <p>
            {th
              ? 'ดูสถานะและประวัติคำสั่งซื้อที่บันทึกบนเบราว์เซอร์นี้'
              : 'Track orders and view order history saved in this browser.'}
          </p>
        </div>
      </header>
      <div
        className="saved-orders-switch"
        role="group"
        aria-label={th ? 'มุมมองคำสั่งซื้อ' : 'Order view'}
      >
        <button
          type="button"
          aria-pressed={!history}
          onClick={() => setHistory(false)}
        >
          <Package size={19} aria-hidden="true" />
          {trackingTitle}
        </button>
        <button
          type="button"
          aria-pressed={history}
          onClick={() => setHistory(true)}
        >
          <History size={19} aria-hidden="true" />
          {th ? 'ประวัติคำสั่งซื้อ' : 'Order history'}
        </button>
      </div>
      {entries === null ? (
        <p className="saved-orders-panel" role="alert">
          {t('storefront.theBrowserCouldNotSaveTheTracking')}
        </p>
      ) : entries.length === 0 ? (
        <div className="saved-orders-panel saved-orders-empty">
          <p>
            {th ? 'ยังไม่มีคำสั่งซื้อที่บันทึกไว้' : 'No saved orders yet.'}
          </p>
          <Link className="shop-secondary-action" to="/shop">
            {th ? 'ดูร้านทั้งหมด' : 'Browse stores'}
          </Link>
        </div>
      ) : null}
      {loading && <Loading>{t('storefront.checkingOrderStatus')}</Loading>}
      {selected ? (
        <div className="saved-orders-grid">
          <section
            className="saved-orders-panel"
            aria-labelledby="saved-orders-list-heading"
          >
            <h2 id="saved-orders-list-heading">
              {history
                ? th
                  ? 'รายการที่ผ่านมา'
                  : 'Past orders'
                : th
                  ? 'คำสั่งซื้อล่าสุดของคุณ'
                  : 'Your recent orders'}
            </h2>
            <ul className="saved-orders-list">
              {visible.map(({ key, order, label }) => (
                <li key={key}>
                  <button
                    className="saved-orders-row"
                    type="button"
                    aria-pressed={key === selected.key}
                    aria-controls="saved-order-details"
                    onClick={() => setSelectedKey(key)}
                  >
                    <span className="saved-orders-thumb">
                      <UtensilsCrossed size={22} aria-hidden="true" />
                    </span>
                    <span className="saved-orders-copy">
                      <strong>{order.number}</strong>
                      <span className="saved-orders-store">
                        <Store size={15} aria-hidden="true" />
                        {order.store_name}
                      </span>
                      <time dateTime={order.created_at}>
                        {formatDateTime(order.created_at)}
                      </time>
                    </span>
                    <OrderStatusBadge status={order.status} label={label} />
                    <strong className="saved-orders-price">
                      ฿{moneyText(order.final_total ?? order.estimated_total)}
                    </strong>
                    <ChevronRight
                      className="saved-orders-chevron"
                      size={17}
                      aria-hidden="true"
                    />
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <SavedOrderDetails
            order={selected.order}
            path={savedOrderPath(selected.entry)}
            label={selected.label}
            needsPayment={selected.needsPayment}
          />
        </div>
      ) : history && !loading && entries?.length && unavailable.length === 0 ? (
        <p className="saved-orders-panel">
          {th ? 'ยังไม่มีคำสั่งซื้อในประวัติ' : 'No past orders yet.'}
        </p>
      ) : null}
      {unavailable.length > 0 && (
        <Card>
          <p role="status">
            {language === 'th'
              ? 'บางออเดอร์เปิดไม่ได้ในตอนนี้'
              : 'Some orders could not be loaded.'}
          </p>
          <Button
            className="button-secondary"
            onClick={() => {
              for (const { result } of unavailable) void result.refetch();
            }}
          >
            {t('common.retry')}
          </Button>
        </Card>
      )}
    </div>
  );
}
