import { StorefrontError, storefrontRequest } from '../../lib/storefront-api';

type PaymentState =
  'REQUESTED' | 'OPEN' | 'PROCESSING' | 'CHECKING' | 'EXPIRED' | 'PAID';
type PaymentStatus = {
  state: PaymentState;
  amount_minor: number;
  currency: 'thb';
  stock_hold_released?: boolean;
  /** UTC end of the 15-minute PromptPay window (connected payments only). */
  pay_by?: string;
};
export type PaymentMode = 'off' | 'test' | 'live';
const paymentStates: readonly string[] = [
  'REQUESTED',
  'OPEN',
  'PROCESSING',
  'CHECKING',
  'EXPIRED',
  'PAID',
];

export const returnLifetimeMs = 60 * 60 * 1000;
export const returnKey = (slug: string, orderId: string) =>
  `shop-payment-return:${encodeURIComponent(slug)}:${encodeURIComponent(orderId)}`;

export function savePaymentReturn(
  slug: string,
  orderId: string,
  token: string,
  verifyBeforeTracking = false,
  tableReturn?: string,
) {
  sessionStorage.setItem(
    returnKey(slug, orderId),
    JSON.stringify({
      slug,
      orderId,
      token,
      savedAt: Date.now(),
      verifyBeforeTracking,
      ...(tableReturn ? { tableReturn } : {}),
    }),
  );
}

// Only an in-app table menu link may receive a returning table guest.
const tableReturnPattern =
  /^\/table\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\?orders=1#[a-f0-9]{64}$/;

export function readPaymentReturn(slug: string, orderId: string) {
  try {
    const raw = sessionStorage.getItem(returnKey(slug, orderId));
    if (!raw) return null;
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved))
      return null;
    const data = saved as Record<string, unknown>;
    const now = Date.now();
    if (
      data.slug !== slug ||
      data.orderId !== orderId ||
      typeof data.token !== 'string' ||
      !/^[a-f0-9]{64}$/.test(data.token) ||
      typeof data.savedAt !== 'number' ||
      !Number.isFinite(data.savedAt) ||
      data.savedAt > now ||
      now - data.savedAt > returnLifetimeMs
    )
      return null;
    return {
      token: data.token,
      verifyBeforeTracking: data.verifyBeforeTracking === true,
      tableReturn:
        typeof data.tableReturn === 'string' &&
        tableReturnPattern.test(data.tableReturn)
          ? data.tableReturn
          : undefined,
    };
  } catch {
    return null;
  }
}

export function openPaymentPage(url: string) {
  window.location.assign(url);
}

function paymentStatus(value: unknown): PaymentStatus {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('ข้อมูลสถานะชำระเงินไม่ถูกต้อง');
  const data = value as Record<string, unknown>;
  if (
    typeof data.state !== 'string' ||
    !paymentStates.includes(data.state) ||
    !Number.isSafeInteger(data.amount_minor) ||
    (data.amount_minor as number) < 0 ||
    data.currency !== 'thb' ||
    (data.stock_hold_released !== undefined &&
      typeof data.stock_hold_released !== 'boolean') ||
    (data.pay_by !== undefined &&
      (typeof data.pay_by !== 'string' ||
        !Number.isFinite(Date.parse(data.pay_by))))
  )
    throw new Error('ข้อมูลสถานะชำระเงินไม่ถูกต้อง');
  return data as PaymentStatus;
}

// Mirrors the API rule: any short prefix before /pay/ (or /pay/c/), and the
// session's mode must match the storefront's mode (live only in live mode).
function checkoutUrl(value: unknown, token: string, live: boolean): string {
  if (typeof value !== 'string') throw new Error('ลิงก์ชำระเงินไม่ถูกต้อง');
  try {
    const url = new URL(value);
    const session = live ? 'cs_live_' : 'cs_test_';
    if (
      url.protocol === 'https:' &&
      url.host === 'checkout.stripe.com' &&
      !url.username &&
      !url.password &&
      new RegExp(
        `^/(?:[a-z]{1,2}/pay|pay/c)/${session}[A-Za-z0-9]{1,220}$`,
      ).test(url.pathname) &&
      !decodeURIComponent(url.href).toLowerCase().includes(token.toLowerCase())
    )
      return url.href;
  } catch {
    // Malformed provider URL or encoding.
  }
  throw new Error('ลิงก์ชำระเงินไม่ถูกต้อง');
}

export async function requestShopPayment(
  slug: string,
  orderId: string,
  token: string,
  action: 'checkout' | 'recover' | 'status',
  signal?: AbortSignal,
  mode: PaymentMode = 'test',
) {
  let result: unknown;
  try {
    result = await storefrontRequest<unknown>(
      `/${encodeURIComponent(slug)}/payment/${action}`,
      {
        body: { order_id: orderId, access_token: token },
        ...(signal ? { signal } : {}),
      },
    );
  } catch (error) {
    // The Thai source text maps to storefront.customer.paymentsUnavailable.
    if (
      error instanceof StorefrontError &&
      error.code === 'PAYMENTS_UNAVAILABLE'
    )
      throw new StorefrontError(
        error.status,
        error.code,
        'ร้านนี้ยังไม่พร้อมรับชำระเงินออนไลน์',
      );
    throw error;
  }
  if (action === 'status') return { attempt: paymentStatus(result), url: '' };
  if (!result || typeof result !== 'object' || Array.isArray(result))
    throw new Error('ข้อมูลชำระเงินไม่ถูกต้อง');
  const data = result as Record<string, unknown>;
  const attempt = paymentStatus(data.attempt);
  if (data.url !== undefined && typeof data.url !== 'string')
    throw new Error('ลิงก์ชำระเงินไม่ถูกต้อง');
  const url = data.url ? checkoutUrl(data.url, token, mode === 'live') : '';
  if (url && (attempt.state !== 'OPEN' || attempt.stock_hold_released))
    throw new Error('ลิงก์ชำระเงินไม่ถูกต้อง');
  return { attempt, url };
}

/** Remaining whole seconds until pay_by, or null when there is no window. */
export function paymentSecondsLeft(payBy: string | undefined, now: number) {
  if (!payBy) return null;
  const end = Date.parse(payBy);
  if (!Number.isFinite(end)) return null;
  return Math.max(0, Math.ceil((end - now) / 1000));
}

export function countdownText(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Reads payment_mode, falling back to the legacy boolean for one release. */
export function shopPaymentMode(settings?: {
  payment_mode?: unknown;
  customer_checkout_enabled?: boolean;
}): PaymentMode {
  const mode = settings?.payment_mode;
  if (mode === 'off' || mode === 'test' || mode === 'live') return mode;
  return settings?.customer_checkout_enabled ? 'test' : 'off';
}

export type { PaymentStatus };
