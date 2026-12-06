import {
  exactDecimal,
  posRequest,
  type POSPage,
  type SaleSummary,
} from '../../lib/pos-api';

const bangkok = 'Asia/Bangkok';
const dayFormat = new Intl.DateTimeFormat('sv-SE', {
  timeZone: bangkok,
  dateStyle: 'short',
});
const hourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: bangkok,
  hour: '2-digit',
  hourCycle: 'h23',
});

export function dashboardDay(date: Date) {
  return dayFormat.format(date);
}

export function dashboardHour(hour: number) {
  return `${String(hour % 24).padStart(2, '0')}:00`;
}

export type SalesPeriod =
  | { kind: 'all' }
  | { kind: 'day' | 'month' | 'year'; value: string };

export type SalesGranularity = 'hour' | 'day' | 'month' | 'year';

export interface SalesBucket {
  key: string;
  cents: bigint;
  count: number;
}

export function periodGranularity(kind: SalesPeriod['kind']): SalesGranularity {
  switch (kind) {
    case 'day':
      return 'hour';
    case 'month':
      return 'day';
    case 'year':
      return 'month';
    case 'all':
      return 'year';
  }
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function reportBounds(period: SalesPeriod) {
  if (period.kind === 'all') return null;
  const [year, month = 1, day = 1] = period.value.split('-').map(Number);
  const start = Date.UTC(year, month - 1, day, -7);
  const next = Date.UTC(
    year + Number(period.kind === 'year'),
    month - 1 + Number(period.kind === 'month'),
    day + Number(period.kind === 'day'),
    -7,
  );
  return { start, next };
}

function createBuckets(period: SalesPeriod): SalesBucket[] {
  if (period.kind === 'day') {
    return Array.from({ length: 24 }, (_, hour) => ({
      key: String(hour).padStart(2, '0'),
      cents: 0n,
      count: 0,
    }));
  }
  if (period.kind === 'month') {
    const [year, month] = period.value.split('-').map(Number);
    const totalDays = daysInMonth(year, month);
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    return Array.from({ length: totalDays }, (_, index) => ({
      key: `${prefix}-${String(index + 1).padStart(2, '0')}`,
      cents: 0n,
      count: 0,
    }));
  }
  if (period.kind === 'year') {
    return Array.from({ length: 12 }, (_, index) => ({
      key: `${period.value}-${String(index + 1).padStart(2, '0')}`,
      cents: 0n,
      count: 0,
    }));
  }
  return [];
}

export async function readDashboardSales(
  org: string,
  branch: string,
  period: SalesPeriod,
  signal: AbortSignal,
) {
  const bounds = reportBounds(period);
  const filters = new URLSearchParams({
    branch_id: branch,
    status: 'COMPLETED',
  });
  if (bounds) {
    filters.set('from', new Date(bounds.start).toISOString());
    // The API uses an inclusive upper bound with PostgreSQL microsecond precision.
    filters.set(
      'to',
      new Date(bounds.next - 1000).toISOString().replace('.000Z', '.999999Z'),
    );
  }
  const pageSize = 100;
  filters.set('page_size', String(pageSize));
  const granularity = periodGranularity(period.kind);
  const fixedBuckets = createBuckets(period);
  const yearlyMap = new Map<number, { cents: bigint; count: number }>();
  const seen = new Set<string>();
  let cents = 0n;
  let expected = 0;
  for (let page = 1; ; page++) {
    filters.set('page', String(page));
    const result = await posRequest<POSPage<SaleSummary>>(
      org,
      `/sales?${filters}`,
      { signal },
    );
    if (page === 1) expected = result.total;
    // Reject incomplete totals; the API accepts at most 100,000 pages.
    if (
      !Number.isSafeInteger(expected) ||
      expected < 0 ||
      expected > 100_000 * pageSize ||
      result.total !== expected
    )
      throw new Error('Incomplete sales report');
    if (result.items.length !== Math.min(pageSize, expected - seen.size))
      throw new Error('Incomplete sales page');
    for (const sale of result.items) {
      const amount = exactDecimal(sale.grand_total);
      const completed = Date.parse(sale.completed_at);
      if (
        seen.has(sale.id) ||
        amount === null ||
        !Number.isFinite(completed) ||
        (bounds && (completed < bounds.start || completed >= bounds.next))
      )
        throw new Error('Invalid sales report data');
      seen.add(sale.id);
      cents += amount;
      if (granularity === 'hour') {
        const bucket = fixedBuckets[Number(hourFormat.format(completed))];
        bucket.cents += amount;
        bucket.count++;
      } else {
        const dayText = dayFormat.format(completed);
        if (granularity === 'day') {
          const bucket = fixedBuckets[Number(dayText.slice(8, 10)) - 1];
          bucket.cents += amount;
          bucket.count++;
        } else if (granularity === 'month') {
          const bucket = fixedBuckets[Number(dayText.slice(5, 7)) - 1];
          bucket.cents += amount;
          bucket.count++;
        } else {
          const saleYear = Number(dayText.slice(0, 4));
          const existing = yearlyMap.get(saleYear);
          if (existing) {
            existing.cents += amount;
            existing.count++;
          } else {
            yearlyMap.set(saleYear, { cents: amount, count: 1 });
          }
        }
      }
    }
    if (seen.size === expected) break;
  }
  let buckets = fixedBuckets;
  if (granularity === 'year' && yearlyMap.size > 0) {
    const years = [...yearlyMap.keys()].sort((a, b) => a - b);
    const minYear = years[0];
    const maxYear = years[years.length - 1];
    const keys =
      maxYear - minYear <= 20
        ? Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i)
        : years;
    buckets = keys.map((saleYear) => {
      const totals = yearlyMap.get(saleYear);
      return {
        key: String(saleYear),
        cents: totals?.cents ?? 0n,
        count: totals?.count ?? 0,
      };
    });
  }
  const count = seen.size;
  const average = count
    ? (cents * 2n + BigInt(count)) / (2n * BigInt(count))
    : null;
  const peak =
    count && buckets.length
      ? buckets.reduce(
          (best, bucket, index) =>
            bucket.cents > buckets[best].cents ||
            (bucket.cents === buckets[best].cents &&
              bucket.count > buckets[best].count)
              ? index
              : best,
          0,
        )
      : null;
  return { cents, count, average, granularity, buckets, peak };
}
