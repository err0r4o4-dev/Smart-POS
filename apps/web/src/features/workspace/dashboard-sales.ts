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
  { kind: 'all' } | { kind: 'day' | 'month' | 'year'; value: string };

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
  const hourly = Array.from({ length: 24 }, () => ({ cents: 0n, count: 0 }));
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
      const bucket = hourly[Number(hourFormat.format(completed))];
      bucket.cents += amount;
      bucket.count++;
    }
    if (seen.size === expected) break;
  }
  const count = seen.size;
  const average = count
    ? (cents * 2n + BigInt(count)) / (2n * BigInt(count))
    : null;
  const peak = count
    ? hourly.reduce(
        (best, hour, index) =>
          hour.cents > hourly[best].cents ||
          (hour.cents === hourly[best].cents && hour.count > hourly[best].count)
            ? index
            : best,
        0,
      )
    : null;
  return { cents, count, average, hourly, peak };
}
