import { storefrontRequest } from '../../lib/storefront-api';

type PaymentState = 'REQUESTED' | 'OPEN' | 'PROCESSING' | 'EXPIRED' | 'PAID';
type PaymentStatus = {
  state: PaymentState;
  amount_minor: number;
  currency: 'thb';
  stock_hold_released?: boolean;
};

export const returnLifetimeMs = 60 * 60 * 1000;
export const returnKey = (slug: string, orderId: string) =>
  `shop-payment-return:${encodeURIComponent(slug)}:${encodeURIComponent(orderId)}`;

export function savePaymentReturn(
  slug: string,
  orderId: string,
  token: string,
  verifyBeforeTracking = false,
) {
  sessionStorage.setItem(
    returnKey(slug, orderId),
    JSON.stringify({
      slug,
      orderId,
      token,
      savedAt: Date.now(),
      verifyBeforeTracking,
    }),
  );
}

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
    !['REQUESTED', 'OPEN', 'PROCESSING', 'EXPIRED', 'PAID'].includes(
      data.state,
    ) ||
    !Number.isSafeInteger(data.amount_minor) ||
    (data.amount_minor as number) < 0 ||
    data.currency !== 'thb' ||
    (data.stock_hold_released !== undefined &&
      typeof data.stock_hold_released !== 'boolean')
  )
    throw new Error('ข้อมูลสถานะชำระเงินไม่ถูกต้อง');
  return data as PaymentStatus;
}

function checkoutUrl(value: unknown, token: string): string {
  if (typeof value !== 'string') throw new Error('ลิงก์ชำระเงินไม่ถูกต้อง');
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      url.host === 'checkout.stripe.com' &&
      !url.username &&
      !url.password &&
      /^\/(?:c\/pay|pay\/c|g\/pay)\/cs_test_[A-Za-z0-9]{1,220}$/.test(
        url.pathname,
      ) &&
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
) {
  const result = await storefrontRequest<unknown>(
    `/${encodeURIComponent(slug)}/payment/${action}`,
    {
      body: { order_id: orderId, access_token: token },
      ...(signal ? { signal } : {}),
    },
  );
  if (action === 'status') return { attempt: paymentStatus(result), url: '' };
  if (!result || typeof result !== 'object' || Array.isArray(result))
    throw new Error('ข้อมูลชำระเงินไม่ถูกต้อง');
  const data = result as Record<string, unknown>;
  const attempt = paymentStatus(data.attempt);
  if (data.url !== undefined && typeof data.url !== 'string')
    throw new Error('ลิงก์ชำระเงินไม่ถูกต้อง');
  const url = data.url ? checkoutUrl(data.url, token) : '';
  if (url && (attempt.state !== 'OPEN' || attempt.stock_hold_released))
    throw new Error('ลิงก์ชำระเงินไม่ถูกต้อง');
  return { attempt, url };
}

export type { PaymentStatus };
