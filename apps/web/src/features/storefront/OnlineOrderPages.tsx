import { useLanguage } from '../../app/language';
import '../../styles/management-records.css';
import '../../styles/settings-surfaces.css';
import { useState, type FormEvent, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CreditCard,
  ExternalLink,
  RefreshCw,
  ShoppingBag,
  Store,
} from 'lucide-react';
import { WorkspaceLink as Link } from '../../app/WorkspaceNavigation';
import { useAuth } from '../../app/AuthProvider';
import { useOrganization } from '../../app/OrganizationProvider';
import { Button, Card, Loading, Tag } from '../../components/ui/primitives';
import {
  StandardFilterCard,
  StandardPageHeader,
} from '../../components/ui/StandardPage';
import { ApiError } from '../../lib/api';
import {
  exactDecimal,
  posRequest,
  moneyText,
  type POSTerminal,
  type POSPage,
} from '../../lib/pos-api';
import {
  centsText,
  orderStatusLabels,
  type OnlineOrder,
  type OrderStatus,
  type ShopPage,
  type ShopProduct,
  type ShopSettings,
} from '../../lib/storefront-api';
import { ShopError, ShopPagination } from './StorefrontPage';
import { OrderDetails } from './OrderDetails';
import { foodCategories } from './food-categories';
import './storefront.css';
import './settings-ui.css';
import { paths } from '../../app/routes';

function useScope() {
  const tenant = useOrganization();
  const { state } = useAuth();
  return {
    org: tenant.context?.organization.id ?? '',
    user: state.session?.user.id ?? '',
    csrf: state.session?.csrf_token,
    branch: tenant.branchID,
    tenant,
  };
}
function useShopQuery<Result>(
  path: string,
  enabled = true,
  allowAbsent = false,
) {
  const scope = useScope();
  return useQuery({
    queryKey: [
      'tenant',
      scope.user,
      scope.org,
      scope.branch,
      'storefront-admin',
      scope.tenant.can('storefront.manage'),
      scope.tenant.can('online_orders.manage'),
      path,
    ],
    queryFn: async ({ signal }) => {
      try {
        return await posRequest<Result>(scope.org, path, { signal });
      } catch (error) {
        if (allowAbsent && error instanceof ApiError && error.status === 404)
          return null;
        throw error;
      }
    },
    enabled: !!scope.org && enabled,
    retry: false,
  });
}
function useCommand() {
  const scope = useScope();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      body,
      method = 'POST',
    }: {
      path: string;
      body: object;
      method?: string;
    }) =>
      posRequest<unknown>(scope.org, path, { body, method, csrf: scope.csrf }),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ['tenant', scope.user, scope.org] }),
  });
}
type Command = ReturnType<typeof useCommand>;
type SettingsInput = Pick<
  ShopSettings,
  | 'name'
  | 'description'
  | 'contact_phone'
  | 'pickup_instructions'
  | 'delivery_enabled'
  | 'shipping_fee'
  | 'category_codes'
  | 'published'
  | 'accepting_orders'
  | 'revision'
> & { terminal_id: string; online_terminal_id: string };

export function StorefrontSettingsPage({
  embedded = false,
  listingsOnly = false,
}: { embedded?: boolean; listingsOnly?: boolean } = {}) {
  const { t } = useLanguage();

  const scope = useScope();
  const settings = useShopQuery<ShopSettings>('/storefront', true, true);
  const terminals = useShopQuery<POSPage<POSTerminal>>(
    `/pos/terminals?branch_id=${scope.branch}&status=ACTIVE&page_size=100`,
    !listingsOnly && !!scope.branch,
  );
  const command = useCommand();
  const [search, setSearch] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [page, setPage] = useState(1);
  const listings = useShopQuery<ShopPage<ShopProduct>>(
    `/storefront/products?search=${encodeURIComponent(submitted)}&page=${page}`,
    listingsOnly && !!settings.data,
  );
  return (
    <div className="catalog-page online-admin standard-settings settings-ui">
      {!embedded && (
        <StandardPageHeader
          icon={<Store size={24} />}
          eyebrow={t('storefront.receiveOnlineOrders')}
          title={t(
            listingsOnly
              ? 'storefront.publishedProducts'
              : 'storefront.onlineStorefrontSettings',
          )}
          description={t('storefront.publishSelectedProductsForPickupAndPos')}
          actions={
            <>
              <Link
                className="button button-secondary sales-export-btn"
                to={paths.paymentSettings}
              >
                <CreditCard size={15} aria-hidden="true" />
                <span>{t('storefront.testStripeSandbox')}</span>
              </Link>
              <Link className="button sales-new-sale-btn" to={paths.orders}>
                <ShoppingBag size={15} aria-hidden="true" />
                <span>{t('storefront.manageOrders')}</span>
              </Link>
            </>
          }
        />
      )}

      {embedded && (
        <header className="settings-ui-actions">
          <h2 id="online-storefront-settings">
            {t('storefront.onlineStorefrontSettings')}
          </h2>
          <Link className="button button-secondary" to={paths.paymentSettings}>
            {t('storefront.testStripeSandbox')}
          </Link>
        </header>
      )}
      {settings.isPending ||
      (!listingsOnly && scope.branch && terminals.isPending) ? (
        <Loading>{t('storefront.loadingSettings')}</Loading>
      ) : null}
      {(settings.error || terminals.error) && (
        <ShopError
          error={settings.error || terminals.error}
          retry={() => {
            void settings.refetch();
            void terminals.refetch();
          }}
        />
      )}
      {command.error && <ShopError error={command.error} />}
      {!listingsOnly &&
        settings.isSuccess &&
        (!scope.branch || terminals.data) && (
          <SettingsForm
            key={`${scope.org}:${scope.branch}:${settings.data?.revision ?? 0}`}
            initial={settings.data}
            organizationName={scope.tenant.context?.organization.name ?? ''}
            terminals={terminals.data?.items ?? []}
            command={command}
            embedded={embedded}
          />
        )}
      {listingsOnly && settings.data && (
        <>
          <StandardFilterCard
            title={t('storefront.publishedProducts')}
            headerControls={
              !embedded && (
                <a
                  className="button button-secondary sales-detail-link"
                  href={`/shop/${settings.data.slug}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  <span>{t('storefront.previewStorefront')}</span>
                </a>
              )
            }
            useForm
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(search.trim());
              setPage(1);
            }}
            onReset={() => {
              setSearch('');
              setSubmitted('');
              setPage(1);
            }}
            searchSubmit
            searchLabel={t('customers.search')}
          >
            <div className="sales-filter-field">
              <label htmlFor="listing-search">
                {t('storefront.findProductsToPublish')}
              </label>
              <input
                id="listing-search"
                maxLength={100}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </StandardFilterCard>
          {listings.isPending && (
            <Loading>{t('storefront.loadingProducts')}</Loading>
          )}
          {listings.error && (
            <ShopError
              error={listings.error}
              retry={() => void listings.refetch()}
            />
          )}
          {listings.data?.total === 0 && (
            <p className="sales-empty-message">
              {t('storefront.noProductsListedAddProductsToThe')}
            </p>
          )}
          <div className="online-listings">
            {listings.data?.items.map((item) => (
              <Card key={item.variant_id} className="online-listing">
                <div>
                  <h3>{item.product_name}</h3>
                  <p>
                    {item.variant_name} · {item.sku}
                  </p>
                  <small>
                    ฿{moneyText(item.unit_price)} / {item.unit}{' '}
                    {item.stock_policy !== 'MENU_ONLY' && (
                      <>
                        {t('storefront.stock')} {item.available ?? '—'}
                      </>
                    )}
                  </small>
                </div>
                <div>
                  <Tag tone={item.published ? 'success' : 'neutral'}>
                    {item.published
                      ? t('storefront.published')
                      : t('storefront.unpublished')}
                  </Tag>{' '}
                  {(item.is_sold_out ?? false) && (
                    <Tag tone="amber">{t('storefront.soldOut')}</Tag>
                  )}
                </div>
                <div className="sales-row-actions">
                  <Button
                    className="button-secondary"
                    disabled={
                      command.isPending || (!item.published && !item.saleable)
                    }
                    onClick={() =>
                      command.mutate({
                        path: `/storefront/products/${item.variant_id}`,
                        method: 'PUT',
                        body: {
                          published: !item.published,
                          is_sold_out: item.is_sold_out ?? false,
                          revision: settings.data!.revision,
                        },
                      })
                    }
                  >
                    {item.published
                      ? t('storefront.unpublish')
                      : t('storefront.publishProduct')}
                  </Button>
                  <Button
                    className="button-secondary"
                    disabled={command.isPending || !item.published}
                    onClick={() =>
                      command.mutate({
                        path: `/storefront/products/${item.variant_id}`,
                        method: 'PUT',
                        body: {
                          published: item.published,
                          is_sold_out: !(item.is_sold_out ?? false),
                          revision: settings.data!.revision,
                        },
                      })
                    }
                  >
                    {(item.is_sold_out ?? false)
                      ? t('storefront.markAvailable')
                      : t('storefront.markSoldOut')}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
          {listings.data && (
            <ShopPagination
              page={page}
              total={listings.data.total}
              pageSize={listings.data.page_size}
              change={setPage}
            />
          )}
        </>
      )}
    </div>
  );
}
function SettingsForm({
  initial,
  organizationName,
  terminals,
  command,
  embedded = false,
}: {
  initial: ShopSettings | null;
  organizationName: string;
  terminals: POSTerminal[];
  command: Command;
  embedded?: boolean;
}) {
  const { t, language } = useLanguage();

  const [form, setForm] = useState<SettingsInput>(() => ({
    name: initial?.name ?? organizationName,
    description: initial?.description ?? '',
    contact_phone: initial?.contact_phone ?? '',
    pickup_instructions: initial?.pickup_instructions ?? '',
    delivery_enabled: initial?.delivery_enabled ?? false,
    shipping_fee: initial?.shipping_fee ?? '0.00',
    category_codes: initial?.category_codes ?? [],
    terminal_id: initial?.terminal_id ?? '',
    online_terminal_id: initial?.online_terminal_id ?? '',
    published: initial?.published ?? false,
    accepting_orders: initial?.accepting_orders ?? false,
    revision: initial?.revision ?? 0,
  }));
  const [saved, setSaved] = useState(false);
  const [copyStatus, setCopyStatus] = useState<
    'storefront.publicUrlCopied' | 'storefront.publicUrlCopyFailed'
  >();
  const publicUrl = initial?.slug
    ? new URL(
        `/shop/${encodeURIComponent(initial.slug)}`,
        window.location.origin,
      ).href
    : '';
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopyStatus('storefront.publicUrlCopied');
    } catch {
      setCopyStatus('storefront.publicUrlCopyFailed');
    }
  }
  const draft = !initial?.terminal_id && !form.terminal_id;
  const set = (key: keyof SettingsInput, value: string | boolean) =>
    setForm({ ...form, [key]: value });
  const frontTerminal = terminals.find(
    (terminal) => terminal.id === form.terminal_id,
  );
  const onlineTerminals = terminals.filter(
    (terminal) =>
      terminal.branch_id === frontTerminal?.branch_id &&
      terminal.stock_location_id !== frontTerminal?.stock_location_id,
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    command.mutate(
      { path: '/storefront', body: form, method: 'PUT' },
      {
        onSuccess: () => setSaved(true),
        onError: () => setSaved(false),
      },
    );
  };
  return (
    <form className="online-settings-form" onSubmit={submit}>
      <SettingsSection
        id="storefront-section-store"
        title={t('storefront.sectionStore')}
        help={t('storefront.sectionStoreHelp')}
      >
        <label>
          {t('storefront.storeDisplayName')}
          <input
            required
            maxLength={200}
            value={form.name}
            onChange={(event) => set('name', event.target.value)}
          />
        </label>
        <div className="online-settings-url">
          <label htmlFor="storefront-public-url">
            {t('storefront.publicUrl')}
          </label>
          <input id="storefront-public-url" readOnly value={publicUrl} />
          {publicUrl ? (
            <Button className="button-secondary" onClick={copyUrl}>
              {t('storefront.copyPublicUrl')}
            </Button>
          ) : (
            <small>{t('storefront.publicUrlPending')}</small>
          )}
          {copyStatus && <small role="status">{t(copyStatus)}</small>}
        </div>
        <label className="online-wide">
          {t('storefront.aboutTheStore')}
          <input
            maxLength={1000}
            value={form.description}
            onChange={(event) => set('description', event.target.value)}
          />
        </label>
        <fieldset className="online-food-categories">
          <legend>{t('storefront.customer.foodCategories')}</legend>
          <p>{t('storefront.customer.foodCategoriesHelp')}</p>
          {foodCategories.map(({ code, label }) => (
            <label key={code}>
              <input
                type="checkbox"
                checked={form.category_codes?.includes(code) ?? false}
                onChange={(event) => {
                  const selected = form.category_codes ?? [];
                  setForm({
                    ...form,
                    category_codes: event.target.checked
                      ? [...selected, code]
                      : selected.filter((value) => value !== code),
                  });
                }}
              />
              {t(label)}
            </label>
          ))}
        </fieldset>
      </SettingsSection>
      <SettingsSection
        id="storefront-section-stock"
        title={t('storefront.sectionStock')}
        help={t('storefront.sectionStockHelp')}
      >
        <label>
          {t('storefront.terminalBranchStockSource')}
          <select
            required={!draft}
            value={form.terminal_id}
            onChange={(event) =>
              setForm({
                ...form,
                terminal_id: event.target.value,
                online_terminal_id: '',
              })
            }
          >
            <option value="">
              {t('storefront.selectATerminalInTheCurrentBranch')}
            </option>
            {terminals.map((terminal) => (
              <option value={terminal.id} key={terminal.id}>
                {terminal.name} · {terminal.code}
              </option>
            ))}
          </select>
          <small>{t('storefront.inStoreStockSourceAndDefaultOnline')}</small>
        </label>
        <label>
          {t('storefront.backOfficeWarehouseTerminalForOnlineOrders')}
          <select
            value={form.online_terminal_id}
            disabled={!frontTerminal}
            onChange={(event) => set('online_terminal_id', event.target.value)}
          >
            <option value="">{t('storefront.useTheInStoreStockSource')}</option>
            {onlineTerminals.map((terminal) => (
              <option value={terminal.id} key={terminal.id}>
                {terminal.name} · {terminal.code}
              </option>
            ))}
          </select>
          <small>{t('storefront.selectATerminalLinkedToADifferent')}</small>
        </label>
        {!draft && !terminals.length && (
          <p role="status" className="online-wide online-settings-notice">
            {t('storefront.noActiveTerminalsInThisBranchConfigure')}{' '}
            {!embedded && (
              <Link to="/pos/shifts/open" className="online-terminal-link">
                {language === 'th'
                  ? 'คลิกที่นี่เพื่อไปตั้งค่าเครื่องขาย (POS) ➔'
                  : 'Configure POS Terminal ➔'}
              </Link>
            )}
          </p>
        )}
      </SettingsSection>
      <SettingsSection
        id="storefront-section-fulfillment"
        title={t('storefront.sectionFulfillment')}
        help={t('storefront.sectionFulfillmentHelp')}
      >
        <label>
          {t('storefront.storePhone')}
          <input
            type="tel"
            maxLength={30}
            value={form.contact_phone}
            onChange={(event) => set('contact_phone', event.target.value)}
          />
        </label>
        <label className="online-wide">
          {t('storefront.pickupLocationHoursAndInstructions')}
          <input
            maxLength={1000}
            value={form.pickup_instructions}
            onChange={(event) => set('pickup_instructions', event.target.value)}
            placeholder={t('storefront.addressPickupPointAndContactHours')}
          />
        </label>
        <label className="shop-consent">
          <input
            type="checkbox"
            checked={form.delivery_enabled}
            onChange={(event) => set('delivery_enabled', event.target.checked)}
          />
          {t('storefront.enableDelivery')}
        </label>
        <label>
          {t('storefront.deliveryFee')}
          <input
            inputMode="decimal"
            pattern="(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?"
            value={form.shipping_fee}
            onChange={(event) => set('shipping_fee', event.target.value)}
            aria-describedby="storefront-delivery-fee-help"
          />
          <small id="storefront-delivery-fee-help">
            {t('storefront.deliveryFeeHelp')}
          </small>
        </label>
      </SettingsSection>
      <SettingsSection
        id="storefront-section-publish"
        title={t('storefront.sectionPublish')}
        help={t('storefront.sectionPublishHelp')}
      >
        <label className="shop-consent">
          <input
            type="checkbox"
            checked={form.published}
            disabled={draft}
            onChange={(event) =>
              setForm({
                ...form,
                published: event.target.checked,
                accepting_orders: event.target.checked && form.accepting_orders,
              })
            }
          />
          {t('storefront.publishStorefront')}
        </label>
        <label className="shop-consent">
          <input
            type="checkbox"
            checked={form.accepting_orders}
            disabled={!form.published}
            onChange={(event) => set('accepting_orders', event.target.checked)}
          />
          {t('storefront.acceptOrders')}
        </label>
        <p className="online-wide online-settings-hint">
          {t('storefront.ifOrdersArePendingPauseNewOrders')}
        </p>
      </SettingsSection>
      <div className="online-settings-actions">
        {saved && (
          <p role="status" className="online-settings-saved">
            {t('storefront.settingsSaved')}
          </p>
        )}
        <Button
          type="submit"
          className="online-settings-save"
          disabled={command.isPending || (!draft && !terminals.length)}
        >
          {command.isPending
            ? t('catalog.saving')
            : t('storefront.saveSettings')}
        </Button>
      </div>
    </form>
  );
}
function SettingsSection({
  id,
  title,
  help,
  children,
}: {
  id: string;
  title: string;
  help: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-ui-section" aria-labelledby={id}>
      <header className="settings-ui-section-header">
        <h2 id={id}>{title}</h2>
        <p>{help}</p>
      </header>
      <div className="settings-ui-section-body online-settings-fields">
        {children}
      </div>
    </section>
  );
}
export function OnlineOrdersPage() {
  const { t, localize, formatDateTime } = useLanguage();
  const title = t('storefront.allOrders');
  const columns = [
    t('catalog.rowNumber'),
    t('storefront.orderNumberColumn'),
    t('storefront.orderCustomerColumn'),
    t('storefront.orderPhoneColumn'),
    t('storefront.orderTimeColumn'),
    t('auth.status'),
    t('storefront.orderAmountColumn'),
  ];

  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const scope = useScope();
  const orders = useShopQuery<ShopPage<OnlineOrder>>(
    `/online-orders?branch_id=${scope.branch}&status=${status}&page=${page}`,
    !!scope.branch,
  );
  return (
    <div className="catalog-page online-admin management-record-page">
      <StandardPageHeader
        icon={<ShoppingBag size={24} />}
        title={title}
        actions={
          <>
            <Button
              className="button-secondary sales-export-btn"
              onClick={() => void orders.refetch()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              <span>{t('storefront.refreshList')}</span>
            </Button>
            {scope.tenant.can('pos.access') && (
              <Link className="button button-secondary" to="/pos/shifts">
                {t('pos.paymentReview')}
              </Link>
            )}
          </>
        }
      />

      {!scope.branch && (
        <p role="status">{t('storefront.selectABranchToViewOrders')}</p>
      )}

      <Card className="sales-table-card">
        <div className="management-record-filters">
          <select
            aria-label={t('catalog.filterStatus')}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('purchasing.allStatuses')}</option>
            {Object.entries(orderStatusLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {localize(label)}
              </option>
            ))}
          </select>
        </div>
        {orders.isFetching && (
          <Loading>{t('storefront.loadingOrders')}</Loading>
        )}
        {orders.error && (
          <ShopError error={orders.error} retry={() => void orders.refetch()} />
        )}
        {orders.data?.total === 0 && (
          <p className="sales-empty-message" role="status">
            {t('storefront.noOrdersListedYet')}
          </p>
        )}
        {!!orders.data?.items.length && (
          <div className="table-scroll management-record-table">
            <table className="record-table" role="table" aria-label={title}>
              <thead role="rowgroup">
                <tr role="row">
                  {columns.map((label) => (
                    <th key={label} role="columnheader" scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {orders.data.items.map((order, index) => (
                  <tr key={order.id} role="row">
                    {[
                      (page - 1) * orders.data!.page_size + index + 1,
                      <div>
                        <Link to={`/orders/${order.id}`}>{order.number}</Link>
                        {order.payment_status === 'PAID_AT_STORE' &&
                          order.queue_number && (
                            <div>
                              <small>
                                {t('storefront.queueNumber')}:{' '}
                                {order.queue_number}
                              </small>
                            </div>
                          )}
                      </div>,
                      order.customer_name || '—',
                      order.contact_phone || '—',
                      <time dateTime={order.created_at}>
                        {formatDateTime(order.created_at)}
                      </time>,
                      <Tag
                        tone={
                          order.status === 'COMPLETED' ? 'success' : 'amber'
                        }
                      >
                        {localize(orderStatusLabels[order.status])}
                      </Tag>,
                      <>
                        <strong>
                          ฿
                          {moneyText(
                            order.final_total ?? order.estimated_total,
                          )}
                        </strong>
                        <small>
                          {order.payment_status === 'UNPAID'
                            ? t('storefront.unpaid')
                            : t('storefront.paidInStore')}
                        </small>
                      </>,
                    ].map((value, column) => (
                      <td key={columns[column]} role="cell">
                        <span className="order-cell-label" aria-hidden="true">
                          {columns[column]}
                        </span>
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {orders.data && (
          <ShopPagination
            page={page}
            total={orders.data.total}
            pageSize={orders.data.page_size}
            change={setPage}
          />
        )}
      </Card>
    </div>
  );
}
export function OnlineOrderPage() {
  const { t } = useLanguage();

  const { orderId = '' } = useParams();
  const scope = useScope();
  const order = useShopQuery<
    OnlineOrder & { fulfillment?: 'PICKUP' | 'DELIVERY' }
  >(`/online-orders/${orderId}`, !!orderId);
  const command = useCommand();
  return (
    <div className="catalog-page online-admin management-record-page">
      <StandardPageHeader
        icon={<ShoppingBag size={24} />}
        title={t('storefront.onlineOrderDetails')}
        actions={
          <Link
            className="button button-secondary sales-export-btn"
            to="/orders"
          >
            <ArrowLeft size={15} aria-hidden="true" />
            <span>{t('storefront.backToOrders')}</span>
          </Link>
        }
      />
      {order.isPending && <Loading>{t('storefront.loadingOrders')}</Loading>}
      {order.error && (
        <ShopError error={order.error} retry={() => void order.refetch()} />
      )}
      {command.error && <ShopError error={command.error} />}
      {order.data && (
        <Card>
          <OrderDetails order={order.data} staff />
          {scope.tenant.can('online_orders.manage') && (
            <OrderActions
              key={`${order.data.id}:${order.data.revision}`}
              order={order.data}
              command={command}
            />
          )}
          {order.data.sale_id && (
            <Link to={`/sales/${order.data.sale_id}`}>
              {t('storefront.viewSaleAndReceipt')}
            </Link>
          )}
        </Card>
      )}
    </div>
  );
}
function OrderActions({
  order,
  command,
}: {
  order: OnlineOrder & { fulfillment?: 'PICKUP' | 'DELIVERY' };
  command: Command;
}) {
  const { t, language } = useLanguage();

  const [message, setMessage] = useState('');
  const scope = useScope();
  // Cash orders are paid at handover, so they can be prepared before payment.
  const cash = order.payment_method === 'CASH';
  const transitions: { status: OrderStatus; label: string }[] =
    order.status === 'PENDING'
      ? [
          { status: 'PREPARING', label: t('storefront.startPreparing') },
          { status: 'REJECTED', label: t('storefront.rejectOrder') },
          { status: 'CANCELLED', label: t('storefront.cancelOrder') },
        ]
      : order.status === 'PREPARING'
        ? [
            { status: 'READY', label: t('storefront.markReadyForPickup') },
            { status: 'REJECTED', label: t('storefront.rejectOrder') },
            { status: 'CANCELLED', label: t('storefront.cancelOrder') },
          ]
        : order.status === 'READY'
          ? [{ status: 'CANCELLED', label: t('storefront.cancelOrder') }]
          : [];
  return (
    <section
      className="online-order-actions"
      aria-label={t('storefront.manageOrders')}
    >
      {!!transitions.length && !order.cart_id && (
        <>
          <label>
            {t('storefront.messageToCustomerVisibleToCustomer')}
            <input
              maxLength={1000}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder={t(
                'storefront.provideAReasonBeforeRejectingOrCancelling',
              )}
            />
          </label>
          <div className="shop-actions">
            {transitions.map((action) => (
              <Button
                key={action.status}
                className={
                  action.status === 'PREPARING' || action.status === 'READY'
                    ? ''
                    : 'button-secondary'
                }
                disabled={
                  command.isPending ||
                  (['PREPARING', 'READY'].includes(action.status) &&
                    !cash &&
                    order.payment_status !== 'PAID_AT_STORE') ||
                  (['REJECTED', 'CANCELLED'].includes(action.status) &&
                    !message.trim())
                }
                onClick={() =>
                  command.mutate({
                    path: `/online-orders/${order.id}/status`,
                    body: {
                      status: action.status,
                      message,
                      revision: order.revision,
                    },
                  })
                }
              >
                {action.label}
              </Button>
            ))}
          </div>
        </>
      )}
      {cash &&
        order.status === 'READY' &&
        order.fulfillment === 'PICKUP' &&
        !order.cart_id &&
        scope.tenant.can('pos.cart.manage') &&
        scope.tenant.can('pos.checkout') &&
        scope.tenant.can('pos.payment.cash') && (
          <CashCollection order={order} command={command} />
        )}
      {!cash &&
        order.status === 'READY' &&
        order.payment_status === 'PAID_AT_STORE' &&
        (order.fulfillment === 'PICKUP' || order.fulfillment === 'DELIVERY') &&
        !order.cart_id &&
        scope.tenant.can('online_orders.manage') &&
        scope.tenant.can('pos.cart.manage') &&
        scope.tenant.can('pos.checkout') && (
          <Button
            disabled={command.isPending}
            onClick={() =>
              command.mutate({
                path: `/online-orders/${order.id}/settle-prepaid`,
                body: { revision: order.revision },
              })
            }
          >
            {order.fulfillment === 'DELIVERY'
              ? language === 'th' ? 'สำเร็จ' : 'Complete delivery'
              : language === 'th' ? 'ส่งมอบและปิดยอด' : 'Hand over and settle'}
          </Button>
        )}
      {!cash &&
        order.status === 'READY' &&
        order.payment_status === 'UNPAID' &&
        order.fulfillment === 'PICKUP' &&
        scope.tenant.can('pos.access') &&
        scope.tenant.can('pos.cart.manage') &&
        scope.tenant.can('online_orders.manage') &&
        scope.tenant.can('pos.checkout') && (
          <>
            <Link
              className="button"
              to={`/pos/recovery/online-order/${encodeURIComponent(order.id)}`}
            >
              {order.cart_id
                ? t('storefront.returnToThisOrderSPosCart')
                : t('storefront.customerPickupOpenInPos')}
            </Link>
            <p>{t('storefront.staffMustOpenAShiftAtThe')}</p>
            {order.cart_id && (
              <p className="notice">
                {t('storefront.thisOrderIsAlreadyInPosTo')}
              </p>
            )}
          </>
        )}
    </section>
  );
}

/**
 * Staff take cash for a READY cash pickup order. The sale is recorded at the
 * frozen order total; the entered amount only proves enough cash was received.
 */
function CashCollection({
  order,
  command,
}: {
  order: OnlineOrder;
  command: Command;
}) {
  const { t } = useLanguage();
  const [received, setReceived] = useState(order.estimated_total);
  const total = exactDecimal(order.estimated_total);
  const amount = exactDecimal(received.trim());
  const enough = total !== null && amount !== null && amount >= total;
  return (
    <div className="online-order-cash">
      <p>{t('storefront.cashCollectHint')}</p>
      <label>
        {t('storefront.cashReceived')}
        <input
          inputMode="decimal"
          value={received}
          onChange={(event) => setReceived(event.target.value)}
          aria-describedby="online-order-cash-change"
        />
      </label>
      <p id="online-order-cash-change" role="status">
        {amount === null || total === null
          ? t('storefront.cashEnterAmount')
          : enough
            ? t('storefront.cashChange', {
                amount: moneyText(centsText(amount - total)),
              })
            : t('storefront.cashNotEnough')}
      </p>
      <Button
        disabled={command.isPending || !enough}
        onClick={() =>
          command.mutate({
            path: `/online-orders/${order.id}/settle-cash`,
            body: { revision: order.revision, received: centsText(amount!) },
          })
        }
      >
        {t('storefront.cashCollect')}
      </Button>
      <p>{t('storefront.staffMustOpenAShiftAtThe')}</p>
    </div>
  );
}
