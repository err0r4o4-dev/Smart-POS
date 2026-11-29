import { useRef, type KeyboardEvent } from 'react';
import { Clock, Phone, Star, Store, Truck, Utensils } from 'lucide-react';
import { foodCategory } from './food-categories';
import { useLanguage } from '../../app/language';
import { moneyText } from '../../lib/pos-api';
import type { ShopSettings } from '../../lib/storefront-api';
import { ShopCoverImage } from './ShopCoverImage';
import { hasValidRating, shopCoverImage } from './shop-art';
import {
  STOREFRONT_PROFILES,
  enrichDirectoryEntry,
  enrichShopSettings,
} from './storefront-profiles';
import { useShopDirectory } from './useShopDirectory';

export type StoreTab = 'menu' | 'info' | 'reviews';
const tabs: StoreTab[] = ['menu', 'info', 'reviews'];
const tabLabels = {
  menu: 'storefront.customer.storeMenuTab',
  info: 'storefront.customer.storeInfoTab',
  reviews: 'storefront.customer.storeReviewsTab',
} as const;

/** The public directory entry carries the business type and verified rating. */
function useDirectoryEntry(slug?: string) {
  const directory = useShopDirectory(slug !== undefined);
  if (slug === undefined) return undefined;
  // The hero must survive a missing or malformed directory response.
  const entry = Array.isArray(directory.data)
    ? directory.data.find((item) => item?.slug === slug)
    : undefined;
  if (entry) return enrichDirectoryEntry(entry);
  const profile = STOREFRONT_PROFILES[slug];
  return profile
    ? {
        slug,
        name: slug,
        accepting_orders: false,
        category_codes: [...profile.category_codes],
        average_rating: profile.average_rating,
        review_count: profile.review_count,
        cover_image_url: profile.cover_image_url,
      }
    : undefined;
}

export function StoreHero(
  props:
    | { store: ShopSettings; slug: string }
    | {
        table: {
          name: string;
          label: string;
          tableName?: string;
          cover_image_url?: string;
        };
      },
) {
  const { t, language } = useLanguage();
  const slug = 'slug' in props ? props.slug : undefined;
  const store =
    'store' in props ? enrichShopSettings(props.slug, props.store) : undefined;
  const table = 'table' in props ? props.table : undefined;
  const entry = useDirectoryEntry(slug);
  const cover = shopCoverImage(store?.category_codes ?? entry?.category_codes);

  return (
    <section
      className="customer-store-hero"
      aria-labelledby="customer-store-name"
    >
      <div className="customer-store-cover" data-store-slug={slug}>
        <ShopCoverImage
          cover={
            table?.cover_image_url ??
            store?.cover_image_url ??
            entry?.cover_image_url
          }
          fallback={cover}
        />
      </div>
      <div className="customer-store-identity">
        <span className="customer-store-logo" aria-hidden="true">
          <Store size={34} strokeWidth={1.6} />
        </span>
        <div className="customer-store-copy">
          <h1 id="customer-store-name" tabIndex={table ? -1 : undefined}>
            {table?.name ?? store?.name}
          </h1>
          {table?.tableName && <p>{table.tableName}</p>}
          {store?.description && <p>{store.description}</p>}
          <div className="customer-store-meta">
            {entry && hasValidRating(entry) && (
              <span className="customer-shop-rating">
                <Star size={15} aria-hidden="true" fill="currentColor" />
                <strong>{entry.average_rating.toFixed(1)}</strong>
                <span>
                  {t('landing.reviewCount', {
                    count: entry.review_count.toLocaleString(language),
                  })}
                </span>
              </span>
            )}
            {table ? (
              <span className="customer-store-status">{table.label}</span>
            ) : (
              store && (
                <span
                  className={
                    store.accepting_orders
                      ? 'customer-store-status is-open'
                      : 'customer-store-status'
                  }
                >
                  <span className="customer-status-dot" aria-hidden="true" />
                  {store.accepting_orders
                    ? t('storefront.acceptingOrders')
                    : t('storefront.notAcceptingOrders')}
                </span>
              )
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function StoreTabs({
  active,
  onChange,
  menuOnly = false,
}: {
  active: StoreTab;
  onChange: (tab: StoreTab) => void;
  menuOnly?: boolean;
}) {
  const { t } = useLanguage();
  const refs = useRef<Partial<Record<StoreTab, HTMLButtonElement | null>>>({});

  const available = menuOnly ? tabs.slice(0, 1) : tabs;
  const move = (event: KeyboardEvent<HTMLButtonElement>, tab: StoreTab) => {
    const offset =
      event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const index =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? available.length - 1
          : offset
            ? (available.indexOf(tab) + offset + available.length) %
              available.length
            : -1;
    if (index < 0) return;
    event.preventDefault();
    onChange(available[index]);
    refs.current[available[index]]?.focus();
  };

  return (
    <div
      className="customer-store-tabs"
      role="tablist"
      aria-label={t('storefront.customer.storeTabs')}
    >
      {available.map((tab) => (
        <button
          key={tab}
          ref={(element) => {
            refs.current[tab] = element;
          }}
          id={`store-tab-${tab}`}
          type="button"
          role="tab"
          aria-selected={active === tab}
          aria-controls={`store-panel-${tab}`}
          tabIndex={active === tab ? 0 : -1}
          onClick={() => onChange(tab)}
          onKeyDown={(event) => move(event, tab)}
        >
          {t(tabLabels[tab])}
        </button>
      ))}
    </div>
  );
}

export function StoreInfoPanel({ store: rawStore }: { store: ShopSettings }) {
  const { t, language } = useLanguage();
  const store = enrichShopSettings(rawStore.slug, rawStore);
  const missing = t('storefront.customer.storeNoInfo');
  const categories = (store.category_codes ?? []).flatMap((code) => {
    const category = foodCategory(code);
    return category ? [t(category.label)] : [];
  });
  const hours = store.opening_hours;
  const open24Hours = !hours && STOREFRONT_PROFILES[store.slug]?.open24Hours;
  const day =
    hours &&
    Number.isInteger(hours.closed_weekday) &&
    hours.closed_weekday >= 0 &&
    hours.closed_weekday <= 6
      ? new Intl.DateTimeFormat(language === 'th' ? 'th-TH' : 'en-GB', {
          weekday: 'long',
          timeZone: 'UTC',
        }).format(new Date(Date.UTC(2026, 0, 4 + hours.closed_weekday)))
      : undefined;
  return (
    <section
      id="store-panel-info"
      role="tabpanel"
      aria-labelledby="store-tab-info"
      className="customer-store-panel"
    >
      <dl className="customer-store-facts">
        {categories.length > 0 && (
          <div>
            <dt>
              <Utensils size={16} aria-hidden="true" />
              {t('storefront.customer.foodCategories')}
            </dt>
            <dd>{categories.join(', ')}</dd>
          </div>
        )}
        {(open24Hours || (hours && day)) && (
          <div>
            <dt>
              <Clock size={16} aria-hidden="true" />
              {t('storefront.customer.storeOpeningHours')}
            </dt>
            <dd>
              {hours && day ? (
                <>
                  <span>
                    {t('storefront.customer.storeLocalHours', {
                      opens: hours.opens,
                      closes: hours.closes,
                    })}
                  </span>
                  <span>
                    {t('storefront.customer.storeWeeklyClosure', { day })}
                  </span>
                </>
              ) : (
                <span>{t('storefront.customer.storeOpen24Hours')}</span>
              )}
            </dd>
          </div>
        )}
        <div>
          <dt>
            <Phone size={16} aria-hidden="true" />
            {t('storefront.customer.storePhone')}
          </dt>
          <dd>{store.contact_phone || missing}</dd>
        </div>
        <div>
          <dt>
            <Clock size={16} aria-hidden="true" />
            {t('storefront.customer.storePickup')}
          </dt>
          <dd>{store.pickup_instructions || missing}</dd>
        </div>
        <div>
          <dt>
            <Truck size={16} aria-hidden="true" />
            {t('storefront.customer.storeDelivery')}
          </dt>
          <dd>
            {store.delivery_enabled ? (
              <>
                <span>{t('storefront.customer.storeDeliveryOn')}</span>
                {store.shipping_fee && (
                  <span>
                    {t('storefront.customer.storeShippingFee', {
                      amount: moneyText(store.shipping_fee),
                    })}
                  </span>
                )}
              </>
            ) : (
              t('storefront.customer.storeDeliveryOff')
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}

export function StoreReviewsPanel({ slug }: { slug: string }) {
  const { t, language } = useLanguage();
  const entry = useDirectoryEntry(slug);
  return (
    <section
      id="store-panel-reviews"
      role="tabpanel"
      aria-labelledby="store-tab-reviews"
      className="customer-store-panel"
    >
      {entry && hasValidRating(entry) ? (
        <p className="customer-review-summary">
          <Star size={22} aria-hidden="true" fill="currentColor" />
          {t('storefront.customer.storeRatingSummary', {
            average: entry.average_rating.toFixed(1),
            count: entry.review_count.toLocaleString(language),
          })}
        </p>
      ) : entry?.average_rating === null && entry.review_count === 0 ? (
        <p className="customer-review-summary">
          {t('storefront.customer.storeNoReviews')}
        </p>
      ) : null}
      <p className="customer-review-note">
        {t('storefront.customer.storeReviewsNote')}
      </p>
    </section>
  );
}
