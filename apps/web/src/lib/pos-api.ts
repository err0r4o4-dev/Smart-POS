import { organizationRequest } from './organization-api';
import type { PricingQuote } from './pricing-api';
import type { CustomerSelection } from './customers-api';

export interface POSPage<Item> {
  items: Item[];
  total: number;
  page: number;
  page_size: number;
}
export interface POSTerminal {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  stock_location_id: string;
  status: string;
  revision: number;
}
export type StockPolicy = 'TRACKED' | 'MENU_ONLY';
export function isKnownStockPolicy(policy: unknown): policy is StockPolicy {
  return policy === 'TRACKED' || policy === 'MENU_ONLY';
}
export const MAX_LINE_QUANTITY = 1_000_000_000n;
export interface POSItem {
  batch_id?: string | null;
  batch_verified?: boolean;
  variant_id: string;
  product_name: string;
  variant_name: string;
  sku: string;
  barcode: string;
  unit: string;
  unit_type: string;
  unit_price: string;
  quantity: string;
  line_total: string;
  available: string | null;
  stock_policy: StockPolicy;
  product_status: string;
  variant_status: string;
  unit_status: string;
  saleable: boolean;
  price_changed: boolean;
  previous_price: string;
}
export interface POSCart {
  readonly stock_policy: StockPolicy;
  online_order?: { id: string; number: string; estimated_total: string };
  customer_id?: string | null;
  customer?: CustomerSelection | null;
  customer_cleared?: boolean;
  id: string;
  branch_id: string;
  terminal_id: string;
  cashier_id: string;
  status: string;
  revision: number;
  items: POSItem[];
  total: string;
  review_required: boolean;
  pricing?: PricingQuote;
}
export function hasValidCartStockPolicy(cart: POSCart): boolean {
  return (
    isKnownStockPolicy(cart.stock_policy) &&
    cart.items.every(
      (item) =>
        isKnownStockPolicy(item.stock_policy) &&
        item.stock_policy === cart.stock_policy,
    )
  );
}
export interface CartSummary {
  id: string;
  terminal_id: string;
  revision: number;
  status: string;
  updated_at: string;
}
export interface POSShift {
  id: string;
  terminal_id: string;
  cashier_id: string;
  terminal_name: string;
  cashier_name: string;
  status: string;
  opening_cash: string;
  cash_sales: string;
  cash_refunds?: string;
  expected_cash: string;
  counted_cash: string | null;
  difference: string | null;
  opened_at: string;
  closed_at: string | null;
}
export type PaymentMethod = 'CASH' | 'QR_MANUAL' | 'BANK_TRANSFER_MANUAL';
export type RecordedPaymentMethod = PaymentMethod | 'EXCHANGE_CREDIT' | 'NONE';
export type SalePaymentMethod = RecordedPaymentMethod | 'ONLINE_STRIPE';
export interface POSCheckout {
  customer_id?: string | null;
  customer_code_snapshot?: string;
  id: string;
  cart_id: string;
  terminal_id: string;
  shift_id: string;
  status: string;
  method: RecordedPaymentMethod;
  total: string;
  received: string;
  change: string;
  reference: string;
  failure_code: string;
  sale_id: string;
  items: POSItem[];
  resolution_note?: string;
}
export interface SaleSummary {
  id: string;
  sale_number: string;
  branch_id: string;
  terminal_id: string;
  branch_name: string;
  terminal_name: string;
  cashier_name: string;
  grand_total: string;
  method: SalePaymentMethod;
  payment_status: string;
  status: string;
  completed_at: string;
  receipt_id: string;
  receipt_number: string;
}
export interface POSSale extends SaleSummary {
  readonly stock_policy: StockPolicy;
  customer_id?: string | null;
  customer_code_snapshot?: string;
  store_name: string;
  store_address: string;
  currency: string;
  subtotal: string;
  discount_total: string;
  tax_total: string;
  inventory_operation_id: string;
  items: (Pick<
    POSItem,
    | 'variant_id'
    | 'batch_id'
    | 'product_name'
    | 'variant_name'
    | 'sku'
    | 'barcode'
    | 'unit'
    | 'quantity'
    | 'unit_price'
    | 'line_total'
  > & {
    id?: string;
    stock_location_id: string;
    selected_options?: { option_label: string }[];
  })[];
  payment: {
    method: SalePaymentMethod;
    amount: string;
    credit_amount?: string;
    received: string;
    change: string;
    status: string;
    reference: string;
    confirmed_by: string;
    confirmed_at: string;
  };
  receipt: { id: string; receipt_number: string };
  movements: {
    id: string;
    quantity_delta: string;
    quantity_before: string;
    quantity_after: string;
    location_id: string;
    variant_id: string;
  }[];
  audit: { event_type: string; created_at: string; actor_id: string }[];
  adjustments?: {
    id: string;
    kind: string;
    number: string;
    status: string;
    net_difference: string;
  }[];
  returns?: { id: string; number: string; status: string }[];
}

export function posRequest<Result>(
  org: string,
  path: string,
  options: Parameters<typeof organizationRequest>[1] = {},
) {
  return organizationRequest<Result>(`/organizations/${org}${path}`, options);
}
export function exactDecimal(value: string, precision = 2): bigint | null {
  if (
    !new RegExp(`^[0-9]{1,${18 - precision}}(\\.[0-9]{1,${precision}})?$`).test(
      value,
    )
  )
    return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(precision, '0'));
}
export function moneyText(value: string) {
  const [whole, fraction = '00'] = value.split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction.padEnd(2, '0')}`;
}
export function adjustQuantity(value: string, step: bigint) {
  const amount = exactDecimal(value, 3);
  if (amount === null || amount + step <= 0n) return value;
  const next = amount + step;
  return `${next / 1000n}.${(next % 1000n).toString().padStart(3, '0')}`;
}
export const paymentLabels: Record<RecordedPaymentMethod, string> = {
  CASH: 'เงินสด',
  QR_MANUAL: 'QR — ยืนยันด้วยตนเอง',
  BANK_TRANSFER_MANUAL: 'โอนธนาคาร — ยืนยันด้วยตนเอง',
  EXCHANGE_CREDIT: 'เครดิตเปลี่ยนสินค้า — ไม่ใช่เงินรับใหม่',
  NONE: 'ยอดสุทธิศูนย์ — ไม่มีการรับเงิน',
};
export const salePaymentLabels: Record<SalePaymentMethod, string> = {
  ...paymentLabels,
  ONLINE_STRIPE: 'ชำระออนไลน์ผ่าน Stripe',
};
