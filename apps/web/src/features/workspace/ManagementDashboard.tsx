import { useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  BarChart3,
  Clock3,
  Coins,
  QrCode,
  ReceiptText,
  ShoppingBag,
  Store,
  TrendingUp,
} from 'lucide-react';
import { useLanguage } from '../../app/language';
import { useRestaurantScope } from '../restaurant/restaurant-hooks';
import { WorkspaceLink as Link } from '../../app/WorkspaceNavigation';
import { paths } from '../../app/routes';
import { Card, ErrorState, Loading, Tag } from '../../components/ui/primitives';
import { StandardPageHeader } from '../../components/ui/StandardPage';
import { ApiError } from '../../lib/api';
import { moneyText, posRequest } from '../../lib/pos-api';
import { MFARequiredState } from '../organization/MFARequiredState';
import {
  getRestaurantAvailability,
  restaurantAvailabilityKey,
} from '../organization/availability-api';
import {
  centsText,
  orderStatusLabels,
  type OnlineOrder,
  type ShopPage,
  type ShopSettings,
} from '../../lib/storefront-api';
import type { OrganizationContext } from '../../lib/organization-api';
import {
  dashboardDay,
  dashboardHour,
  periodGranularity,
  readDashboardSales,
  type SalesBucket,
  type SalesGranularity,
  type SalesPeriod,
} from './dashboard-sales';
import type { Language } from '../../i18n';
import './management-dashboard.css';

const money = (cents: bigint) => `฿${moneyText(centsText(cents))}`;
const hourRange = (hour: number) =>
  `${dashboardHour(hour)}–${dashboardHour(hour + 1)}`;
const orderTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok',
  hour: '2-digit',
  minute: '2-digit',
});

const chartCopy = {
  hour: {
    title: 'dashboard.hourlySales',
    description: 'dashboard.hourlyDescription',
    details: 'dashboard.hourlyDetails',
    column: 'dashboard.hour',
    peak: 'dashboard.peakHour',
  },
  day: {
    title: 'dashboard.dailySales',
    description: 'dashboard.dailyDescription',
    details: 'dashboard.dailyDetails',
    column: 'dashboard.day',
    peak: 'dashboard.peakDay',
  },
  month: {
    title: 'dashboard.monthlySales',
    description: 'dashboard.monthlyDescription',
    details: 'dashboard.monthlyDetails',
    column: 'dashboard.month',
    peak: 'dashboard.peakMonth',
  },
  year: {
    title: 'dashboard.yearlySales',
    description: 'dashboard.yearlyDescription',
    details: 'dashboard.yearlyDetails',
    column: 'dashboard.year',
    peak: 'dashboard.peakYear',
  },
} as const;

function dateLocale(language: Language) {
  return language === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB';
}

function formatBucketLabel(
  granularity: SalesGranularity,
  key: string,
  language: Language,
) {
  if (granularity === 'hour') return hourRange(Number(key));
  if (granularity === 'day') {
    return new Intl.DateTimeFormat(dateLocale(language), {
      timeZone: 'Asia/Bangkok',
      day: 'numeric',
      month: 'short',
    }).format(new Date(`${key}T05:00:00Z`));
  }
  if (granularity === 'month') {
    return new Intl.DateTimeFormat(dateLocale(language), {
      timeZone: 'Asia/Bangkok',
      month: 'short',
      year: 'numeric',
    }).format(new Date(`${key}-15T05:00:00Z`));
  }
  return key;
}

function buildAxisLabels(
  granularity: SalesGranularity,
  buckets: SalesBucket[],
  language: Language,
) {
  if (granularity === 'hour') {
    return {
      aligned: false,
      dense: false,
      labels: [0, 6, 12, 18, 24].map((hour) =>
        hour === 24 ? '24:00' : dashboardHour(hour),
      ),
    };
  }
  if (granularity === 'day') {
    const totalDays = buckets.length;
    return {
      aligned: false,
      dense: false,
      labels: [1, 8, 15, 22, totalDays].map(String),
    };
  }
  if (granularity === 'month') {
    const monthShort = new Intl.DateTimeFormat(dateLocale(language), {
      timeZone: 'Asia/Bangkok',
      month: 'short',
    });
    return {
      aligned: true,
      dense: true,
      labels: buckets.map((bucket) =>
        monthShort.format(new Date(`${bucket.key}-15T05:00:00Z`)),
      ),
    };
  }
  if (buckets.length <= 12) {
    return {
      aligned: true,
      dense: buckets.length > 6,
      labels: buckets.map((bucket) => bucket.key),
    };
  }
  const last = buckets.length - 1;
  const indices = [
    0,
    Math.round(last / 4),
    Math.round(last / 2),
    Math.round((last * 3) / 4),
    last,
  ];
  return {
    aligned: false,
    dense: false,
    labels: indices.map((index) => buckets[index].key),
  };
}

export function ManagementDashboard({
  organization,
}: {
  organization: OrganizationContext['organization'];
}) {
  const { t, language } = useLanguage();
  const { user, org, branch, csrf, can } = useRestaurantScope();
  const today = dashboardDay(new Date());
  const [currentYear, currentMonth] = today.split('-');
  const [periodKind, setPeriodKind] = useState<SalesPeriod['kind']>('all');
  const [selectedDay, setSelectedDay] = useState('');
  const [selectedYear, setSelectedYear] = useState('');
  const [selectedMonth, setSelectedMonth] = useState('');
  const year = selectedYear || currentYear;
  const month = selectedMonth || currentMonth;
  const granularity = periodGranularity(periodKind);
  const period: SalesPeriod =
    periodKind === 'all'
      ? { kind: 'all' }
      : {
          kind: periodKind,
          value:
            periodKind === 'day'
              ? selectedDay || today
              : periodKind === 'month'
                ? `${year}-${month}`
                : year,
        };
  const canReadSales = can('sales.read');
  const canReadOrders = can('online_orders.read');
  const canReadStore = can('storefront.manage');
  const canManageTables =
    organization.business_type === 'RESTAURANT' && can('organization.update');
  const scope = ['tenant', user, org, branch, 'management-dashboard'];
  const sales = useQuery({
    queryKey: [...scope, 'sales', period, canReadSales],
    queryFn: ({ signal }) => readDashboardSales(org, branch, period, signal),
    enabled: !!(user && org && branch && canReadSales),
    retry: false,
  });
  const orders = useQuery({
    queryKey: [...scope, 'orders', canReadOrders],
    queryFn: ({ signal }) =>
      posRequest<ShopPage<OnlineOrder>>(
        org,
        `/online-orders?${new URLSearchParams({ branch_id: branch, page: '1' })}`,
        { signal },
      ),
    enabled: !!(user && org && branch && canReadOrders),
    retry: false,
  });
  const storefrontKey = [...scope, 'storefront', canReadStore];
  const storefront = useQuery({
    queryKey: storefrontKey,
    queryFn: ({ signal }) =>
      posRequest<ShopSettings | null>(org, '/storefront', { signal }),
    enabled: !!(user && org && canReadStore),
    retry: false,
  });

  return (
    <div className="management-dashboard management-record-page">
      <StandardPageHeader
        className="dashboard-heading"
        icon={<Store size={22} />}
        title={t('dashboard.greeting', { name: organization.name })}
        headingTabIndex={-1}
        description={t('dashboard.overviewDescription')}
        actions={
          branch &&
          canReadSales && (
            <div className="dashboard-report-filters">
              <select
                className="dashboard-date"
                aria-label={t('dashboard.reportPeriod')}
                value={periodKind}
                onChange={(event) =>
                  setPeriodKind(event.target.value as SalesPeriod['kind'])
                }
              >
                <option value="all">{t('dashboard.periodAll')}</option>
                <option value="day">{t('dashboard.periodDay')}</option>
                <option value="month">{t('dashboard.periodMonth')}</option>
                <option value="year">{t('dashboard.periodYear')}</option>
              </select>
              {periodKind === 'day' && (
                <label className="dashboard-date">
                  <input
                    aria-label={t('dashboard.reportDate')}
                    type="date"
                    value={selectedDay || today}
                    min="1900-01-01"
                    max={today}
                    onChange={(event) =>
                      setSelectedDay(
                        event.target.validity.valid ? event.target.value : '',
                      )
                    }
                  />
                </label>
              )}
              {periodKind === 'month' && (
                <select
                  className="dashboard-date"
                  aria-label={t('dashboard.reportMonth')}
                  value={month}
                  onChange={(event) => setSelectedMonth(event.target.value)}
                >
                  {Array.from({ length: 12 }, (_, index) => {
                    const value = String(index + 1).padStart(2, '0');
                    return (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    );
                  })}
                </select>
              )}
              {(periodKind === 'month' || periodKind === 'year') && (
                <select
                  className="dashboard-date"
                  aria-label={t('dashboard.reportYear')}
                  value={year}
                  onChange={(event) => setSelectedYear(event.target.value)}
                >
                  {Array.from(
                    { length: Number(currentYear) - 1899 },
                    (_, index) => {
                      const value = Number(currentYear) - index;
                      return (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      );
                    },
                  )}
                </select>
              )}
            </div>
          )
        }
      />
      <div
        className={`dashboard-layout${canReadStore || canManageTables ? ' dashboard-with-aside' : ''}`}
      >
        <div className="dashboard-flow">
          {!branch && (canReadSales || canReadOrders) && (
            <p role="status" className="dashboard-feedback">
              {t('dashboard.noBranch')}
            </p>
          )}
          {!!branch && canReadSales && (
            <>
              <div className="dashboard-metrics">
                {[
                  {
                    label: t('dashboard.salesTotal'),
                    icon: Coins,
                    value: sales.data && money(sales.data.cents),
                  },
                  {
                    label: t('dashboard.salesCount'),
                    icon: ReceiptText,
                    value: sales.data?.count.toLocaleString(),
                  },
                  {
                    label: t('dashboard.averageBill'),
                    icon: ShoppingBag,
                    value:
                      sales.data?.average != null
                        ? money(sales.data.average)
                        : undefined,
                  },
                  {
                    label: t(chartCopy[granularity].peak),
                    icon: TrendingUp,
                    value:
                      sales.data?.peak != null
                        ? formatBucketLabel(
                            sales.data.granularity,
                            sales.data.buckets[sales.data.peak].key,
                            language,
                          )
                        : undefined,
                  },
                ].map(({ label, icon: Icon, value }, index) => (
                  <Card
                    key={label}
                    className={`dashboard-panel dashboard-metric${index === 0 ? ' dashboard-metric-highlight' : ''}`}
                  >
                    <h3>
                      <Icon size={17} aria-hidden="true" />
                      {label}
                    </h3>
                    <strong
                      className={
                        index === 3 ? 'dashboard-peak-hour' : undefined
                      }
                    >
                      {sales.isError ? '—' : (value ?? '—')}
                    </strong>
                  </Card>
                ))}
              </div>
              <SalesChart sales={sales} granularity={granularity} />
            </>
          )}
          {!!branch && canReadOrders && <RecentOrders orders={orders} />}
        </div>
        {(canReadStore || canManageTables) && (
          <div className="dashboard-flow dashboard-side">
            {canReadStore && (
              <StoreStatus
                key={JSON.stringify(scope)}
                storefront={storefront}
                today={today}
                showRestaurantHours={canManageTables}
                storefrontKey={storefrontKey}
                user={user}
                org={org}
                csrf={csrf}
              />
            )}
            {canManageTables && (
              <Card className="dashboard-panel dashboard-qr">
                <QrCode size={26} aria-hidden="true" />
                <div>
                  <h2>{t('dashboard.tableQr')}</h2>
                  <p>{t('dashboard.tableQrDescription')}</p>
                  <Link className="dashboard-link" to={paths.diningTables}>
                    {t('dashboard.manageQr')}{' '}
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </div>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SalesChart({
  sales,
  granularity,
}: {
  sales: ReturnType<
    typeof useQuery<Awaited<ReturnType<typeof readDashboardSales>>>
  >;
  granularity: SalesGranularity;
}) {
  const { t, language } = useLanguage();
  const [metric, setMetric] = useState<'cents' | 'count'>('cents');
  const activeGranularity = sales.data?.granularity ?? granularity;
  const copy = chartCopy[activeGranularity];
  const buckets = sales.data?.buckets ?? [];
  const values = buckets.map((bucket) => BigInt(bucket[metric]));
  const max = values.reduce(
    (highest, value) => (value > highest ? value : highest),
    0n,
  );
  const peak = max > 0n ? values.indexOf(max) : -1;
  const format = (value: bigint) =>
    metric === 'cents' ? money(value) : value.toLocaleString();
  const axis = buildAxisLabels(activeGranularity, buckets, language);
  const barStyle = {
    '--dashboard-bar-count': Math.max(buckets.length, 1),
  } as CSSProperties;

  return (
    <Card className="dashboard-panel dashboard-chart">
      <div className="dashboard-panel-heading">
        <div>
          <h2>
            <BarChart3 size={18} aria-hidden="true" />
            {t(copy.title)}
          </h2>
          <p>{t(copy.description)}</p>
        </div>
        {!sales.isError && !!sales.data?.count && (
          <div
            className="dashboard-segment"
            role="group"
            aria-label={t(copy.title)}
          >
            <button
              type="button"
              aria-pressed={metric === 'cents'}
              onClick={() => setMetric('cents')}
            >
              {t('dashboard.salesAmount')}
            </button>
            <button
              type="button"
              aria-pressed={metric === 'count'}
              onClick={() => setMetric('count')}
            >
              {t('dashboard.billCount')}
            </button>
          </div>
        )}
      </div>
      {sales.isPending ? (
        <Loading>{t('dashboard.loadingSales')}</Loading>
      ) : sales.isError ? (
        <ErrorState
          message={t('dashboard.salesUnavailable')}
          retry={() => void sales.refetch()}
        />
      ) : !sales.data?.count ? (
        <p className="dashboard-feedback" role="status">
          {t('dashboard.noSales')}
        </p>
      ) : (
        <>
          <div className="dashboard-plot" aria-hidden="true">
            <div className="dashboard-scale">
              <span>{format(max)}</span>
              <span>{format(0n)}</span>
            </div>
            <div>
              <div className="dashboard-bars" style={barStyle}>
                {buckets.map((bucket, index) => {
                  const value = values[index];
                  const label = formatBucketLabel(
                    activeGranularity,
                    bucket.key,
                    language,
                  );
                  return (
                    <div key={bucket.key} title={`${label} · ${format(value)}`}>
                      <span
                        className={
                          index === peak ? 'dashboard-bar-peak' : undefined
                        }
                        style={{
                          height: max
                            ? `${Number((value * 10000n) / max) / 100}%`
                            : 0,
                        }}
                      />
                    </div>
                  );
                })}
              </div>
              <div
                className={`dashboard-plot-labels${axis.aligned ? ' dashboard-plot-labels-aligned' : ''}${axis.dense ? ' dashboard-plot-labels-dense' : ''}`}
                style={axis.aligned ? barStyle : undefined}
              >
                {axis.labels.map((label, index) => (
                  <span key={`${activeGranularity}-${index}-${label}`}>
                    {label}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <details className="dashboard-hourly-details">
            <summary>{t(copy.details)}</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t(copy.column)}</th>
                  <th scope="col">
                    {t(
                      metric === 'cents'
                        ? 'dashboard.salesAmount'
                        : 'dashboard.billCount',
                    )}
                  </th>
                </tr>
              </thead>
              <tbody>
                {buckets.map((bucket, index) => (
                  <tr key={bucket.key}>
                    <th scope="row">
                      {formatBucketLabel(
                        activeGranularity,
                        bucket.key,
                        language,
                      )}
                    </th>
                    <td>{format(values[index])}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </Card>
  );
}

function RecentOrders({
  orders,
}: {
  orders: ReturnType<typeof useQuery<ShopPage<OnlineOrder>>>;
}) {
  const { t, localize } = useLanguage();
  const headers = [
    t('dashboard.orderNumber'),
    t('dashboard.orderChannel'),
    t('dashboard.orderItems'),
    t('pos.total'),
    t('auth.status'),
    t('dashboard.orderTime'),
  ];
  return (
    <Card className="dashboard-panel dashboard-orders">
      <div className="dashboard-panel-heading">
        <h2>
          <ShoppingBag size={18} aria-hidden="true" />
          {t('dashboard.recentOrders')}
        </h2>
        <Link className="dashboard-link" to={paths.orders}>
          {t('dashboard.allOrders')}
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
      {orders.isPending ? (
        <Loading>{t('storefront.loadingOrders')}</Loading>
      ) : orders.isError ? (
        <ErrorState
          message={t('dashboard.orderLoadFailed')}
          retry={() => void orders.refetch()}
        />
      ) : !orders.data?.items.length ? (
        <p className="dashboard-feedback" role="status">
          {t('storefront.noOrdersListedYet')}
        </p>
      ) : (
        <table
          className="dashboard-order-table"
          role="table"
          aria-label={t('dashboard.recentOrders')}
        >
          <thead role="rowgroup">
            <tr role="row">
              {headers.map((header) => (
                <th key={header} scope="col" role="columnheader">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {orders.data.items.slice(0, 5).map((order) => {
              const channel = order.table_code
                ? 'dineIn'
                : order.fulfillment === 'DELIVERY'
                  ? 'delivery'
                  : order.fulfillment === 'PICKUP'
                    ? 'pickup'
                    : 'online';
              const cells = [
                <Link to={`${paths.orders}/${encodeURIComponent(order.id)}`}>
                  {order.number}
                </Link>,
                <Tag>{t(`dashboard.${channel}`)}</Tag>,
                order.items
                  .map((item) => `${item.product_name} ×${item.quantity}`)
                  .join(', ') || '—',
                <strong>
                  ฿{moneyText(order.final_total ?? order.estimated_total)}
                </strong>,
                <Tag
                  tone={
                    order.status === 'COMPLETED' || order.status === 'READY'
                      ? 'success'
                      : order.status === 'PREPARING' ||
                          order.status === 'PENDING'
                        ? 'amber'
                        : 'neutral'
                  }
                >
                  {localize(orderStatusLabels[order.status])}
                </Tag>,
                <time dateTime={order.created_at}>
                  {orderTime.format(new Date(order.created_at))}
                </time>,
              ];
              return (
                <tr key={order.id} role="row">
                  {cells.map((cell, index) => (
                    <td key={headers[index]} role="cell">
                      <span className="dashboard-cell-label" aria-hidden="true">
                        {headers[index]}
                      </span>
                      {cell}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function StoreStatus({
  storefront,
  today,
  showRestaurantHours,
  storefrontKey,
  user,
  org,
  csrf,
}: {
  storefront: ReturnType<typeof useQuery<ShopSettings | null>>;
  today: string;
  showRestaurantHours: boolean;
  storefrontKey: readonly unknown[];
  user: string;
  org: string;
  csrf: string | undefined;
}) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const submitting = useRef(false);
  const store = storefront.data;
  const changeStatus = useMutation({
    retry: false,
    mutationFn: (current: ShopSettings) =>
      posRequest<ShopSettings>(org, '/storefront', {
        method: 'PUT',
        csrf,
        body: {
          slug: current.slug,
          name: current.name,
          description: current.description,
          contact_phone: current.contact_phone,
          pickup_instructions: current.pickup_instructions,
          delivery_enabled: current.delivery_enabled,
          shipping_fee: current.shipping_fee,
          category_codes: current.category_codes,
          terminal_id: current.terminal_id,
          online_terminal_id: current.online_terminal_id,
          published: current.published,
          accepting_orders: !current.accepting_orders,
          revision: current.revision,
        },
      }),
    onSettled: async (saved, error) => {
      try {
        if (saved) {
          await client.cancelQueries({ queryKey: storefrontKey, exact: true });
          client.setQueryData<ShopSettings | null>(storefrontKey, (cached) =>
            cached && cached.revision > saved.revision ? cached : saved,
          );
          await Promise.all([
            client.invalidateQueries({
              queryKey: ['tenant', user, org],
              predicate: (query) =>
                query.queryKey.includes('storefront-admin') ||
                query.queryKey.includes('storefront-settings') ||
                (query.queryKey.includes('management-dashboard') &&
                  query.queryKey.includes('storefront') &&
                  query.queryKey[3] !== storefrontKey[3]),
            }),
            client.invalidateQueries({ queryKey: ['storefront-directory'] }),
            client.invalidateQueries({ queryKey: ['storefront', saved.slug] }),
          ]);
        } else if (!(
          error instanceof ApiError && error.code === 'MFA_REQUIRED'
        )) {
          // A failed response may have followed a committed write. Refresh without replaying it.
          await client.invalidateQueries({
            queryKey: storefrontKey,
            exact: true,
          });
        }
      } finally {
        submitting.current = false;
      }
    },
  });
  const useMfa =
    changeStatus.error instanceof ApiError &&
    changeStatus.error.code === 'MFA_REQUIRED';
  const hours = store?.opening_hours;
  const isClosedToday =
    hours?.closed_weekday === new Date(`${today}T00:00:00Z`).getUTCDay();
  const accepting = store?.published && store.accepting_orders;
  return (
    <Card className="dashboard-panel dashboard-store">
      <div
        className={`dashboard-panel-heading${accepting && !storefront.isError ? ' dashboard-store-accepting' : ''}`}
      >
        <div>
          <h2>
            <Store size={18} aria-hidden="true" />
            {t('dashboard.storeStatus')}
          </h2>
          {store && !storefront.isError && (
            <Tag tone={accepting ? 'success' : 'neutral'}>
              {t(
                accepting
                  ? 'dashboard.accepting'
                  : store.published
                    ? 'dashboard.paused'
                    : 'dashboard.unpublished',
              )}
            </Tag>
          )}
        </div>
        {store && !storefront.isError && (
          <button
            type="button"
            role="switch"
            className="dashboard-store-switch"
            aria-label={t('dashboard.storeSwitch')}
            aria-checked={!!accepting}
            aria-describedby={
              !store.published || !store.terminal_id
                ? 'dashboard-store-switch-help'
                : undefined
            }
            disabled={
              !csrf ||
              !store.published ||
              !store.terminal_id ||
              changeStatus.isPending
            }
            onClick={() => {
              if (
                submitting.current ||
                !csrf ||
                !store.published ||
                !store.terminal_id
              )
                return;
              submitting.current = true;
              changeStatus.mutate(store);
            }}
          >
            <span aria-hidden="true" />
          </button>
        )}
      </div>
      {store &&
        (!store.published || !store.terminal_id) &&
        !storefront.isError && (
          <p id="dashboard-store-switch-help" className="dashboard-feedback">
            {t('dashboard.storeSwitchUnavailable')}
          </p>
        )}
      {changeStatus.isPending && (
        <Loading>{t('dashboard.storeSwitchSaving')}</Loading>
      )}
      {useMfa ? (
        <MFARequiredState newTab />
      ) : (
        changeStatus.isError && (
          <p role="alert" className="dashboard-feedback dashboard-store-error">
            {t('dashboard.storeSwitchFailed')}
          </p>
        )
      )}
      {showRestaurantHours && <RestaurantHours user={user} org={org} />}
      {storefront.isPending ? (
        <Loading>{t('storefront.loadingSettings')}</Loading>
      ) : storefront.isError ? (
        <ErrorState
          message={t('dashboard.storeLoadFailed')}
          retry={() => void storefront.refetch()}
        />
      ) : !store ? (
        <p className="dashboard-feedback" role="status">
          {t('dashboard.storeNotConfigured')}
        </p>
      ) : (
        <div className="dashboard-store-body">
          {!showRestaurantHours && (
            <div>
              <h3>
                <Clock3 size={16} aria-hidden="true" />
                {t('dashboard.storeHours')}
              </h3>
              <p>
                {isClosedToday
                  ? t('dashboard.closedToday')
                  : hours
                    ? `${hours.opens}–${hours.closes}`
                    : t('dashboard.hoursUnset')}
              </p>
            </div>
          )}
          <div>
            <h3>
              <ShoppingBag size={16} aria-hidden="true" />
              {t('dashboard.availableChannels')}
            </h3>
            <ul>
              <li>{t('dashboard.pickup')}</li>
              {store.delivery_enabled && <li>{t('dashboard.delivery')}</li>}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}

function RestaurantHours({ user, org }: { user: string; org: string }) {
  const { t } = useLanguage();
  const schedule = useQuery({
    queryKey: restaurantAvailabilityKey(user, org),
    queryFn: ({ signal }) => getRestaurantAvailability(org, signal),
    enabled: !!(user && org),
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const data = schedule.data;
  const weekday =
    data &&
    new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      timeZone: data.timezone,
    }).format(new Date());
  const isoDay =
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(weekday ?? '') +
    1;
  const hours = data?.weekly_windows
    .filter((window) => window.weekday === isoDay)
    .sort((a, b) => a.start.localeCompare(b.start));

  return (
    <div className="dashboard-store-body">
      <div>
        <h3>
          <Clock3 size={16} aria-hidden="true" />
          {t('dashboard.storeHours')}
        </h3>
        {schedule.isPending ? (
          <Loading>{t('restaurant.availabilityLoading')}</Loading>
        ) : schedule.error instanceof ApiError &&
          schedule.error.code === 'MFA_REQUIRED' ? (
          <MFARequiredState newTab />
        ) : schedule.isError ? (
          <ErrorState
            message={t('restaurant.loadFailed')}
            retry={() => void schedule.refetch()}
          />
        ) : (
          <p>
            {data?.manual_mode
              ? `${t('organization.settingsOpeningManual')} · ${t(
                  data.global_pause ? 'dashboard.paused' : 'dashboard.accepting',
                )}`
              : hours?.length
                ? hours
                    .map(({ start, end }) =>
                      start === '00:00' && end === '24:00'
                        ? t('organization.settingsOpenAllDay')
                        : `${start}–${end}`,
                    )
                    .join(', ')
                : data?.weekly_windows.length
                  ? t('dashboard.closedToday')
                  : t('dashboard.hoursUnset')}
          </p>
        )}
      </div>
    </div>
  );
}
