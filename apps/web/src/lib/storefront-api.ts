import { ApiError, retryAfter } from './api';
import { exactDecimal, type StockPolicy } from './pos-api';
import { responseStoreMode, type StoreMode } from './store-mode';

export interface ShopSummary {
  slug: string;
  name: string;
  accepting_orders: boolean;
  customer_checkout_enabled?: boolean;
  payment_mode?: 'off' | 'test' | 'live';
  promptpay_available?: boolean;
  /** True when the restaurant accepts cash at pickup or at the table. */
  cash_available?: boolean;
  cover_image_url?: string;
}
export type OrderPaymentMethod = 'PROMPTPAY' | 'CASH';
export interface ShopDirectoryEntry extends ShopSummary {
  category_codes?: string[];
  delivery_enabled?: boolean;
  average_rating?: number | null;
  review_count?: number;
}
export interface CustomerReview {
  rating: number;
  comment?: string;
  created_at?: string;
}
export interface PublicStoreReview {
  rating: number;
  comment: string;
  created_at: string;
}
export interface StorefrontOpeningHours {
  opens: string;
  closes: string;
  closed_weekday: number;
  timezone: 'Asia/Bangkok';
}
export interface ShopRatingSummary {
  average_rating: number | null;
  review_count: number;
}
export interface ShopSettings extends ShopSummary {
  rating_summary?: ShopRatingSummary;
  recent_reviews?: PublicStoreReview[];
  opening_hours?: StorefrontOpeningHours;
  assistant_enabled?: boolean;
  category_codes?: string[];
  description: string;
  contact_phone: string;
  pickup_instructions: string;
  delivery_enabled: boolean;
  shipping_fee: string;
  terminal_id?: string;
  online_terminal_id?: string;
  branch_id?: string;
  stock_location_id?: string;
  published: boolean;
  revision: number;
}
export interface StoreAssistantAnswer {
  intent: 'menu' | 'clarify';
  items: Pick<ShopProduct, 'product_name' | 'variant_name' | 'unit_price'>[];
}
export interface ShopModifierOption {
  id: string;
  label: string;
  extra_price: string;
}
export interface ShopModifierGroup {
  id: string;
  label: string;
  min_choices: number;
  max_choices: number;
  options: ShopModifierOption[];
}
export interface ShopModifierChoice {
  group_id: string;
  option_ids: string[];
}
export interface ShopSelectedOption {
  group_id: string;
  group_label: string;
  option_id: string;
  option_label: string;
  extra_price: string;
}
export interface ShopItemInput {
  variant_id: string;
  quantity: string;
  choices?: ShopModifierChoice[];
}
export interface ShopProduct {
  variant_id: string;
  product_name: string;
  variant_name: string;
  sku: string;
  unit: string;
  unit_type: string;
  unit_price: string;
  available: string | null;
  stock_policy: StockPolicy;
  saleable: boolean;
  published: boolean;
  is_sold_out?: boolean;
  category_id?: string;
  category_name?: string;
  image_url?: string;
  modifier_groups?: ShopModifierGroup[];
}
export interface ShopCategory {
  id: string;
  name: string;
  count: number;
}
export interface ShopCatalogPage extends ShopPage<ShopProduct> {
  categories?: ShopCategory[];
}
export interface ShopPage<Item> {
  items: Item[];
  total: number;
  page: number;
  page_size: number;
}
export interface ShopLine {
  variant_id: string;
  product_name: string;
  variant_name: string;
  sku: string;
  unit: string;
  quantity: string;
  unit_price: string;
  line_total: string;
  line_key?: string;
  selected_options?: ShopSelectedOption[];
}
export interface ShopQuote {
  table_code?: string;
  quote_id: string;
  items: ShopLine[];
  estimated_total: string;
  currency: 'THB';
}
export type OrderStatus =
  | 'PENDING'
  | 'PREPARING'
  | 'READY'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';
export interface OnlineOrder {
  queue_number?: string;
  store_queue?: {
    queue_number: string;
    status: 'PENDING' | 'PREPARING' | 'READY';
  }[];
  review_eligible?: boolean;
  review?: CustomerReview;
  readonly stock_policy: StockPolicy;
  table_code?: string;
  fulfillment?: 'PICKUP' | 'DELIVERY';
  id: string;
  number: string;
  status: OrderStatus;
  payment_status: 'UNPAID' | 'PAID_AT_STORE';
  payment_method?: OrderPaymentMethod;
  customer_name?: string;
  contact_phone?: string;
  customer_note?: string;
  store_name: string;
  store_phone: string;
  pickup_instructions: string;
  estimated_total: string;
  final_total: string | null;
  receipt_number: string | null;
  branch_id?: string;
  terminal_id?: string;
  cart_id?: string;
  sale_id?: string;
  revision: number;
  created_at: string;
  expires_at: string;
  items: ShopLine[];
  events: { status: OrderStatus; message: string; created_at: string }[];
}
export interface ShopOrderInput {
  fulfillment?: 'PICKUP' | 'DELIVERY';
  delivery_address?: string;
  /** Required map pin for DELIVERY; omit for pickup and dine-in. */
  delivery_latitude?: number;
  delivery_longitude?: number;
  table_token?: string;
  items: ShopItemInput[];
  quote_id: string;
  customer_name: string;
  contact_phone: string;
  customer_note: string;
  access_token: string;
  /** Defaults to PROMPTPAY on the server; CASH is pickup or table only. */
  payment_method?: OrderPaymentMethod;
}
export const orderStatusLabels: Record<OrderStatus, string> = {
  PENDING: 'รอร้านตรวจสอบ',
  PREPARING: 'กำลังเตรียมสินค้า',
  READY: 'พร้อมรับสินค้า',
  COMPLETED: 'สำเร็จ',
  REJECTED: 'ร้านปฏิเสธออเดอร์',
  CANCELLED: 'ยกเลิกแล้ว',
  EXPIRED: 'ออเดอร์หมดอายุ',
};
export class StorefrontError extends ApiError {
  constructor(
    status: number,
    public code: string,
    message: string,
    retryAfterSeconds?: number,
  ) {
    super(status, message, retryAfterSeconds);
  }
}
export async function storefrontRequest<Result>(
  path: string,
  options: {
    body?: object;
    key?: string;
    signal?: AbortSignal;
    storeMode?: (mode: StoreMode) => void;
  } = {},
): Promise<Result> {
  const response = await fetch(`/api/v1/storefronts${path}`, {
    method: options.body === undefined ? 'GET' : 'POST',
    credentials: 'omit',
    signal: options.signal,
    headers: {
      Accept: 'application/json',
      ...(options.body === undefined
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...(options.key ? { 'Idempotency-Key': options.key } : {}),
    },
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  });
  const result = (await response.json()) as {
    data?: Result;
    error?: { code?: string; message?: string };
  };
  if (!response.ok || result.data === undefined)
    throw new StorefrontError(
      response.status,
      result.error?.code ?? 'UNAVAILABLE',
      result.error?.message ?? 'เชื่อมต่อหน้าร้านไม่ได้ กรุณาลองใหม่',
      response.status === 429 ? retryAfter(response.headers) : undefined,
    );
  options.storeMode?.(responseStoreMode(response.headers));
  return result.data;
}
export function readTableToken(search: string) {
  const tokens = new URLSearchParams(search).getAll('table');
  if (tokens.length === 0) return '';
  return tokens.length === 1 && /^[a-f0-9]{64}$/.test(tokens[0])
    ? tokens[0]
    : null;
}

export function newTrackingToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');
}
export function estimatedLine(price: string, quantity: string) {
  const cents = exactDecimal(price);
  const units = exactDecimal(quantity, 3);
  if (cents === null || units === null || units <= 0n) return null;
  return (cents * units + 500n) / 1000n;
}
export function centsText(cents: bigint) {
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}
