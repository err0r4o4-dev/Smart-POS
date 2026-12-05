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

export async function readDashboardSales(
  org: string,
  branch: string,
  day: string,
  signal: AbortSignal,
) {
  const start = new Date(`${day}T00:00:00+07:00`);
  const next = new Date(start.getTime() + 86_400_000).toISOString();
  const endSecond = new Date(Date.parse(next) - 1000).toISOString();
  const filters = new URLSearchParams({
    branch_id: branch,
    status: 'COMPLETED',
    from: start.toISOString(),
    // The API uses an inclusive upper bound with PostgreSQL microsecond precision.
    to: endSecond.replace('.000Z', '.999999Z'),
    page_size: '100',
  });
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
    // Avoid a partial total on unusually busy days or when the list changes during paging.
    if (expected > 2000 || result.total !== expected)
      throw new Error('Incomplete sales report');
    if (result.items.length !== Math.min(100, expected - seen.size))
      throw new Error('Incomplete sales page');
    for (const sale of result.items) {
      const amount = exactDecimal(sale.grand_total);
      const completed = new Date(sale.completed_at);
      if (
        seen.has(sale.id) ||
        amount === null ||
        !Number.isFinite(completed.getTime()) ||
        dashboardDay(completed) !== day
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
