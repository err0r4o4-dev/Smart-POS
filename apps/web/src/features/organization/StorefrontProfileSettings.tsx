import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Utensils } from 'lucide-react';
import {
  useMutation,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useLanguage } from '../../app/language';
import { ErrorState, Loading } from '../../components/ui/primitives';
import { ApiError } from '../../lib/api';
import { posRequest } from '../../lib/pos-api';
import type { ShopSettings } from '../../lib/storefront-api';
import { foodCategories } from '../storefront/food-categories';
import { MFARequiredState } from './MFARequiredState';

export function StorefrontProfileSettings({
  organization,
  csrf,
  storefront,
}: {
  organization: string;
  csrf: string;
  storefront: UseQueryResult<ShopSettings | null>;
}) {
  const { t, localize } = useLanguage();
  const client = useQueryClient();
  const dropdown = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !dropdown.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);
  const [draft, setDraft] = useState<{
    base: ShopSettings;
    description: string;
    categories: string[];
  }>();
  const save = useMutation({
    mutationFn: (input: NonNullable<typeof draft>) => {
      const { base, description, categories } = input;
      return posRequest<ShopSettings>(organization, '/storefront', {
        method: 'PUT',
        csrf,
        body: {
          name: base.name,
          description,
          category_codes: categories,
          contact_phone: base.contact_phone,
          pickup_instructions: base.pickup_instructions,
          delivery_enabled: base.delivery_enabled,
          shipping_fee: base.shipping_fee,
          terminal_id: base.terminal_id ?? '',
          online_terminal_id: base.online_terminal_id ?? '',
          published: base.published,
          accepting_orders: base.accepting_orders,
          revision: base.revision,
        },
      });
    },
  });
  if (storefront.isPending)
    return <Loading>{t('storefront.loadingSettings')}</Loading>;
  if (storefront.error && !storefront.data) {
    return (
      <ErrorState
        message={localize(storefront.error.message)}
        retry={() => void storefront.refetch()}
      />
    );
  }
  const base = draft?.base ?? storefront.data;
  if (!base || typeof base.name !== 'string') return null;
  const description = draft?.description ?? base.description ?? '';
  const categories = draft?.categories ?? base.category_codes ?? [];
  const conflict = save.error instanceof ApiError && save.error.status === 409;
  const requiresMFA =
    save.error instanceof ApiError && save.error.code === 'MFA_REQUIRED';
  async function reload() {
    const result = await storefront.refetch();
    if (!result.isSuccess || !result.data) return;
    setDraft((current) =>
      current && result.data ? { ...current, base: result.data } : current,
    );
    save.reset();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || save.isPending || conflict) return;
    save.mutate(draft, {
      onSuccess: (saved) => {
        setDraft(undefined);
        void storefront.refetch();
        void client.invalidateQueries({ queryKey: ['storefront-directory'] });
        void client.invalidateQueries({
          queryKey: ['storefront', saved.slug, 'settings'],
        });
      },
    });
  }
  return (
    <form
      className="settings-card-body storefront-profile-form"
      onSubmit={submit}
    >
      <label className="settings-field-group">
        {t('organization.settingsPublicDescription')}
        <textarea
          className="settings-textarea"
          rows={3}
          maxLength={1000}
          value={description}
          disabled={save.isPending}
          onChange={(event) =>
            setDraft({ base, description: event.target.value, categories })
          }
        />
      </label>
      <div className="settings-field-group">
        <span className="settings-label">
          {t('storefront.customer.foodCategories')}
        </span>
        <div
          className="settings-category-dropdown"
          ref={dropdown}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setOpen(false);
          }}
          onKeyDown={(event) => {
            if (open && event.key === 'Escape') {
              event.preventDefault();
              trigger.current?.focus();
              setOpen(false);
            }
          }}
        >
          <button
            type="button"
            ref={trigger}
            className="settings-input settings-category-trigger"
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={`${t('organization.setupFoodCategoriesPlaceholder')}${categories.length ? ` (${categories.length})` : ''}`}
            disabled={save.isPending}
            onClick={() => setOpen(!open)}
          >
            <Utensils size={16} aria-hidden="true" />
            <span>{t('organization.setupFoodCategoriesPlaceholder')}</span>
            {categories.length > 0 && (
              <span className="settings-category-count">
                ({categories.length})
              </span>
            )}
            <ChevronDown
              size={16}
              className="settings-category-chevron"
              aria-hidden="true"
            />
          </button>
          <fieldset
            id={panelId}
            hidden={!open}
            className="settings-category-options"
            disabled={save.isPending}
          >
            <legend>{t('storefront.customer.foodCategories')}</legend>
            {foodCategories.map(({ code, label }) => (
              <label key={code}>
                <input
                  type="checkbox"
                  checked={categories.includes(code)}
                  disabled={
                    !categories.includes(code) && categories.length >= 8
                  }
                  onChange={(event) =>
                    setDraft({
                      base,
                      description,
                      categories: event.target.checked
                        ? [...categories, code]
                        : categories.filter((item) => item !== code),
                    })
                  }
                />
                {t(label)}
              </label>
            ))}
          </fieldset>
        </div>
        {categories.length > 0 && (
          <ul
            className="settings-category-tags"
            aria-label={t('storefront.customer.foodCategories')}
          >
            {foodCategories
              .filter(({ code }) => categories.includes(code))
              .map(({ code, label }) => (
                <li key={code}>{t(label)}</li>
              ))}
          </ul>
        )}
      </div>
      <button
        type="submit"
        className="settings-btn-primary"
        disabled={!draft || save.isPending || storefront.isFetching || conflict}
      >
        {t(
          save.isPending
            ? 'organization.settingsSaving'
            : 'organization.settingsSaveStorefrontProfile',
        )}
      </button>
      {save.isSuccess && !draft && (
        <p role="status">{t('organization.settingsSaved')}</p>
      )}
      {requiresMFA && <MFARequiredState newTab />}
      {save.error && !requiresMFA && (
        <p role="alert">{localize(save.error.message)}</p>
      )}
      {conflict && (
        <button
          type="button"
          className="settings-btn-secondary"
          disabled={storefront.isFetching}
          onClick={() => void reload()}
        >
          {t('restaurant.availabilityReload')}
        </button>
      )}
    </form>
  );
}
