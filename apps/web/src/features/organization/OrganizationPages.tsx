import { useLanguage } from '../../app/language';
import {
  startTransition,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Coins,
  CreditCard,
  House,
  Info,
  LayoutGrid,
  LoaderCircle,
  QrCode,
  Store,
} from 'lucide-react';
import { WorkspaceLink as Link } from '../../app/WorkspaceNavigation';
import { useWorkspaceNavigate as useNavigate } from '../../app/useWorkspaceNavigate';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../app/AuthProvider';
import { useOrganization } from '../../app/OrganizationProvider';
import { storeStatusKey } from '../../app/useStoreStatus';
import { paths } from '../../app/routes';
import {
  Brand,
  Button,
  Card,
  Loading,
  Tag,
} from '../../components/ui/primitives';
import { LanguageSwitcher } from '../../components/ui/LanguageSwitcher';
import { AccountMenu } from '../../components/ui/AccountMenu';
import './setup.css';
import '../../styles/settings-surfaces.css';
import { SetupAddressFields } from './SetupAddressFields';
import { SetupTablesEditor } from './SetupTablesEditor';
import {
  SetupOrderingHoursEditor,
  validSetupOrderingHours,
} from './SetupOrderingHoursEditor';
import {
  saveSetupSections,
  seedSavedSetupSection,
  setupScreenForStep,
  type SetupSaveCache,
} from './setup-flow';
import { SettingsPage } from './SettingsPage';
import {
  completeSetup,
  type SetupStorefrontDraft,
  type SetupOrderingHours,
  createOrganization,
  getSetup,
  refreshStripeAccount,
  restaurantBusinessType,
  saveSetupStep,
  startStripeOnboarding,
  type PaymentAccountStatus,
  type SetupOrdersInput,
  type SetupPaymentsInput,
  type SetupProfileInput,
  type SetupServicesInput,
  type SetupReadinessItem,
  type SetupState,
  type SetupTablesInput,
} from './setup-api';
import { validateStoreProfile, type ProfileErrors } from './setup-validation';
import { ApiError } from '../../lib/api';
import { organizationRequest } from '../../lib/organization-api';
import type { ShopSettings } from '../../lib/storefront-api';
import { foodCategories } from '../storefront/food-categories';
// import { getMFAStatus } from '../auth/mfa-api';
import { authLink } from '../auth/auth-destination';
import { MFARequiredState } from './MFARequiredState';
import {
  findMerchantPlan,
  merchantSetupWithPlanPath,
  parseBillingCycle,
  parseMerchantPlan,
  type BillingCycle,
  type MerchantPlanId,
} from '../landing/merchant-plans';
import {
  CreationRecoveryError,
  finishCreation,
  reserveCreationKey,
} from './creation-operation';
import {
  CompletionRecoveryError,
  finishCompletion,
  reserveCompletionKey,
} from './completion-operation';

function ErrorMessage({ message }: { message: string }) {
  const { localize } = useLanguage();

  return message ? (
    <p className="tenant-error" role="alert">
      {localize(message ?? '')}
    </p>
  ) : null;
}
type SetupFormState = {
  profile: SetupProfileInput & { organization: { description?: string } };
  tables: SetupTablesInput;
  services: SetupServicesInput;
  payments: SetupPaymentsInput;
  orders: SetupOrdersInput;
};

const maxFoodCategories = 8;

function setupStorefrontPath(orgID: string) {
  return `/organizations/${encodeURIComponent(orgID)}/storefront`;
}

function getSetupStorefront(orgID: string, signal?: AbortSignal) {
  return organizationRequest<ShopSettings | null>(setupStorefrontPath(orgID), {
    signal,
  });
}

const createSetupForm = (): SetupFormState => ({
  profile: {
    organization: {
      name: '',
      contact_email: '',
      contact_phone: '',
      address: '',
      description: '',
    },
    service_modes: { dine_in: true, takeaway: true, delivery: false },
  },
  services: {
    service_modes: { dine_in: true, takeaway: true, delivery: false },
  },
  tables: {
    zones: [{ name: 'พื้นที่หลัก' }],
    tables: [{ name: 'โต๊ะ 1', zone: 'พื้นที่หลัก', seats: 2 }],
    qr_enabled: true,
  },
  payments: { cash: true, bank_transfer: false, promptpay: false, card: false },
  orders: {
    qr_ordering: true,
    kitchen_queue: true,
    auto_confirm: false,
    vat_percent: '0',
    service_charge_percent: '0',
  },
});

const setupMeta = [
  {
    key: 'profile',
    label: 'organization.metaStoreServices',
    sidebarSubtitle: 'organization.metaProfileSidebar',
    cardSubtitle: 'organization.metaProfileCard',
    description: 'organization.metaProfileCard',
    icon: Store,
  },
  {
    key: 'payments',
    label: 'organization.metaPayments',
    sidebarSubtitle: 'organization.metaPayments',
    cardSubtitle: 'organization.setupPaymentLead',
    description: 'organization.setupPaymentLead',
    icon: CreditCard,
  },
  {
    key: 'review',
    label: 'organization.metaReview',
    sidebarSubtitle: 'organization.metaReviewSidebar',
    cardSubtitle: 'organization.metaReviewCard',
    description: 'organization.metaReviewDescription',
    icon: CheckCircle2,
  },
] as const;

type SetupStepIndex = 0 | 1 | 2;

export function setupKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    return crypto.randomUUID();

  const bytes = new Uint8Array(16);
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  )
    crypto.getRandomValues(bytes);
  else {
    for (let index = 0; index < bytes.length; index += 1)
      bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function SetupInput({
  label,
  value,
  onChange,
  required = false,
  type = 'text',
  placeholder,
  min,
  step,
  error,
  id,
  onBlur,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
  placeholder?: string;
  min?: string;
  step?: string;
  error?: string;
  id?: string;
  onBlur?: () => void;
}) {
  const errorID = error && id ? `${id}-error` : undefined;
  return (
    <label className="tenant-field setup-field">
      <span className="setup-field-label">
        {label}
        {required && (
          <span className="setup-required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </span>
      <input
        id={id}
        aria-label={label}
        aria-invalid={Boolean(error)}
        aria-describedby={errorID}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        type={type}
        placeholder={placeholder}
        min={min}
        step={step}
        onBlur={onBlur}
      />
      {error && (
        <span id={errorID} className="setup-field-error" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

function SetupToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const descriptionID = useId();
  return (
    <label className="setup-toggle">
      <input
        type="checkbox"
        aria-label={label}
        aria-describedby={description ? descriptionID : undefined}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        {label}
        {description && (
          <small className="setup-toggle-description" id={descriptionID}>
            {description}
          </small>
        )}
      </span>
    </label>
  );
}

function localReadiness(
  form: SetupFormState,
  t: ReturnType<typeof useLanguage>['t'],
): SetupReadinessItem[] {
  const incomplete: SetupReadinessItem[] = [];
  const profile = form.profile;
  if (Object.keys(validateStoreProfile(profile.organization)).length > 0)
    incomplete.push({
      key: 'profile',
      label: t('organization.metaProfile'),
      reason: t('organization.setupProfileIncomplete'),
    });
  if (
    form.services.service_modes.dine_in &&
    !form.tables.tables.some((table) => table.name.trim())
  )
    incomplete.push({
      key: 'tables',
      label: t('organization.metaTables'),
      reason: t('organization.setupTablesIncomplete'),
    });
  if (!form.payments.cash && !form.payments.bank_transfer)
    incomplete.push({
      key: 'payments',
      label: t('organization.metaPayments'),
      reason: t('organization.setupPaymentRequired'),
    });
  const vat = Number(form.orders.vat_percent);
  const service = Number(form.orders.service_charge_percent);
  if (
    !decimalValid(form.orders.vat_percent) ||
    vat > 100 ||
    !decimalValid(form.orders.service_charge_percent) ||
    service > 100
  )
    incomplete.push({
      key: 'orders',
      label: t('organization.metaOrders'),
      reason: t('organization.setupPercentIncomplete'),
    });
  return incomplete;
}

function decimalValid(value: string) {
  return /^\d+(?:\.\d{1,2})?$/.test(value);
}

interface StripeSetupControls {
  account: PaymentAccountStatus;
  pending: boolean;
  error: string;
  onConnect: () => void;
}

function stripeAccountLabel(
  account: PaymentAccountStatus,
  t: ReturnType<typeof useLanguage>['t'],
) {
  if (account.disconnected) return t('organization.setupStripeDisconnected');
  if (account.ready)
    return account.bank_name && account.bank_last4
      ? t('organization.setupStripeReady', {
          bank: account.bank_name,
          last4: account.bank_last4,
        })
      : t('organization.setupStripeReadyNoBank');
  if (account.details_submitted) return t('organization.setupStripeReview');
  return t('organization.setupPromptpayUnavailable');
}

function SetupFoodCategories({
  selected,
  loading,
  failed,
  onChange,
  onRetry,
}: {
  selected: string[];
  loading: boolean;
  failed: boolean;
  onChange: (codes: string[]) => void;
  onRetry: () => void;
}) {
  const { t } = useLanguage();
  const id = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  const summary = selected.length
    ? t('organization.setupFoodCategoriesSelected', { count: selected.length })
    : t('organization.setupFoodCategoriesPlaceholder');

  return (
    <div
      className="setup-food-categories"
      ref={root}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <span id={id + '-label'} className="setup-field-label">
        {t('storefront.customer.foodCategories')}
      </span>
      <button
        type="button"
        ref={trigger}
        className="setup-select-element setup-food-categories-trigger"
        aria-labelledby={id + '-label ' + id + '-summary'}
        aria-expanded={open}
        aria-controls={id + '-options'}
        onClick={() => setOpen(!open)}
      >
        <span id={id + '-summary'}>{summary}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div
        id={id + '-options'}
        className="setup-food-categories-panel"
        hidden={!open}
      >
        {loading ? (
          <Loading>{t('storefront.loadingSettings')}</Loading>
        ) : failed ? (
          <div className="setup-retry" role="status">
            <span>{t('organization.setupFoodCategoriesLoadFailed')}</span>
            <Button
              type="button"
              className="button-secondary"
              onClick={() => {
                trigger.current?.focus();
                onRetry();
              }}
            >
              {t('organization.setupRetry')}
            </Button>
          </div>
        ) : (
          <fieldset
            aria-labelledby={id + '-label'}
            className="setup-food-categories-options"
          >
            {foodCategories.map(({ code, label }) => {
              const checked = selected.includes(code);
              return (
                <label key={code}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && selected.length >= maxFoodCategories}
                    onChange={() =>
                      onChange(
                        checked
                          ? selected.filter((value) => value !== code)
                          : [...selected, code],
                      )
                    }
                  />
                  {t(label)}
                </label>
              );
            })}
          </fieldset>
        )}
      </div>
    </div>
  );
}

function SetupStepFields({
  step,
  form,
  update,
  promptPayAvailable,
  stripe,
  pickupAvailable,
  profileErrors,
  onValidateProfile,
  foodCategoryField,
}: {
  step: number;
  form: SetupFormState;
  update: <Key extends keyof SetupFormState>(
    key: Key,
    value: SetupFormState[Key],
  ) => void;
  promptPayAvailable: boolean;
  stripe?: StripeSetupControls;
  pickupAvailable: boolean;
  profileErrors: ProfileErrors;
  onValidateProfile: () => void;
  foodCategoryField?: ReactNode;
}) {
  const profile = form.profile;
  const { t } = useLanguage();
  const [connectPromptOpen, setConnectPromptOpen] = useState(false);
  // PromptPay can be ticked once Stripe is ready, or to start connecting a
  // restaurant that has not connected or submitted Stripe details yet.
  const canConnect = Boolean(
    stripe &&
    !stripe.account.ready &&
    !stripe.account.disconnected &&
    !stripe.account.details_submitted,
  );
  const promptPayEnabled = promptPayAvailable || canConnect;
  const showConnectPrompt = canConnect && connectPromptOpen;
  if (step === 0)
    return (
      <div className="setup-form-section">
        <div className="setup-form-row">
          <SetupInput
            label={t('organization.setupStoreName')}
            value={profile.organization.name}
            placeholder={t('organization.setupStoreNameExample')}
            required
            id="setup-store-name"
            error={
              profileErrors.name
                ? t(`organization.${profileErrors.name}`)
                : undefined
            }
            onBlur={onValidateProfile}
            onChange={(name) =>
              update('profile', {
                ...profile,
                organization: { ...profile.organization, name },
              })
            }
          />
        </div>
        <div className="setup-form-grid">
          {foodCategoryField}
          <SetupInput
            label={t('organization.setupStorePhone')}
            value={profile.organization.contact_phone}
            placeholder={t('organization.setupPhoneExample')}
            id="setup-store-phone"
            required
            type="tel"
            error={
              profileErrors.contact_phone
                ? t(`organization.${profileErrors.contact_phone}`)
                : undefined
            }
            onBlur={onValidateProfile}
            onChange={(contact_phone) =>
              update('profile', {
                ...profile,
                organization: { ...profile.organization, contact_phone },
              })
            }
          />
        </div>
        <SetupAddressFields
          value={profile.organization.address}
          errors={profileErrors}
          onBlur={onValidateProfile}
          onChange={(address) =>
            update('profile', {
              ...profile,
              organization: { ...profile.organization, address },
            })
          }
        />
        <div className="setup-form-row">
          <SetupInput
            label={t('organization.setupStoreDescription')}
            value={profile.organization.description ?? ''}
            placeholder={t('organization.setupDescriptionExample')}
            onChange={(description) =>
              update('profile', {
                ...profile,
                organization: { ...profile.organization, description },
              })
            }
          />
        </div>
        <div className="setup-notice-callout">
          <div className="setup-notice-icon">
            <Info size={18} aria-hidden="true" />
          </div>
          <p>{t('organization.setupProfileHint')}</p>
        </div>
      </div>
    );
  if (step === 1)
    return (
      <fieldset
        className="setup-choice-group"
        aria-describedby="setup-services-hint"
      >
        <legend>{t('organization.setupServiceModes')}</legend>
        <p id="setup-services-hint" className="setup-hint">
          {t('organization.setupServicesHint')}
        </p>
        <div className="setup-choice-grid">
          <SetupToggle
            label={t('organization.setupDineIn')}
            description={t('organization.setupDineInHint')}
            checked={form.services.service_modes.dine_in}
            onChange={(dine_in) =>
              update('services', {
                service_modes: { ...form.services.service_modes, dine_in },
              })
            }
          />
          <SetupToggle
            label={t('organization.setupTakeaway')}
            description={t('organization.setupTakeawayHint')}
            checked={form.services.service_modes.takeaway}
            onChange={(takeaway) =>
              update('services', {
                service_modes: { ...form.services.service_modes, takeaway },
              })
            }
          />
          {pickupAvailable && (
            <SetupToggle
              label={t('organization.setupPickup')}
              description={t('organization.setupPickupHint')}
              checked={form.services.service_modes.pickup ?? false}
              onChange={(pickup) =>
                update('services', {
                  service_modes: { ...form.services.service_modes, pickup },
                })
              }
            />
          )}
          <SetupToggle
            label={t('organization.setupDelivery')}
            description={t('organization.setupDeliveryHint')}
            checked={form.services.service_modes.delivery}
            onChange={(delivery) =>
              update('services', {
                service_modes: { ...form.services.service_modes, delivery },
              })
            }
          />
        </div>
      </fieldset>
    );
  if (step === 2)
    return (
      <div className="setup-form-section">
        <SetupTablesEditor
          value={form.tables}
          onChange={(tables) => update('tables', tables)}
        />
        <p className="setup-hint">
          <QrCode size={16} aria-hidden="true" />{' '}
          {t('organization.setupAddTablesHint')}
        </p>
      </div>
    );
  if (step === 3)
    return (
      <div className="setup-form-section">
        <SetupToggle
          label={t('organization.setupQrOrders')}
          checked={form.orders.qr_ordering}
          onChange={(qr_ordering) =>
            update('orders', { ...form.orders, qr_ordering })
          }
        />
        <p className="setup-section-lead">
          {t('organization.setupPaymentLead')}
        </p>
        <div className="setup-payment-grid">
          {/* Cash is the required base method (owner decision 2026-12-06);
              bank transfer is no longer offered. */}
          <label className="setup-payment-option">
            <input type="checkbox" checked disabled readOnly />
            <Banknote size={22} aria-hidden="true" />
            <span>
              <strong>{t('organization.setupCash')}</strong>
              <small>{t('organization.setupCashRequired')}</small>
            </span>
          </label>
          <label
            className={
              promptPayEnabled
                ? 'setup-payment-option'
                : 'setup-payment-option setup-payment-option-disabled'
            }
            aria-disabled={promptPayEnabled ? undefined : 'true'}
          >
            <input
              type="checkbox"
              checked={
                promptPayAvailable ? form.payments.promptpay : showConnectPrompt
              }
              disabled={!promptPayEnabled}
              aria-describedby={
                showConnectPrompt ? 'setup-stripe-connect-prompt' : undefined
              }
              onChange={(event) => {
                if (promptPayAvailable) {
                  update('payments', {
                    ...form.payments,
                    promptpay: event.target.checked,
                  });
                  return;
                }
                // Not connected yet: ticking asks to connect Stripe first.
                setConnectPromptOpen(event.target.checked);
              }}
            />
            <QrCode size={22} aria-hidden="true" />
            <span>
              <strong>PromptPay</strong>
              <small>
                {stripe
                  ? stripeAccountLabel(stripe.account, t)
                  : t('organization.setupPromptpayUnavailable')}
              </small>
            </span>
            {!promptPayAvailable && !canConnect && (
              <Tag>{t('organization.setupUnavailable')}</Tag>
            )}
          </label>
          <label
            className="setup-payment-option setup-payment-option-disabled"
            aria-disabled="true"
          >
            <input type="checkbox" checked={false} disabled />
            <CreditCard size={22} aria-hidden="true" />
            <span>
              <strong>{t('organization.setupCard')}</strong>
              <small>{t('organization.setupCardUnavailable')}</small>
            </span>
            <Tag>{t('organization.setupUnavailable')}</Tag>
          </label>
          {stripe &&
            (showConnectPrompt || stripe.account.ready || stripe.error) && (
              <div
                className="setup-payment-provider"
                id="setup-stripe-connect-prompt"
              >
                {stripe.account.ready ? (
                  <small>{t('organization.setupStripeFee')}</small>
                ) : (
                  showConnectPrompt && (
                    <>
                      <p>{t('organization.setupStripeConnectPrompt')}</p>
                      <div className="setup-payment-provider-actions">
                        <Button
                          type="button"
                          onClick={stripe.onConnect}
                          disabled={stripe.pending}
                        >
                          {stripe.pending
                            ? t('organization.setupStripeConnecting')
                            : t('organization.setupStripeConnectGo')}
                        </Button>
                        <Button
                          type="button"
                          className="button-secondary"
                          disabled={stripe.pending}
                          onClick={() => setConnectPromptOpen(false)}
                        >
                          {t('organization.setupStripeConnectCancel')}
                        </Button>
                      </div>
                    </>
                  )
                )}
                {stripe.error && (
                  <p role="alert" className="setup-payment-provider-error">
                    {stripe.error}
                  </p>
                )}
              </div>
            )}
        </div>
      </div>
    );
  return null;
}

export function SetupPage() {
  const { state } = useAuth();
  const tenant = useOrganization();
  const [params] = useSearchParams();
  const fromDiningTables = params.get('returnTo') === paths.diningTables;
  const selectedPlanId = parseMerchantPlan(params.get('plan'));
  const billingCycle = parseBillingCycle(params.get('billing'));
  const scope = JSON.stringify([
    state.session?.user.id ?? null,
    tenant.context?.organization?.id ?? null,
    tenant.context?.membership.role ?? null,
    fromDiningTables,
  ]);
  return (
    <ScopedSetupPage
      key={scope}
      fromDiningTables={fromDiningTables}
      selectedPlanId={selectedPlanId}
      billingCycle={billingCycle}
    />
  );
}

function ScopedSetupPage({
  fromDiningTables,
  selectedPlanId,
  billingCycle,
}: {
  fromDiningTables: boolean;
  selectedPlanId: MerchantPlanId | null;
  billingCycle: BillingCycle;
}) {
  const selectedPlan = selectedPlanId ? findMerchantPlan(selectedPlanId) : null;
  const setupDestination = merchantSetupWithPlanPath(
    selectedPlanId,
    billingCycle,
  );
  const { t, localize } = useLanguage();
  const { state } = useAuth();
  const tenant = useOrganization();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SetupFormState>(createSetupForm);
  const [storefrontDraft, setStorefrontDraft] =
    useState<SetupStorefrontDraft>();
  const [orderingHours, setOrderingHours] = useState<SetupOrderingHours>();
  // const [savedTableCount, setSavedTableCount] = useState(0);
  const [foodCategoryDraft, setFoodCategoryDraft] = useState<string[] | null>(
    null,
  );
  const [step, setStep] = useState<SetupStepIndex>(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [profileErrors, setProfileErrors] = useState<ProfileErrors>({});
  const [recovery, setRecovery] = useState<
    'mfa' | 'signin' | 'creation' | null
  >(null);
  const [rotationUncertain, setRotationUncertain] = useState(false);
  const [serverState, setServerState] = useState<SetupState | null>(null);
  const [createdContext, setCreatedContext] = useState<{
    organizationID: string;
    branchID: string;
  } | null>(null);
  const moveToStep = (nextStep: SetupStepIndex) => {
    setStep(nextStep);
  };
  const saveCache = useRef<SetupSaveCache>({});
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    stepHeadingRef.current?.focus();
  }, [step]);
  const activeRef = useRef(true);
  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);
  const [hydratedScope, setHydratedScope] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const selectedOrganization = tenant.context?.organization;
  const orgID =
    selectedOrganization?.id ?? createdContext?.organizationID ?? '';
  // Restaurant setup is saved at organization level. A selected branch (such
  // as the main branch created with the store) must not move the wizard to a
  // separate, empty branch-level setup.
  const branchID = '';
  const completedPath = fromDiningTables ? paths.diningTables : paths.settings;
  const setupContext = orgID ? { organizationID: orgID, branchID } : null;
  const storefrontQueryKey = [
    'tenant',
    state.session?.user.id,
    orgID,
    branchID,
    'setup-storefront',
  ];
  const storefrontQuery = useQuery({
    queryKey: storefrontQueryKey,
    queryFn: ({ signal }) => getSetupStorefront(orgID, signal),
    enabled:
      state.status === 'authenticated' &&
      state.session.user.email_verified !== false &&
      !!selectedOrganization?.id &&
      tenant.context?.membership.role === 'OWNER' &&
      (!selectedOrganization.business_type ||
        selectedOrganization.business_type === restaurantBusinessType) &&
      step === 0,
    retry: false,
  });
  const selectedFoodCategories =
    foodCategoryDraft ?? storefrontQuery.data?.category_codes ?? [];
  const setupQuery = useQuery({
    queryKey: ['restaurant-setup', state.session?.user.id, orgID, branchID],
    queryFn: ({ signal }) => getSetup(setupContext!, signal),
    enabled: Boolean(setupContext),
    retry: false,
  });
  const [stripePending, setStripePending] = useState(false);
  const [stripeError, setStripeError] = useState('');
  const [stripeAccount, setStripeAccount] =
    useState<PaymentAccountStatus | null>(null);
  const [stripeParams, setStripeParams] = useSearchParams();
  const stripeReturn = stripeParams.get('stripe');
  const csrf = state.session?.csrf_token ?? '';
  // The payout account belongs to the restaurant (organization), so Stripe
  // onboarding is always organization level, whichever branch is selected.
  // Dining-table setup is a separate flow and does not show payments.
  const stripeScope = orgID && !fromDiningTables ? orgID : '';
  const stripeIntentKey = `smartpos:promptpay:${state.session?.user.id}:${stripeScope}`;
  const stripeRefreshed = useRef('');
  useEffect(() => {
    if (
      !stripeScope ||
      stripeReturn !== 'return' ||
      !csrf ||
      hydratedScope !== `${stripeScope}:`
    )
      return;
    if (stripeRefreshed.current === stripeScope) return;
    stripeRefreshed.current = stripeScope;
    void refreshStripeAccount(
      { organizationID: stripeScope, branchID: '' },
      csrf,
    )
      .then((account) => {
        if (!activeRef.current) return;
        setStripeAccount(account);
        setStep(1);
        if (account.ready) {
          // The return is only a hint to recheck Stripe. Readiness comes from
          // the server, and the selection is not active until the owner saves.
          try {
            if (sessionStorage.getItem(stripeIntentKey) === 'requested') {
              sessionStorage.removeItem(stripeIntentKey);
              setForm((current) => ({
                ...current,
                payments: { ...current.payments, promptpay: true },
              }));
              setIsDirty(true);
            }
          } catch {
            // The owner can still select PromptPay manually.
          }
        }
        void queryClient.invalidateQueries({
          queryKey: ['restaurant-setup', state.session?.user.id, stripeScope],
        });
      })
      .catch(() => {
        if (activeRef.current)
          setStripeError(t('organization.setupStripeError'));
      })
      .finally(() => {
        if (!activeRef.current) return;
        const next = new URLSearchParams(stripeParams);
        next.delete('stripe');
        setStripeParams(next, { replace: true });
      });
  }, [
    stripeScope,
    stripeReturn,
    stripeIntentKey,
    hydratedScope,
    csrf,
    queryClient,
    state.session?.user.id,
    stripeParams,
    setStripeParams,
    t,
  ]);
  const connectStripe = () => {
    if (!stripeScope || !csrf || stripePending || pending) return;
    if (!form.payments.cash && !form.payments.bank_transfer) {
      setStripeError(t('organization.setupPaymentRequired'));
      return;
    }
    setStripePending(true);
    setStripeError('');
    setRecovery(null);
    // Save the owner's other payment choices before leaving for Stripe.
    // PromptPay stays off until Stripe confirms the account is ready.
    const context = { organizationID: stripeScope, branchID: '' };
    const sections = [
      {
        key: 'payments' as const,
        payload: { ...form.payments, promptpay: false },
      },
      { key: 'orders' as const, payload: form.orders },
    ];
    void saveSetupSections(
      sections,
      saveCache.current,
      setupKey,
      (section, key) => {
        if (!activeRef.current)
          throw new Error(t('organization.setupNoContext'));
        return saveSetupStep(section.key, section.payload, context, csrf, key);
      },
    )
      .then(() => {
        if (!activeRef.current) return;
        return startStripeOnboarding(
          { organizationID: stripeScope, branchID: '' },
          csrf,
        );
      })
      .then((url) => {
        if (!url || !activeRef.current) return;
        try {
          sessionStorage.setItem(stripeIntentKey, 'requested');
        } catch {
          // Onboarding still works if browser storage is unavailable.
        }
        window.location.assign(url);
      })
      .catch((failure: unknown) => {
        if (!activeRef.current) return;
        setStripePending(false);
        // Connecting a payout account is the MFA boundary during setup.
        if (failure instanceof ApiError && failure.code === 'MFA_REQUIRED') {
          setRecovery('mfa');
          return;
        }
        setStripeError(t('organization.setupStripeError'));
      });
  };

  useEffect(() => {
    const scope = `${orgID}:${branchID}`;
    if (hydratedScope && hydratedScope !== scope) {
      startTransition(() => {
        setHydratedScope('');
        setIsDirty(false);
        setForm(createSetupForm());
        setServerState(null);
        setStep(0);
        setError('');
        setRotationUncertain(false);
      });
    }
  }, [orgID, branchID, hydratedScope]);

  useEffect(() => {
    if (!setupQuery.data) return;
    const scope = `${orgID}:${branchID}`;
    if (hydratedScope === scope) {
      if (!isDirty) startTransition(() => setServerState(setupQuery.data));
      return;
    }
    startTransition(() => setHydratedScope(scope));
    const data = setupQuery.data as SetupState & Partial<SetupFormState>;
    if (
      !isDirty &&
      data.tables &&
      data.steps.some((section) => section.key === 'tables' && section.complete)
    ) {
      seedSavedSetupSection(saveCache.current, 'tables', data.tables);
    }
    startTransition(() => {
      setServerState(setupQuery.data);
      if (!isDirty)
        setForm((current) => ({
          ...current,
          ...(data.profile ? { profile: data.profile } : {}),
          ...(data.services ? { services: data.services } : {}),
          ...(data.tables ? { tables: data.tables } : {}),
          // Cash is required for launch. Preserve the legacy bank transfer
          // setting on existing drafts even though it is no longer editable.
          ...(data.payments
            ? {
                payments: {
                  ...data.payments,
                  cash: true,
                },
              }
            : {}),
          ...(data.orders ? { orders: data.orders } : {}),
        }));
      setStep(setupScreenForStep(data.current_step));
    });
  }, [setupQuery.data, orgID, branchID, hydratedScope, isDirty]);

  useEffect(() => {
    stepHeadingRef.current?.focus();
  }, [step]);

  if (state.status === 'loading')
    return (
      <main className="setup-page-wrapper">
        <Loading>{t('organization.checkingAccount')}</Loading>
      </main>
    );
  if (state.status !== 'authenticated')
    return (
      <main className="setup-page-wrapper">
        <Card className="tenant-page">
          <h1>{t('organization.setUpStore')}</h1>
          <p>{t('organization.signInToSetUpStore')}</p>
          <Link className="button" to={authLink(paths.login, setupDestination)}>
            {t('auth.signIn')}
          </Link>
          <Link
            className="button button-secondary"
            to={authLink(paths.register, setupDestination)}
          >
            {t('organization.registerAccount')}
          </Link>
        </Card>
      </main>
    );
  if (state.session.user.email_verified === false)
    return (
      <Navigate to={authLink(paths.verifyEmail, setupDestination)} replace />
    );
  if (tenant.loading)
    return (
      <main className="setup-page-wrapper">
        <Loading>{t('organization.checkingStoreModeAndAccess')}</Loading>
      </main>
    );
  if (tenant.errorCode === 'MFA_REQUIRED')
    return (
      <MFARequiredState
        returnTo={selectedPlanId ? setupDestination : undefined}
      />
    );
  if (tenant.error)
    return (
      <main className="setup-page-wrapper">
        <div className="tenant-page">
          <ErrorMessage message={localize(tenant.error)} />
          <Button onClick={() => void tenant.refresh()}>
            {t('organization.refreshPermissions')}
          </Button>
        </div>
      </main>
    );
  if (
    (tenant.context && tenant.context.membership.role !== 'OWNER') ||
    (!tenant.context && tenant.storeMode !== 'multi')
  )
    return <Navigate to="/account" replace />;
  if (setupQuery.data?.complete === true)
    return <Navigate to={completedPath} replace />;

  const localIncomplete = localReadiness(form, t);
  const readinessItems = [
    ...(serverState?.readiness.incomplete ?? []),
    ...localIncomplete.filter(
      (item) =>
        !serverState?.readiness.incomplete.some(
          (serverItem) => serverItem.key === item.key,
        ),
    ),
  ];
  const isReady = Boolean(
    hydratedScope === `${orgID}:${branchID}` &&
    serverState?.readiness.ready &&
    readinessItems.length === 0 &&
    localIncomplete.length === 0 &&
    !setupQuery.isFetching &&
    !setupQuery.isError &&
    !isDirty,
  );
  const update = <Key extends keyof SetupFormState>(
    key: Key,
    value: SetupFormState[Key],
  ) => {
    setIsDirty(true);
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (
        key === 'profile' &&
        next.profile.location &&
        next.profile.organization.address !== next.profile.location.address
      ) {
        next.profile = {
          ...next.profile,
          location: {
            ...next.profile.location,
            address: next.profile.organization.address,
            confirmed: false,
          },
        };
      }
      return next;
    });
    setError('');
    if (key === 'profile') setProfileErrors({});
    setRotationUncertain(false);
  };
  const validateProfile = () => {
    const errors = validateStoreProfile({
      name: form.profile.organization.name,
      contact_phone: form.profile.organization.contact_phone,
      address: form.profile.organization.address,
    });
    setProfileErrors(errors);
    return errors;
  };
  const validationMessage = () => {
    if (step === 0) {
      const profileValidation = validateProfile();
      const firstError = Object.values(profileValidation)[0];
      if (firstError) return t(`organization.${firstError}`);
      const { organization } = form.profile;
      if (!organization.name.trim()) return t('organization.setupNameRequired');
      const storeType =
        selectedOrganization?.business_type ||
        setupQuery.data?.profile?.organization?.business_type;
      if (storeType && storeType !== restaurantBusinessType)
        return t('organization.setupRestaurantOnly');
    }
    if (step === 0 && !Object.values(form.services.service_modes).some(Boolean))
      return t('organization.setupServiceRequired');
    if (
      step === 0 &&
      form.services.service_modes.dine_in &&
      (!form.tables.tables.length ||
        form.tables.tables.some((table) => !table.name.trim()))
    )
      return t('organization.setupTableRequired');
    if (step === 1 && !form.payments.cash && !form.payments.bank_transfer)
      return t('organization.setupPaymentRequired');
    if (
      step === 1 &&
      localReadiness(form, t).some((item) => item.key === 'orders')
    )
      return t('organization.setupChargesInvalid');
    return '';
  };
  const saveStep = async (event: FormEvent) => {
    event.preventDefault();
    if (stripePending) return;
    setError('');
    setRotationUncertain(false);
    if (step === 2) {
      if (!isReady) {
        setError(t('organization.setupIncomplete'));
        return;
      }
      if (!setupContext) {
        setError(t('organization.setupNoContext'));
        return;
      }
      const draft =
        !setupContext.branchID && !serverState?.has_storefront
          ? storefrontDraft
          : undefined;
      const hours = setupContext.branchID ? undefined : orderingHours;
      if (hours && !validSetupOrderingHours(hours)) {
        setError(t('organization.setupOrderingHoursInvalid'));
        return;
      }
      if (
        draft &&
        (!draft.name.trim() ||
          !/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(draft.shipping_fee))
      ) {
        setError(t('organization.setupStorefrontInvalid'));
        return;
      }
      setPending(true);
      setRecovery(null);
      try {
        const completionKey = reserveCompletionKey(
          state.session.user.id,
          setupContext,
          setupKey,
        );
        const result = await completeSetup(
          setupContext,
          state.session.csrf_token,
          completionKey,
          draft,
          hours,
        );
        if (!activeRef.current) return;
        if (!result.ready) {
          setError(t('organization.setupServerNotReady'));
          await setupQuery.refetch();
          return;
        }
        finishCompletion(state.session.user.id, setupContext, completionKey);
        await tenant.refresh();
        if (!activeRef.current) return;
        await queryClient.invalidateQueries({
          queryKey: [
            'restaurant-setup',
            state.session.user.id,
            orgID,
            branchID,
          ],
        });
        if (!activeRef.current) return;
        navigate(completedPath, {
          replace: true,
        });
      } catch (failure) {
        if (!activeRef.current) return;
        if (failure instanceof CompletionRecoveryError) {
          setError(t('mfa.completionStorage'));
          return;
        }
        if (failure instanceof ApiError && failure.code === 'MFA_REQUIRED') {
          setRecovery('mfa');
          setError('');
          return;
        }
        if (failure instanceof ApiError && failure.status === 401)
          setRecovery('signin');
        setError(
          failure instanceof Error
            ? failure.message
            : t('organization.setupCompleteFailed'),
        );
      } finally {
        setPending(false);
      }
      return;
    }
    const invalid = validationMessage();
    if (invalid) {
      setError(invalid);
      return;
    }
    setPending(true);
    setRecovery(null);
    let creating = false;
    let freshCreationKey = '';
    try {
      let requestContext = setupContext;
      if (step === 0 && !tenant.context) {
        if (tenant.storeMode !== 'multi')
          throw new Error(
            t('organization.singleStoreModeDoesNotAllowAdditional'),
          );
        const { name, contact_email, contact_phone, address } =
          form.profile.organization;
        const payload = {
          name,
          business_type: restaurantBusinessType,
          contact_email,
          contact_phone,
          address,
        };
        let nextContext = setupContext;
        if (!nextContext) {
          // A new restaurant is a draft; MFA is asked for at Stripe and completion.
          const key = await reserveCreationKey(
            state.session.user.id,
            JSON.stringify(payload),
            () => {
              freshCreationKey = setupKey();
              return freshCreationKey;
            },
          );
          if (!activeRef.current) return;
          creating = true;
          const result = await createOrganization(
            payload,
            state.session.csrf_token,
            key,
          );
          if (!activeRef.current) return;
          if (
            typeof result?.organization?.id !== 'string' ||
            !result.organization.id
          )
            throw new ApiError(502, t('mfa.creationUnknown'));
          finishCreation(state.session.user.id, key);
          void queryClient.invalidateQueries({
            queryKey: storeStatusKey(state.session.user.id),
            refetchType: 'none',
          });
          creating = false;
          nextContext = {
            organizationID: result.organization.id,
            branchID: '',
          };
          setCreatedContext(nextContext);
        }
        requestContext = nextContext;
      }
      const cleanOrg = { ...form.profile.organization };
      delete cleanOrg.description;
      if (!requestContext) throw new Error(t('organization.setupNoContext'));
      const profilePayload: SetupProfileInput = {
        organization: cleanOrg,
        service_modes: form.services.service_modes,
        ...(form.profile.location?.confirmed
          ? { location: form.profile.location }
          : {}),
      };
      const sections: Array<
        | {
            key: Parameters<typeof saveSetupStep>[0];
            payload: Parameters<typeof saveSetupStep>[1];
          }
        | { key: 'food-categories'; payload: string[] }
      > =
        step === 0
          ? [
              { key: 'profile' as const, payload: profilePayload },
              ...(foodCategoryDraft === null
                ? []
                : [
                    {
                      key: 'food-categories' as const,
                      payload: foodCategoryDraft,
                    },
                  ]),
              { key: 'services' as const, payload: form.services },
              ...(form.services.service_modes.dine_in
                ? [
                    {
                      key: 'tables' as const,
                      payload: {
                        ...form.tables,
                        qr_enabled: form.tables.tables.length > 0,
                      },
                    },
                  ]
                : [
                    {
                      key: 'tables' as const,
                      payload: { zones: [], tables: [], qr_enabled: false },
                    },
                  ]),
              { key: 'orders' as const, payload: form.orders },
            ]
          : [
              { key: 'payments' as const, payload: form.payments },
              { key: 'orders' as const, payload: form.orders },
            ];
      let safeResult: SetupState | null = null;
      await saveSetupSections(
        sections,
        saveCache.current,
        setupKey,
        async (section, key) => {
          if (!activeRef.current)
            throw new Error(t('organization.setupNoContext'));
          if (section.key === 'food-categories') {
            const { organizationID, branchID } = requestContext;
            const storefront = await getSetupStorefront(organizationID);
            if (!activeRef.current) return;
            const savedCodes = storefront?.category_codes ?? [];
            const categoryCodes = section.payload;
            const result =
              savedCodes.length === categoryCodes.length &&
              categoryCodes.every((code) => savedCodes.includes(code))
                ? storefront
                : await organizationRequest<ShopSettings>(
                    setupStorefrontPath(organizationID),
                    {
                      method: 'PUT',
                      csrf: state.session.csrf_token,
                      body: {
                        slug: storefront?.slug ?? '',
                        name: storefront?.name ?? cleanOrg.name,
                        description: storefront?.description ?? '',
                        contact_phone:
                          storefront?.contact_phone ?? cleanOrg.contact_phone,
                        pickup_instructions:
                          storefront?.pickup_instructions ?? '',
                        delivery_enabled:
                          storefront?.delivery_enabled ??
                          form.services.service_modes.delivery,
                        shipping_fee: storefront?.shipping_fee ?? '0.00',
                        terminal_id: storefront?.terminal_id ?? '',
                        online_terminal_id:
                          storefront?.online_terminal_id ?? '',
                        published: storefront?.published ?? false,
                        accepting_orders: storefront?.accepting_orders ?? false,
                        revision: storefront?.revision ?? 0,
                        category_codes: categoryCodes,
                      },
                    },
                  );
            if (!activeRef.current) return;
            queryClient.setQueryData(
              [
                'tenant',
                state.session.user.id,
                organizationID,
                branchID,
                'setup-storefront',
              ],
              result,
            );
            if (result !== storefront)
              void queryClient.invalidateQueries({
                queryKey: ['tenant', state.session.user.id, organizationID],
                refetchType: 'none',
              });
            return;
          }
          // if (section.key === 'tables') setIssuedTokens([]);
          let result: SetupState;
          try {
            result = await saveSetupStep(
              section.key,
              section.payload,
              requestContext,
              state.session.csrf_token,
              key,
            );
          } catch (failure) {
            if (
              activeRef.current &&
              section.key === 'tables' &&
              form.tables.qr_enabled &&
              form.services.service_modes.dine_in
            )
              setRotationUncertain(true);
            throw failure;
          }
          if (!activeRef.current) return;
          safeResult = { ...result, issued_table_qr_tokens: undefined };
          if (
            section.key === 'tables' &&
            form.services.service_modes.dine_in &&
            result.tables
          ) {
            const tables = result.tables;
            setForm((current) => ({ ...current, tables }));
            seedSavedSetupSection(saveCache.current, 'tables', tables);
          }
        },
      );
      if (!activeRef.current) return;
      if (step === 0) setFoodCategoryDraft(null);
      if (step === 0 && !tenant.context) {
        await tenant.refresh();
        if (!activeRef.current) return;
        tenant.select(requestContext.organizationID);
      }
      setIsDirty(false);
      if (safeResult) setServerState(safeResult);
      await queryClient.invalidateQueries({ queryKey: ['restaurant-setup'] });
      if (!activeRef.current) return;
      moveToStep((step + 1) as SetupStepIndex);
    } catch (failure) {
      if (!activeRef.current) return;
      // Only a first submission's explicit pre-write rejection permits new details.
      if (
        creating &&
        freshCreationKey &&
        failure instanceof ApiError &&
        failure.status === 400 &&
        failure.code === 'INVALID_INPUT'
      ) {
        finishCreation(state.session.user.id, freshCreationKey);
        creating = false;
      }
      if (failure instanceof ApiError && failure.code === 'MFA_REQUIRED') {
        setRecovery('mfa');
        setError('');
        return;
      }
      if (failure instanceof ApiError && failure.status === 401) {
        setRecovery('signin');
        setError(t('mfa.creationSignin'));
        return;
      }
      if (failure instanceof CreationRecoveryError) {
        setRecovery('creation');
        setError(
          t(
            failure.reason === 'changed'
              ? 'mfa.creationChanged'
              : 'mfa.creationStorage',
          ),
        );
        return;
      }
      const message =
        failure instanceof Error
          ? failure.message
          : t('organization.setupSaveFailed');
      if (creating) setRecovery('creation');
      setError(creating ? t('mfa.creationUnknown') : message);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="setup-page-wrapper">
      <header className="topbar setup-topbar">
        <div className="setup-topbar-left">
          <Link
            to="/"
            className="setup-topbar-brand"
            aria-label={`VELO SmartPOS · ${t('shell.accountAndAccess')}`}
          >
            <Brand />
          </Link>
          <span className="setup-topbar-divider" aria-hidden="true" />
          <div className="breadcrumb">
            <Link
              to="/"
              className="breadcrumb-home"
              aria-label={t('shell.homeAndEntrances')}
            >
              <House size={15} aria-hidden="true" />
            </Link>
            <span>{t('shell.accountAndAccess')}</span>
            <ChevronRight
              size={15}
              className="breadcrumb-separator"
              aria-hidden="true"
            />
            <strong>{t('organization.setupHeading')}</strong>
          </div>
        </div>
        <div className="topbar-right setup-topbar-actions">
          <LanguageSwitcher />
          <AccountMenu />
        </div>
      </header>

      <main
        className="setup-page standard-settings"
        aria-labelledby="setup-title"
      >
        <h1 id="setup-title" className="visually-hidden">
          {t('organization.setupHeading')}
        </h1>

        {selectedPlan && (
          <Card
            className="setup-plan-banner"
            aria-label={t('merchants.selectedPlanLabel')}
          >
            <div className="setup-plan-banner-copy">
              <div className="setup-plan-banner-title">
                <Tag tone="amber">{t('merchants.selectedPlanLabel')}</Tag>
                <strong>
                  {t('merchants.selectedPlanValue', {
                    plan: t(selectedPlan.nameKey),
                    billing: t(
                      billingCycle === 'yearly'
                        ? 'merchants.billingYearly'
                        : 'merchants.billingMonthly',
                    ),
                  })}
                </strong>
              </div>
              <p>{t('merchants.setupSelectedPlanTrialNote')}</p>
            </div>
            <Link
              className="button button-secondary"
              to={`${paths.merchantPricing}?billing=${billingCycle}`}
            >
              {t('merchants.selectedPlanChange')}
            </Link>
          </Card>
        )}

        {tenant.organizations.length > 0 && !tenant.context && (
          <Card className="setup-existing-card">
            <div>
              <strong>{t('organization.setupExistingStore')}</strong>
              <p>{t('organization.setupChooseStore')}</p>
            </div>
            <div className="tenant-actions">
              {tenant.organizations.map((item) => (
                <Button
                  key={item.id}
                  className="button-secondary"
                  onClick={() => tenant.select(item.id)}
                >
                  {item.name}
                </Button>
              ))}
            </div>
          </Card>
        )}
        {setupQuery.error && (
          <ErrorMessage message={setupQuery.error.message} />
        )}

        <aside
          className="setup-top-stepper"
          aria-label={t('organization.setupProgress')}
        >
          <div className="setup-top-stepper-line" aria-hidden="true">
            <div
              className="setup-top-stepper-line-fill"
              style={{ width: `${(step / (setupMeta.length - 1)) * 100}%` }}
            />
          </div>
          <ol className="setup-top-stepper-list">
            {setupMeta.map((item, index) => {
              const StepIcon = item.icon;
              const complete =
                index < step ||
                Boolean(
                  serverState?.steps?.find((entry) => entry.key === item.key)
                    ?.complete,
                );
              const isActive = index === step;
              return (
                <li
                  key={item.key}
                  className={`setup-top-step-item ${isActive ? 'is-active' : ''} ${complete ? 'is-complete' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      index <= step && moveToStep(index as SetupStepIndex)
                    }
                    disabled={pending || stripePending || index > step}
                    aria-current={isActive ? 'step' : undefined}
                    className="setup-top-step-button"
                  >
                    <span className="setup-top-step-media">
                      <span className="setup-top-step-badge" aria-hidden="true">
                        {complete && !isActive ? (
                          <Check size={14} />
                        ) : (
                          index + 1
                        )}
                      </span>
                      <span className="setup-top-step-icon" aria-hidden="true">
                        <StepIcon size={20} strokeWidth={1.9} />
                      </span>
                    </span>
                    <span className="setup-top-step-copy">
                      <strong className="setup-top-step-title">
                        {t(item.label)}
                      </strong>{' '}
                      <small className="setup-top-step-subtitle">
                        {t(item.sidebarSubtitle)}
                      </small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </aside>

        <div className="setup-layout">
          <section className="setup-main">
            <Card className="setup-card">
              <span className="visually-hidden">
                {t('organization.setupStepCount', { step: step + 1 })}
              </span>
              <div className="setup-card-heading">
                <div className="setup-card-heading-left">
                  <span className="setup-card-icon-squircle" aria-hidden="true">
                    {(() => {
                      const Icon = setupMeta[step].icon;
                      return <Icon size={24} strokeWidth={2} />;
                    })()}
                  </span>
                  <div>
                    <h2
                      ref={stepHeadingRef}
                      tabIndex={-1}
                      className="setup-card-title"
                    >
                      {t(setupMeta[step].label)}
                    </h2>
                    <p className="setup-card-subtitle">
                      {t(setupMeta[step].cardSubtitle)}
                    </p>
                  </div>
                </div>
              </div>

              {setupQuery.isPending && orgID && (
                <Loading>{t('organization.setupLoading')}</Loading>
              )}
              {setupQuery.error && (
                <div className="setup-retry">
                  <CircleAlert size={18} aria-hidden="true" />
                  <span>
                    {hydratedScope
                      ? t('organization.setupLoadFailedEditable')
                      : t('organization.setupLoadFailedRetry')}
                  </span>
                  <Button
                    className="button-secondary"
                    onClick={() => void setupQuery.refetch()}
                  >
                    {t('organization.setupRetry')}
                  </Button>
                </div>
              )}

              <form noValidate onSubmit={(event) => void saveStep(event)}>
                <fieldset
                  disabled={
                    pending ||
                    stripePending ||
                    (Boolean(setupContext) && !hydratedScope)
                  }
                >
                  {step < 2 ? (
                    <div className="setup-grouped-fields">
                      {(step === 0
                        ? [
                            0,
                            1,
                            ...(form.services.service_modes.dine_in ? [2] : []),
                          ]
                        : [3]
                      ).map((section) => (
                        <section key={section}>
                          {section === 2 && (
                            <h3>{t('organization.metaTables')}</h3>
                          )}
                          <SetupStepFields
                            step={section}
                            form={form}
                            update={update}
                            profileErrors={profileErrors}
                            onValidateProfile={validateProfile}
                            pickupAvailable={Boolean(orgID)}
                            promptPayAvailable={Boolean(
                              (stripeAccount ?? serverState?.payment_account)
                                ?.ready ?? serverState?.capabilities.promptPay,
                            )}
                            stripe={
                              stripeScope &&
                              (stripeAccount ?? serverState?.payment_account)
                                ? {
                                    account: (stripeAccount ??
                                      serverState?.payment_account)!,
                                    pending: stripePending,
                                    error: stripeError,
                                    onConnect: connectStripe,
                                  }
                                : undefined
                            }
                            foodCategoryField={
                              section === 0 && (
                                <SetupFoodCategories
                                  selected={selectedFoodCategories}
                                  loading={
                                    storefrontQuery.isFetching &&
                                    storefrontQuery.data === undefined
                                  }
                                  failed={storefrontQuery.isError}
                                  onChange={setFoodCategoryDraft}
                                  onRetry={() => void storefrontQuery.refetch()}
                                />
                              )
                            }
                          />
                        </section>
                      ))}
                    </div>
                  ) : (
                    <>
                      {setupContext && !setupContext.branchID && (
                        <SetupOrderingHoursEditor
                          value={orderingHours}
                          onChange={setOrderingHours}
                          disabled={pending}
                        />
                      )}
                      {setupContext &&
                        !setupContext.branchID &&
                        !serverState?.has_storefront && (
                          <section
                            className="setup-form-section"
                            aria-labelledby="setup-storefront-title"
                          >
                            <h3 id="setup-storefront-title">
                              {t('storefront.onlineStorefrontSettings')}
                            </h3>
                            <p className="setup-hint">
                              {t('organization.setupStorefrontDraftHelp')}
                            </p>
                            <label>
                              <input
                                type="checkbox"
                                checked={Boolean(storefrontDraft)}
                                onChange={(event) =>
                                  setStorefrontDraft(
                                    event.target.checked
                                      ? {
                                          name: form.profile.organization.name,
                                          contact_phone:
                                            form.profile.organization
                                              .contact_phone,
                                          description:
                                            form.profile.organization
                                              .description ?? '',
                                          pickup_instructions: '',
                                          shipping_fee: '0.00',
                                        }
                                      : undefined,
                                  )
                                }
                              />{' '}
                              {t('organization.setupAddStorefrontDraft')}
                            </label>
                            {storefrontDraft && (
                              <div className="setup-form-grid">
                                <SetupInput
                                  label={t('storefront.storeDisplayName')}
                                  value={storefrontDraft.name}
                                  onChange={(name) =>
                                    setStorefrontDraft({
                                      ...storefrontDraft,
                                      name,
                                    })
                                  }
                                  required
                                />
                                <SetupInput
                                  label={t('storefront.storePhone')}
                                  value={storefrontDraft.contact_phone}
                                  onChange={(contact_phone) =>
                                    setStorefrontDraft({
                                      ...storefrontDraft,
                                      contact_phone,
                                    })
                                  }
                                  type="tel"
                                />
                                <SetupInput
                                  label={t('storefront.aboutTheStore')}
                                  value={storefrontDraft.description}
                                  onChange={(description) =>
                                    setStorefrontDraft({
                                      ...storefrontDraft,
                                      description,
                                    })
                                  }
                                />
                                <SetupInput
                                  label={t(
                                    'storefront.pickupLocationHoursAndInstructions',
                                  )}
                                  value={storefrontDraft.pickup_instructions}
                                  onChange={(pickup_instructions) =>
                                    setStorefrontDraft({
                                      ...storefrontDraft,
                                      pickup_instructions,
                                    })
                                  }
                                />
                                <SetupInput
                                  label={t('storefront.deliveryFee')}
                                  value={storefrontDraft.shipping_fee}
                                  onChange={(shipping_fee) =>
                                    setStorefrontDraft({
                                      ...storefrontDraft,
                                      shipping_fee,
                                    })
                                  }
                                  required
                                />
                              </div>
                            )}
                          </section>
                        )}
                      <ReadinessReview
                        items={readinessItems}
                        form={form}
                        ready={isReady}
                      />
                      <ul className="setup-readiness-issues">
                        {readinessItems.map((item, index) => (
                          <li key={`${item.key}-${index}`}>
                            {item.label}: {item.reason}
                          </li>
                        ))}
                      </ul>
                      <Button
                        className="button-secondary setup-recheck-button"
                        disabled={pending || setupQuery.isFetching}
                        onClick={() => void setupQuery.refetch()}
                      >
                        {t('organization.setupRecheckReadiness')}
                      </Button>
                    </>
                  )}
                  {(error || rotationUncertain) && (
                    <ErrorMessage
                      message={`${localize(error)}${rotationUncertain ? ` ${t('organization.setupRotationUncertain')}` : ''}`}
                    />
                  )}
                  {recovery === 'mfa' && (
                    <MFARequiredState
                      newTab
                      returnTo={selectedPlanId ? setupDestination : undefined}
                    />
                  )}
                  {recovery === 'signin' && (
                    <Link
                      className="button button-secondary"
                      to={authLink(paths.login, setupDestination)}
                    >
                      {t('mfa.signin')}
                    </Link>
                  )}
                  {recovery === 'creation' && (
                    <Link className="button button-secondary" to="/workspace">
                      {t('mfa.workspace')}
                    </Link>
                  )}
                  <div className="setup-actions">
                    <Button
                      type="button"
                      className="button-secondary setup-btn-back"
                      onClick={() => {
                        setError('');
                        setRotationUncertain(false);
                        moveToStep(Math.max(0, step - 1) as SetupStepIndex);
                      }}
                      disabled={step === 0 || pending}
                    >
                      <ArrowLeft size={16} aria-hidden="true" />{' '}
                      {t('organization.setupBack')}
                    </Button>
                    <Button
                      type="submit"
                      className="setup-btn-next"
                      aria-label={
                        pending
                          ? t('organization.setupSaving')
                          : step === 2
                            ? t('organization.setupActivate')
                            : t('organization.setupSaveContinue')
                      }
                      aria-busy={pending}
                      disabled={
                        pending ||
                        (Boolean(setupContext) && setupQuery.isPending) ||
                        (step === 2 && !isReady)
                      }
                    >
                      <span>
                        {pending
                          ? t('organization.setupSaving')
                          : step === 2
                            ? t('organization.setupActivate')
                            : t('organization.setupNext')}
                      </span>
                      {pending ? (
                        <LoaderCircle
                          className="spin"
                          size={16}
                          aria-hidden="true"
                        />
                      ) : step === 2 ? (
                        <CheckCircle2 size={16} aria-hidden="true" />
                      ) : (
                        <ArrowRight size={16} aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                </fieldset>
              </form>
            </Card>
          </section>
        </div>
      </main>
    </div>
  );
}

function ReadinessReview({
  items,
  form,
  ready,
}: {
  items: SetupReadinessItem[];
  form: SetupFormState;
  ready: boolean;
}) {
  const { t } = useLanguage();
  const checks = [
    {
      key: 'profile',
      label: t('organization.metaProfile'),
      icon: Store,
      done: !items.some((item) => item.key === 'profile'),
      detail:
        form.profile.organization.name || t('organization.setupNoStoreName'),
    },
    {
      key: 'tables',
      label: t('organization.metaTables'),
      icon: LayoutGrid,
      done: !items.some((item) => item.key === 'tables'),
      detail: form.tables.tables[0]?.name || t('organization.setupNoTable'),
    },
    {
      key: 'payments',
      label: t('organization.setupPaymentMethods'),
      icon: CreditCard,
      done: !items.some((item) => item.key === 'payments'),
      detail: form.payments.cash
        ? t('organization.setupCash')
        : form.payments.bank_transfer
          ? t('organization.setupTransfer')
          : t('organization.setupNotSelected'),
    },
    {
      key: 'orders',
      label: t('organization.setupOrdersFees'),
      icon: Coins,
      done: !items.some((item) => item.key === 'orders'),
      detail: t('organization.setupFeeSummary', {
        vat: form.orders.vat_percent,
        service: form.orders.service_charge_percent,
      }),
    },
  ];
  return (
    <div className="setup-review">
      <div className={`setup-readiness-banner ${ready ? 'is-ready' : ''}`}>
        <span className="setup-readiness-symbol">
          {ready ? (
            <Check size={28} strokeWidth={3} aria-hidden="true" />
          ) : (
            <CircleAlert size={22} aria-hidden="true" />
          )}
        </span>
        <div className="setup-readiness-copy">
          <strong>
            {ready
              ? t('organization.setupReady')
              : t('organization.setupNotReady')}
          </strong>
          <p>
            {ready
              ? t('organization.setupReadyDetails')
              : t('organization.setupNotReadyDetails')}
          </p>
        </div>
        {ready && (
          <img
            className="setup-readiness-decoration"
            src="/images/shop-directory.svg"
            alt=""
            aria-hidden="true"
            width={160}
            height={100}
          />
        )}
      </div>
      <div
        className="setup-checklist"
        aria-label={t('organization.setupChecklist')}
      >
        {checks
          .filter(
            (check) =>
              check.key !== 'tables' || form.services.service_modes.dine_in,
          )
          .map((check) => (
            <div
              className={`setup-check ${check.done ? 'is-done' : ''}`}
              key={check.key}
            >
              <span className="setup-check-status">
                {check.done ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <CircleAlert size={16} aria-hidden="true" />
                )}
              </span>
              <span className="setup-check-icon" aria-hidden="true">
                <check.icon size={23} strokeWidth={1.8} />
              </span>
              <div>
                <strong>{check.label}</strong>
                <small>
                  {check.done
                    ? check.detail
                    : items.find((item) => item.key === check.key)?.reason}
                </small>
              </div>
              <Tag tone={check.done ? 'success' : 'amber'}>
                {check.done && <Check size={14} aria-hidden="true" />}
                {check.done
                  ? t('organization.setupReadyTag')
                  : t('organization.setupNeedsAttention')}
              </Tag>
            </div>
          ))}
      </div>
      <p className="setup-review-note">
        <Info size={16} aria-hidden="true" />{' '}
        {t('organization.setupReviewNote')}
      </p>
    </div>
  );
}
export { SettingsPage };

export function StorePage() {
  return <SettingsPage />;
}
