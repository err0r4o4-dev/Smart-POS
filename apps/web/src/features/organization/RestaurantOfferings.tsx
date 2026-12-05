import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CreditCard, Lock } from 'lucide-react';
import { useLanguage } from '../../app/language';
import type { TranslationKey } from '../../i18n';
import { ErrorState, Loading } from '../../components/ui/primitives';
import { ApiError } from '../../lib/api';
import { MFARequiredState } from './MFARequiredState';
import { SetupLocationPicker } from './SetupLocationPicker';
import {
  addRestaurantPayments,
  addRestaurantServices,
  getSetup,
  saveRestaurantProfile,
  type SetupLocation,
  type SetupState,
} from './setup-api';

type ServiceKey = 'dine_in' | 'takeaway' | 'pickup' | 'delivery';
type PaymentKey = 'cash' | 'bank_transfer' | 'promptpay';

const services: Array<[ServiceKey, TranslationKey]> = [
  ['dine_in', 'organization.setupDineIn'],
  ['takeaway', 'organization.setupTakeaway'],
  ['pickup', 'organization.setupPickup'],
  ['delivery', 'organization.setupDelivery'],
];
const payments: Array<[PaymentKey, TranslationKey]> = [
  ['cash', 'organization.setupCash'],
  ['bank_transfer', 'organization.setupTransfer'],
  ['promptpay', 'organization.settingsPromptPay'],
];

/**
 * Post-launch services, payment methods and confirmed location. Services and
 * methods are add-only: anything already on is shown locked.
 */
export function RestaurantOfferings({
  user,
  organization,
  csrf,
}: {
  user: string;
  organization: string;
  csrf: string;
}) {
  const { t, localize } = useLanguage();
  const client = useQueryClient();
  const key = ['tenant', user, organization, 'restaurant-setup', 'offerings'];
  const setup = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      getSetup({ organizationID: organization, branchID: '' }, signal),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<unknown>();
  const [notice, setNotice] = useState('');
  const [location, setLocation] = useState<SetupLocation>();

  const state = setup.data;
  const modes = state?.services?.service_modes;
  const methods = state?.payments;
  const editable = Boolean(state?.complete && state.revision && csrf);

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
      client.setQueryData(key, next);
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

  const profile = state?.profile?.organization;
  const currentLocation = location ?? state?.profile?.location;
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
      {state?.complete && profile && (
        <section className="settings-card" aria-labelledby="location-title">
          <header className="settings-card-header">
            <div>
              <h2 id="location-title" className="settings-card-title">
                {t('organization.settingsLocationTitle')}
              </h2>
              <p className="settings-card-subtitle">
                {t('organization.settingsLocationHelp')}
              </p>
            </div>
          </header>
          <div className="settings-card-body">
            <SetupLocationPicker
              value={currentLocation}
              onChange={setLocation}
            />
            <button
              type="button"
              className="settings-btn-primary"
              disabled={!editable || Boolean(busy) || !location?.confirmed}
              onClick={() =>
                location?.confirmed &&
                void run(t('organization.settingsLocationSaved'), (revision) =>
                  saveRestaurantProfile(
                    organization,
                    {
                      revision,
                      name: profile.name,
                      contact_email: profile.contact_email,
                      contact_phone: profile.contact_phone,
                      address: location.address,
                      location,
                    },
                    csrf,
                  ),
                ).then(() => setLocation(undefined))
              }
            >
              {t('organization.settingsSaveLocation')}
            </button>
          </div>
        </section>
      )}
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
