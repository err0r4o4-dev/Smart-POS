import {
  organizationRequest,
  type OrganizationInput,
  type OrganizationCreateInput,
  type BranchInput,
  type OrganizationContext,
} from '../../lib/organization-api';

export const restaurantBusinessType = 'RESTAURANT';

export const setupStepKeys = [
  'profile',
  'services',
  'tables',
  'menu',
  'payments',
  'orders',
  'review',
] as const;
export type SetupStepKey = (typeof setupStepKeys)[number];

export interface SetupStepState {
  key: SetupStepKey;
  complete: boolean;
  label?: string;
  reason?: string;
}

export interface SetupReadinessItem {
  key: string;
  label: string;
  reason: string;
}

export interface IssuedTableQRToken {
  table_id: string;
  code: string;
  qr_token: string;
}

export interface SetupProfileInput {
  location?: SetupLocation;
  organization: Pick<
    OrganizationInput,
    'name' | 'contact_email' | 'contact_phone' | 'address'
  >;
  service_modes: {
    dine_in: boolean;
    takeaway: boolean;
    delivery: boolean;
    pickup?: boolean;
  };
}

export interface SetupLocation {
  latitude: number;
  longitude: number;
  address: string;
  details: string;
  confirmed: boolean;
  province_id?: number;
  district_id?: number;
  subdistrict_id?: number;
  province?: string;
  district?: string;
  subdistrict?: string;
  postal_code?: string;
}

interface SetupProfileState extends SetupProfileInput {
  organization: SetupProfileInput['organization'] &
    Pick<OrganizationInput, 'code' | 'business_type'>;
  branch?: Pick<BranchInput, 'name' | 'code' | 'address' | 'phone' | 'email'>;
}

export interface SetupServicesInput {
  service_modes: SetupProfileInput['service_modes'];
}

export interface SetupTablesInput {
  zones: Array<{ name: string; code?: string }>;
  tables: Array<{
    name: string;
    zone: string;
    seats: number;
    code?: string;
    zone_code?: string;
  }>;
  qr_enabled: boolean;
}

export interface SetupMenuInput {
  categories: Array<{ id?: string; name: string }>;
  items: Array<{
    product_id?: string;
    variant_id?: string;
    category_id?: string;
    sku?: string;
    name: string;
    price: string;
    category: string;
  }>;
}

export interface SetupPaymentsInput {
  cash: boolean;
  bank_transfer: boolean;
  promptpay: boolean;
  card: boolean;
}

export interface SetupOrdersInput {
  qr_ordering: boolean;
  kitchen_queue: boolean;
  auto_confirm: boolean;
  vat_percent: string;
  service_charge_percent: string;
}

export interface PaymentAccountStatus {
  connected: boolean;
  ready: boolean;
  details_submitted: boolean;
  disconnected: boolean;
  bank_last4?: string;
  bank_name?: string;
}

export interface SetupState {
  current_step: string;
  complete: boolean;
  revision?: number;
  has_storefront?: boolean;
  steps: SetupStepState[];
  readiness: { ready: boolean; incomplete: SetupReadinessItem[] };
  capabilities: { cardPayments: boolean; promptPay: boolean };
  payment_account?: PaymentAccountStatus;
  profile?: SetupProfileState;
  services?: SetupServicesInput;
  tables?: SetupTablesInput;
  menu?: SetupMenuInput;
  payments?: SetupPaymentsInput;
  orders?: SetupOrdersInput;
  issued_table_qr_tokens?: IssuedTableQRToken[];
}

export interface SetupContext {
  organizationID: string;
  branchID: string;
}

export interface SetupCompletion {
  ready: boolean;
  dashboard: string;
}

interface BackendSetupStep {
  key: string;
  status: string;
  ready: boolean;
  reasons?: string[];
}

interface BackendSetupState {
  location?: SetupLocation;
  organization_id: string;
  branch_id?: string;
  current_step: string;
  ready: boolean;
  completed: boolean;
  revision?: number;
  has_storefront?: boolean;
  readiness: { ready: boolean; incomplete: SetupReadinessItem[] };
  steps: BackendSetupStep[];
  profile?: SetupProfileState;
  services?: SetupServicesInput['service_modes'];
  tables?: SetupTablesInput;
  menu?: SetupMenuInput;
  orders?: SetupOrdersInput;
  payments?: Partial<SetupPaymentsInput> & { qr_manual?: boolean };
  capabilities?: { cardPayments?: boolean; promptPay?: boolean };
  payment_account?: PaymentAccountStatus;
  issued_table_qr_tokens?: IssuedTableQRToken[];
}

function paymentAccountStatus(
  raw: PaymentAccountStatus | undefined,
): PaymentAccountStatus | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const last4 =
    typeof raw.bank_last4 === 'string' && /^[0-9]{4}$/.test(raw.bank_last4)
      ? raw.bank_last4
      : undefined;
  const bank =
    typeof raw.bank_name === 'string' && raw.bank_name.trim()
      ? raw.bank_name.trim().slice(0, 100)
      : undefined;
  return {
    connected: raw.connected === true,
    ready: raw.ready === true,
    details_submitted: raw.details_submitted === true,
    disconnected: raw.disconnected === true,
    ...(last4 ? { bank_last4: last4 } : {}),
    ...(bank ? { bank_name: bank } : {}),
  };
}

const stepPaths: Record<Exclude<SetupStepKey, 'review'>, string> = {
  profile: '/profile',
  services: '/services',
  tables: '/tables',
  menu: '/menu',
  payments: '/payments',
  orders: '/orders',
};

export function setupPath(context: SetupContext, suffix = '') {
  return `/organizations/${encodeURIComponent(context.organizationID)}/restaurant/setup${suffix}`;
}

function branchQuery(context: SetupContext) {
  return context.branchID
    ? `?branch_id=${encodeURIComponent(context.branchID)}`
    : '';
}

function setupScope(branchID: string) {
  return branchID ? { branch_id: branchID } : {};
}

function normalizeState(raw: BackendSetupState): SetupState {
  if (
    !raw ||
    !raw.readiness ||
    typeof raw.readiness.ready !== 'boolean' ||
    !Array.isArray(raw.readiness.incomplete) ||
    !Array.isArray(raw.steps)
  )
    throw new Error('รูปแบบผลตอบกลับสถานะการตั้งค่าไม่ถูกต้อง กรุณาลองใหม่');
  return {
    current_step: raw.current_step,
    complete: raw.completed,
    revision: typeof raw.revision === 'number' ? raw.revision : undefined,
    has_storefront: raw.has_storefront === true,
    steps: raw.steps.map((step) => ({
      key: setupStepKeys.includes(step.key as SetupStepKey)
        ? (step.key as SetupStepKey)
        : 'review',
      complete: step.status === 'COMPLETE' || step.status === 'COMPLETED',
      reason: step.reasons?.join(' '),
    })),
    readiness: raw.readiness,
    capabilities: {
      cardPayments: Boolean(raw.capabilities?.cardPayments),
      promptPay: Boolean(raw.capabilities?.promptPay),
    },
    payment_account: paymentAccountStatus(raw.payment_account),
    profile: raw.profile
      ? { ...raw.profile, location: raw.location ?? raw.profile.location }
      : undefined,
    services: raw.services
      ? { service_modes: raw.services }
      : raw.profile?.service_modes
        ? { service_modes: raw.profile.service_modes }
        : undefined,
    tables: raw.tables,
    menu: raw.menu,
    payments: raw.payments
      ? {
          cash: Boolean(raw.payments.cash),
          bank_transfer: Boolean(raw.payments.bank_transfer),
          promptpay: Boolean(
            raw.payments.promptpay && raw.capabilities?.promptPay,
          ),
          card: false,
        }
      : undefined,
    orders: raw.orders,
  };
}

export function getSetup(context: SetupContext, signal?: AbortSignal) {
  return organizationRequest<BackendSetupState>(
    setupPath(context) + branchQuery(context),
    { signal },
  ).then(normalizeState);
}

export function createOrganization(
  body: OrganizationCreateInput,
  csrf: string,
  key: string,
) {
  return organizationRequest<OrganizationContext>('/organizations', {
    method: 'POST',
    body,
    csrf,
    key,
  });
}

function toBackendPayload(
  step: Exclude<SetupStepKey, 'review'>,
  body:
    | SetupProfileInput
    | SetupServicesInput
    | SetupTablesInput
    | SetupMenuInput
    | SetupPaymentsInput
    | SetupOrdersInput,
  branchID: string,
) {
  if (step === 'profile') {
    const input = body as SetupProfileInput;
    const { name, contact_email, contact_phone, address } = input.organization;
    const organization = {
      name,
      business_type: restaurantBusinessType,
      contact_email,
      contact_phone,
      address,
    };
    return {
      ...setupScope(branchID),
      organization,
      ...organization,
      service_modes: input.service_modes,
      ...(input.location ? { location: input.location } : {}),
    };
  }
  if (step === 'services') {
    const input = body as SetupServicesInput;
    return { ...setupScope(branchID), service_modes: input.service_modes };
  }
  if (step === 'tables') {
    const input = body as SetupTablesInput;
    if (
      input.tables.some(
        (table) => !input.zones.some((zone) => zone.name === table.zone),
      )
    )
      throw new Error('ไม่พบโซนของโต๊ะ กรุณาตรวจสอบข้อมูล');
    const assignCodes = (entries: Array<{ code?: string }>, prefix: string) => {
      const used = new Set(
        entries.flatMap((entry) => (entry.code ? [entry.code] : [])),
      );
      let next = 1;
      return entries.map((entry) => {
        if (entry.code) return entry.code;
        while (used.has(`${prefix}_${next}`)) next++;
        const code = `${prefix}_${next++}`;
        used.add(code);
        return code;
      });
    };
    const zoneCodes = assignCodes(input.zones, 'ZONE');
    const tableCodes = branchID ? assignCodes(input.tables, 'TABLE') : null;
    return {
      ...setupScope(branchID),
      zones: input.zones.map((zone, index) => ({
        code: zoneCodes[index],
        name: zone.name,
      })),
      tables: input.tables.map((table, index) => ({
        ...(tableCodes || table.code
          ? { code: tableCodes?.[index] ?? table.code }
          : {}),
        name: table.name,
        seats: table.seats,
        zone_code:
          zoneCodes[input.zones.findIndex((zone) => zone.name === table.zone)],
      })),
      ...(branchID
        ? { generate_qr: input.qr_enabled }
        : { qr_enabled: input.qr_enabled }),
    };
  }
  if (step === 'menu')
    return { ...(body as SetupMenuInput), ...setupScope(branchID) };
  if (step === 'payments') {
    const input = body as SetupPaymentsInput;
    return {
      ...setupScope(branchID),
      cash: input.cash,
      bank_transfer: input.bank_transfer,
      promptpay: input.promptpay,
      card: false,
    };
  }
  const input = body as SetupOrdersInput;
  return {
    ...setupScope(branchID),
    qr_ordering: input.qr_ordering,
    kitchen_queue: input.kitchen_queue,
    auto_confirm: input.auto_confirm,
    vat_rate: input.vat_percent,
    service_charge_rate: input.service_charge_percent,
  };
}

export function saveSetupStep(
  step: Exclude<SetupStepKey, 'review'>,
  body:
    | SetupProfileInput
    | SetupServicesInput
    | SetupTablesInput
    | SetupMenuInput
    | SetupPaymentsInput
    | SetupOrdersInput,
  context: SetupContext,
  csrf: string,
  key: string,
) {
  return organizationRequest<BackendSetupState>(
    setupPath(context, stepPaths[step]),
    {
      method: 'PUT',
      body: toBackendPayload(step, body, context.branchID),
      csrf,
      key,
    },
  ).then((raw) => ({
    ...normalizeState(raw),
    issued_table_qr_tokens:
      step === 'tables' ? raw.issued_table_qr_tokens : undefined,
  }));
}

export interface RestaurantProfileInput {
  revision: number;
  name: string;
  contact_email: string;
  contact_phone: string;
  address: string;
  location?: SetupLocation;
}

export interface RestaurantServicesInput {
  revision: number;
  dine_in?: boolean;
  takeaway?: boolean;
  delivery?: boolean;
  pickup?: boolean;
}

export interface RestaurantPaymentsInput {
  revision: number;
  cash?: boolean;
  bank_transfer?: boolean;
  promptpay?: boolean;
}

function restaurantPath(organizationID: string, suffix: string) {
  return `/organizations/${encodeURIComponent(organizationID)}/restaurant${suffix}`;
}

/** Post-launch writes: MFA required, exact revision, add-only for modes and methods. */
export function saveRestaurantProfile(
  organizationID: string,
  body: RestaurantProfileInput,
  csrf: string,
) {
  return organizationRequest<BackendSetupState>(
    restaurantPath(organizationID, '/profile'),
    { method: 'PUT', body, csrf },
  ).then(normalizeState);
}

export function addRestaurantServices(
  organizationID: string,
  body: RestaurantServicesInput,
  csrf: string,
) {
  return organizationRequest<BackendSetupState>(
    restaurantPath(organizationID, '/services'),
    { method: 'PUT', body, csrf },
  ).then(normalizeState);
}

export function addRestaurantPayments(
  organizationID: string,
  body: RestaurantPaymentsInput,
  csrf: string,
) {
  return organizationRequest<BackendSetupState>(
    restaurantPath(organizationID, '/payments'),
    { method: 'PUT', body, csrf },
  ).then(normalizeState);
}

/**
 * Returns the single-use Stripe-hosted onboarding URL for the owner. Stripe
 * sends the owner back to /setup, or to /settings for a launched restaurant.
 */
export function startStripeOnboarding(
  context: SetupContext,
  csrf: string,
  returnTo: 'setup' | 'settings' = 'setup',
) {
  const query = returnTo === 'settings' ? '?return_to=settings' : '';
  return organizationRequest<{ url: string }>(
    setupPath(context, '/payments/stripe/onboarding') + query,
    { method: 'POST', csrf },
  ).then((result) => {
    const url = new URL(result.url);
    if (url.protocol !== 'https:' || url.host !== 'connect.stripe.com')
      throw new Error('ลิงก์เชื่อมบัญชี Stripe ไม่ถูกต้อง');
    return url.href;
  });
}

export function refreshStripeAccount(context: SetupContext, csrf: string) {
  return organizationRequest<PaymentAccountStatus>(
    setupPath(context, '/payments/stripe/refresh'),
    { method: 'POST', csrf },
  ).then(
    (raw) =>
      paymentAccountStatus(raw) ?? {
        connected: false,
        ready: false,
        details_submitted: false,
        disconnected: false,
      },
  );
}

export interface SetupStorefrontDraft {
  name: string;
  contact_phone: string;
  description: string;
  pickup_instructions: string;
  shipping_fee: string;
}

export interface SetupOrderingHours {
  weekly_windows: { weekday: number; start: string; end: string }[];
}

export function completeSetup(
  context: SetupContext,
  csrf: string,
  key: string,
  storefront?: SetupStorefrontDraft,
  orderingHours?: SetupOrderingHours,
) {
  return organizationRequest<BackendSetupState>(
    setupPath(context, '/complete'),
    {
      method: 'POST',
      body: {
        ...setupScope(context.branchID),
        ...(storefront ? { storefront } : {}),
        ...(orderingHours ? { ordering_hours: orderingHours } : {}),
      },
      csrf,
      key,
    },
  ).then((state) => ({
    ready: normalizeState(state).complete && state.readiness.ready,
    dashboard: '/dashboard',
  }));
}
