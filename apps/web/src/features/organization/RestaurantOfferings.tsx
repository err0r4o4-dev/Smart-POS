import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CreditCard, Lock } from 'lucide-react';
import { useLanguage } from '../../app/language';
import type { TranslationKey } from '../../i18n';
import { ErrorState, Loading } from '../../components/ui/primitives';
import { ApiError } from '../../lib/api';
import { MFARequiredState } from './MFARequiredState';
import {
  restaurantSettingsSetupKey,
  useRestaurantSettingsSetup,
} from './restaurant-settings-setup';
import {
  addRestaurantPayments,
  addRestaurantServices,
  refreshStripeAccount,
  startStripeOnboarding,
  type PaymentAccountStatus,
  type SetupState,
} from './setup-api';

type ServiceKey = 'dine_in' | 'takeaway' | 'pickup' | 'delivery';
// Bank transfer is no longer offered (owner decision 2026-12-06).
type PaymentKey = 'cash' | 'promptpay';

const services: Array<[ServiceKey, TranslationKey]> = [
  ['dine_in', 'organization.setupDineIn'],
  ['takeaway', 'organization.setupTakeaway'],
  ['pickup', 'organization.setupPickup'],
  ['delivery', 'organization.setupDelivery'],
];
const payments: Array<[PaymentKey, TranslationKey]> = [
  ['cash', 'organization.setupCash'],
  ['promptpay', 'organization.settingsPromptPay'],
];

/**
 * Post-launch services, payment methods and saved address. Services and
 * methods are add-only: anything already on is shown locked.
 */
export function RestaurantOfferings({
  user,
  organization,
  csrf,
  children,
}: {
  user: string;
  organization: string;
  csrf: string;
  children?: ReactNode;
}) {
  const { t, localize } = useLanguage();
  const client = useQueryClient();
  const setup = useRestaurantSettingsSetup(user, organization);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');

  const [connecting, setConnecting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [params, setParams] = useSearchParams();
  const stripeReturn = params.get('stripe');
  const rechecked = useRef(false);

  const state = setup.data;
  const modes = state?.services?.service_modes;
  const methods = state?.payments;
  const editable = Boolean(state?.complete && state.revision && csrf);
  const context = { organizationID: organization, branchID: '' };

  // Coming back from Stripe is only a hint: readiness is rechecked on the
  // server, and PromptPay stays off until the owner turns it on below.
  useEffect(() => {
    if (
      (stripeReturn !== 'return' && stripeReturn !== 'refresh') ||
      !csrf ||
      rechecked.current
    )
      return;
    rechecked.current = true;
    const cleared = new URLSearchParams(params);
    cleared.delete('stripe');
    void refreshStripeAccount(
      { organizationID: organization, branchID: '' },
      csrf,
    )
      .catch((failure: unknown) => setError(failure))
      .finally(() => {
        void client.invalidateQueries({
          queryKey: restaurantSettingsSetupKey(user, organization),
        });
        setParams(cleared, { replace: true });
      });
  }, [stripeReturn, csrf, organization, user, client, params, setParams]);

  // Stripe can finish review after the owner returned, so the owner can ask
  // the server to re-read the account. This never turns PromptPay on.
  function recheck() {
    if (checking || !csrf) return;
    setChecking(true);
    setError(undefined);
    setNotice('');
    refreshStripeAccount(context, csrf)
      .catch((failure: unknown) => setError(failure))
      .finally(() => {
        setChecking(false);
        void client.invalidateQueries({
          queryKey: restaurantSettingsSetupKey(user, organization),
        });
      });
  }

  function connect() {
    if (connecting || !csrf) return;
    setConnecting(true);
    setError(undefined);
    setNotice('');
    startStripeOnboarding(context, csrf, 'settings')
      .then((url) => window.location.assign(url))
      .catch((failure: unknown) => {
        setError(failure);
        setConnecting(false);
      });
  }

  async function run(
    label: string,
    write: (revision: number) => Promise<SetupState>,
  ) {
    if (!state?.revision || busy) return;
    setBusy(label);
    setError(undefined);
    setNotice('');
    try {
      const next = await write(state.revision);
      client.setQueryData(restaurantSettingsSetupKey(user, organization), next);
      setNotice(label);
    } catch (failure) {
      setError(failure);
      if (failure instanceof ApiError && failure.status === 409)
        void setup.refetch();
    } finally {
      setBusy('');
    }
  }

  function enable(
    kind: 'service' | 'payment',
    field: string,
    label: TranslationKey,
  ) {
    const name = t(label);
    if (!window.confirm(t('organization.settingsOfferingConfirm', { name })))
      return;
    void run(t('organization.settingsOfferingAdded', { name }), (revision) =>
      kind === 'service'
        ? addRestaurantServices(organization, { revision, [field]: true }, csrf)
        : addRestaurantPayments(
            organization,
            { revision, [field]: true },
            csrf,
          ),
    );
  }

  const requiresMFA =
    error instanceof ApiError && error.code === 'MFA_REQUIRED';

  const row = (
    kind: 'service' | 'payment',
    field: string,
    label: TranslationKey,
    on: boolean,
    blockedReason?: string,
  ) => (
    <li className="settings-offering" key={field}>
      <span className="settings-offering-name">{t(label)}</span>
      {on ? (
        <span className="settings-offering-on">
          <Lock size={14} aria-hidden="true" />
          {t('organization.settingsOfferingOn')}
        </span>
      ) : (
        <>
          <button
            type="button"
            className="settings-btn-secondary"
            disabled={!editable || Boolean(busy) || Boolean(blockedReason)}
            aria-describedby={blockedReason ? `${field}-blocked` : undefined}
            onClick={() => enable(kind, field, label)}
          >
            {t('organization.settingsOfferingEnable', { name: t(label) })}
          </button>
          {blockedReason && (
            <small id={`${field}-blocked`} className="settings-hours-notice">
              {blockedReason}
            </small>
          )}
        </>
      )}
    </li>
  );

  return (
    <>
      {children}
      <section className="settings-card" aria-labelledby="offerings-title">
        <header className="settings-card-header">
          <div className="settings-card-icon" aria-hidden="true">
            <CreditCard size={18} />
          </div>
          <div>
            <h2 id="offerings-title" className="settings-card-title">
              {t('organization.settingsOfferings')}
            </h2>
            <p className="settings-card-subtitle">
              {t('organization.settingsOfferingsHelp')}
            </p>
          </div>
        </header>
        <div className="settings-card-body">
          {setup.isPending ? (
            <Loading>{t('organization.setupLoading')}</Loading>
          ) : setup.error && !state ? (
            <ErrorState
              message={localize(setup.error.message)}
              retry={() => void setup.refetch()}
            />
          ) : (
            state && (
              <>
                {!state.complete && (
                  <p className="settings-hours-notice">
                    {t('organization.settingsNeedsLaunch')}
                  </p>
                )}
                <h3 className="settings-hours-title">
                  {t('organization.settingsServiceModes')}
                </h3>
                <ul className="settings-offerings">
                  {services.map(([field, label]) =>
                    row('service', field, label, Boolean(modes?.[field])),
                  )}
                </ul>
                <h3 className="settings-hours-title">
                  {t('organization.settingsPaymentMethods')}
                </h3>
                {state.payment_account && (
                  <PayoutAccount
                    account={state.payment_account}
                    connecting={connecting}
                    checking={checking}
                    disabled={!csrf || Boolean(busy)}
                    onConnect={connect}
                    onRecheck={recheck}
                  />
                )}
                <ul className="settings-offerings">
                  {payments.map(([field, label]) =>
                    row(
                      'payment',
                      field,
                      label,
                      Boolean(methods?.[field]),
                      field === 'promptpay' && !state.capabilities.promptPay
                        ? t('organization.settingsPromptPayNeedsAccount')
                        : undefined,
                    ),
                  )}
                </ul>
              </>
            )
          )}
        </div>
      </section>
      {notice && (
        <div className="settings-toast settings-toast-success" role="status">
          <CheckCircle2 size={18} aria-hidden="true" />
          {notice}
        </div>
      )}
      {requiresMFA && <MFARequiredState newTab />}
      {Boolean(error) && !requiresMFA && (
        <div className="settings-toast settings-toast-error" role="alert">
          {error instanceof Error
            ? localize(error.message)
            : t('organization.settingsSaveError')}
        </div>
      )}
    </>
  );
}

/**
 * The restaurant's Stripe payout account. Connecting returns to /settings;
 * a disconnected account cannot be re-onboarded here.
 */
function PayoutAccount({
  account,
  connecting,
  checking,
  disabled,
  onConnect,
  onRecheck,
}: {
  account: PaymentAccountStatus;
  connecting: boolean;
  checking: boolean;
  disabled: boolean;
  onConnect: () => void;
  onRecheck: () => void;
}) {
  const { t } = useLanguage();
  const status = account.disconnected
    ? t('organization.setupStripeDisconnected')
    : account.ready
      ? account.bank_name && account.bank_last4
        ? t('organization.setupStripeReady', {
            bank: account.bank_name,
            last4: account.bank_last4,
          })
        : t('organization.setupStripeReadyNoBank')
      : account.details_submitted
        ? t('organization.setupStripeReview')
        : account.connected
          ? t('organization.settingsPayoutConnecting')
          : t('organization.settingsPayoutNotConnected');
  const canConnect = !account.ready && !account.disconnected;
  return (
    <div className="settings-offering">
      <span className="settings-offering-name">
        {t('organization.settingsPayoutAccount')}
        <small className="settings-hours-notice">{status}</small>
        {account.ready && (
          <small className="settings-hours-notice">
            {t('organization.settingsPayoutReadyHint')}
          </small>
        )}
      </span>
      {canConnect && (
        <span className="settings-heading-actions">
          {account.connected && (
            <button
              type="button"
              className="settings-btn-secondary"
              disabled={disabled || checking || connecting}
              onClick={onRecheck}
            >
              {checking
                ? t('organization.settingsPayoutChecking')
                : t('organization.settingsPayoutRecheck')}
            </button>
          )}
          <button
            type="button"
            className="settings-btn-secondary"
            disabled={disabled || connecting || checking}
            onClick={onConnect}
          >
            {connecting
              ? t('organization.setupStripeConnecting')
              : account.connected
                ? t('organization.settingsPayoutContinue')
                : t('organization.settingsPayoutConnect')}
          </button>
        </span>
      )}
    </div>
  );
}
