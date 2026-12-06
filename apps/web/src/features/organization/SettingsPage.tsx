import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Save, Settings, Store } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { useAuth } from '../../app/AuthProvider';
import { useOrganization } from '../../app/OrganizationProvider';
import { paths } from '../../app/routes';
import { StandardPageHeader } from '../../components/ui/StandardPage';
import { posRequest } from '../../lib/pos-api';
import {
  organizationRequest,
  type Organization,
  type OrganizationInput,
} from '../../lib/organization-api';
import type { ShopSettings } from '../../lib/storefront-api';
import { AvailabilitySettings } from './AvailabilitySettings';
import { RestaurantOfferings } from './RestaurantOfferings';
import { useRestaurantSettingsSetup } from './restaurant-settings-setup';
import { Loading } from '../../components/ui/primitives';
import { StorefrontProfileSettings } from './StorefrontProfileSettings';
import './settings.css';
import '../../styles/settings-surfaces.css';

type Feedback = { error: string } | { saved: true } | null;

export function SettingsPage() {
  const tenant = useOrganization();
  const { state } = useAuth();
  return (
    <SettingsContent
      key={JSON.stringify([
        state.session?.user.id,
        tenant.context?.organization.id,
        tenant.branchID,
      ])}
    />
  );
}

function SettingsContent() {
  const { t } = useLanguage();
  const { state } = useAuth();
  const tenant = useOrganization();
  const org = tenant.context?.organization;
  const user = state.session?.user.id;
  const csrf = state.session?.csrf_token;
  const restaurantOwner =
    org?.business_type === 'RESTAURANT' &&
    tenant.context?.membership.role === 'OWNER' &&
    user &&
    csrf;
  const setup = useRestaurantSettingsSetup(
    user,
    restaurantOwner ? org.id : undefined,
  );
  const profile = setup.data?.profile;
  const savedAddress =
    profile?.organization.address?.trim() || profile?.location?.address?.trim();
  const canSave = Boolean(
    org?.id && org.code && csrf && tenant.can('organization.update'),
  );
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Partial<OrganizationInput>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const storefront = useQuery({
    queryKey: ['tenant', user, org?.id, 'storefront-settings', tenant.branchID],
    queryFn: ({ signal }) =>
      posRequest<ShopSettings | null>(org!.id, '/storefront', { signal }),
    enabled: Boolean(user && org?.id && tenant.can('storefront.manage')),
    retry: false,
  });
  const storefrontPath =
    user && storefront.data?.slug
      ? '/shop/' + encodeURIComponent(storefront.data.slug)
      : paths.shop;

  const name = draft.name ?? org?.name ?? '';
  const phone = draft.contact_phone ?? org?.contact_phone ?? '';
  const email = draft.contact_email ?? org?.contact_email ?? '';
  const address = draft.address ?? org?.address ?? '';

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || !org || saving) return;
    const body: OrganizationInput = {
      name,
      code: org.code,
      business_type: org.business_type,
      contact_phone: phone,
      contact_email: email,
      address,
    };
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await organizationRequest<Organization>(
        '/organizations/' + org.id,
        {
          method: 'PATCH',
          csrf,
          body,
        },
      );
      setDraft({
        name: updated.name,
        contact_phone: updated.contact_phone,
        contact_email: updated.contact_email,
        address: updated.address,
      });
      setFeedback({ saved: true });
      void tenant.refresh();
      if (storefront.data?.slug) {
        void queryClient.invalidateQueries({
          queryKey: ['storefront', storefront.data.slug, 'settings'],
        });
      }
    } catch (err) {
      setFeedback({ error: err instanceof Error ? err.message : '' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-page standard-settings org-settings">
      <StandardPageHeader
        icon={<Settings size={26} />}
        title={t('organization.settingsTitle')}
        description={t('organization.settingsDescription')}
        actions={
          <div className="settings-heading-actions">
            <Link
              to={storefrontPath}
              className="settings-btn-secondary"
              target="_blank"
              rel="noreferrer"
            >
              <Store size={17} aria-hidden="true" />
              {t('organization.settingsStorefront')}
            </Link>
            {canSave && (
              <button
                type="submit"
                form="settings-form"
                className="settings-btn-primary"
                disabled={saving}
              >
                <Save size={17} aria-hidden="true" />
                {saving
                  ? t('organization.settingsSaving')
                  : t('organization.settingsSave')}
              </button>
            )}
          </div>
        }
      />
      <SaveFeedback
        feedback={feedback}
        success={t('organization.settingsSaved')}
      />
      <div className="settings-column">
        <section className="settings-card" aria-labelledby="store-info-title">
          <header className="settings-card-header">
            <div className="settings-card-icon" aria-hidden="true">
              <Store size={20} />
            </div>
            <div>
              <h2 id="store-info-title" className="settings-card-title">
                {t('organization.settingsStoreInfo')}
              </h2>
              <p className="settings-card-subtitle">
                {t('organization.settingsStoreInfoDescription')}
              </p>
            </div>
          </header>
          <form
            id="settings-form"
            onSubmit={(event) => void saveDetails(event)}
            className="settings-card-body"
          >
            <div className="settings-field-group">
              <label className="settings-label" htmlFor="store-name">
                {t('organization.settingsRestaurantName')}{' '}
                <span className="settings-required">*</span>
              </label>
              <input
                id="store-name"
                type="text"
                required
                maxLength={200}
                className="settings-input"
                value={name}
                readOnly={!canSave || saving}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </div>
            <div className="settings-form-row">
              <div className="settings-field-group">
                <label className="settings-label" htmlFor="store-phone">
                  {t('organization.settingsPhone')}
                </label>
                <input
                  id="store-phone"
                  type="tel"
                  maxLength={30}
                  className="settings-input"
                  value={phone}
                  readOnly={!canSave || saving}
                  onChange={(event) =>
                    setDraft({ ...draft, contact_phone: event.target.value })
                  }
                />
              </div>
              <div className="settings-field-group">
                <label className="settings-label" htmlFor="store-email">
                  {t('organization.settingsEmail')}
                </label>
                <input
                  id="store-email"
                  type="email"
                  className="settings-input"
                  value={email}
                  readOnly={!canSave || saving}
                  onChange={(event) =>
                    setDraft({ ...draft, contact_email: event.target.value })
                  }
                />
              </div>
            </div>
            {org?.business_type !== 'RESTAURANT' && (
              <div className="settings-field-group">
                <label className="settings-label" htmlFor="store-address">
                  {t('organization.settingsAddress')}
                </label>
                <textarea
                  id="store-address"
                  rows={2}
                  maxLength={1000}
                  className="settings-textarea"
                  value={address}
                  readOnly={!canSave || saving}
                  onChange={(event) =>
                    setDraft({ ...draft, address: event.target.value })
                  }
                />
              </div>
            )}
            {restaurantOwner && (
              <div className="settings-field-group">
                <h3 className="settings-label">
                  {t('organization.settingsAddress')}
                </h3>
                {setup.isPending ? (
                  <Loading>{t('organization.setupLoading')}</Loading>
                ) : setup.error && !setup.data ? (
                  <p>{t('organization.settingsSetupAddressUnavailable')}</p>
                ) : (
                  <p className="settings-saved-address">
                    {savedAddress ||
                      t('organization.settingsSetupAddressEmpty')}
                  </p>
                )}
              </div>
            )}
          </form>
          {org && csrf && tenant.can('storefront.manage') && (
            <StorefrontProfileSettings
              organization={org.id}
              csrf={csrf}
              storefront={storefront}
            />
          )}
        </section>
        {restaurantOwner && (
          <RestaurantOfferings user={user} organization={org.id} csrf={csrf}>
            <AvailabilitySettings
              user={user}
              organization={org.id}
              csrf={csrf}
            />
          </RestaurantOfferings>
        )}
      </div>
    </div>
  );
}

function SaveFeedback({
  feedback,
  success,
}: {
  feedback: Feedback;
  success: string;
}) {
  const { t, localize } = useLanguage();
  if (!feedback) return null;
  if ('error' in feedback) {
    return (
      <div className="settings-toast settings-toast-error" role="alert">
        {feedback.error
          ? localize(feedback.error)
          : t('organization.settingsSaveError')}
      </div>
    );
  }
  return (
    <div className="settings-toast settings-toast-success" role="status">
      <CheckCircle2 size={18} aria-hidden="true" />
      {success}
    </div>
  );
}
