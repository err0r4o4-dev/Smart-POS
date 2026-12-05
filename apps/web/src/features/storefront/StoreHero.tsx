import { useRef, type KeyboardEvent } from 'react';
import {
  Clock,
  MessageSquare,
  Phone,
  Star,
  Store,
  Truck,
  Utensils,
} from 'lucide-react';
import { foodCategory } from './food-categories';
import { useLanguage } from '../../app/language';
import { moneyText } from '../../lib/pos-api';
import type {
  PublicStoreReview,
  ShopRatingSummary,
  ShopSettings,
} from '../../lib/storefront-api';
import { ShopCoverImage } from './ShopCoverImage';
import { hasValidRating, shopCoverImage } from './shop-art';
import { STOREFRONT_PROFILES, enrichShopSettings } from './storefront-profiles';
import { ReviewStars } from './ReviewStars';
import { StoreSampleReviews } from './StoreSampleReviews';
import './shop-reviews.css';

export type StoreTab = 'menu' | 'info' | 'reviews';
const tabs: StoreTab[] = ['menu', 'info', 'reviews'];
const tabLabels = {
  menu: 'storefront.customer.storeMenuTab',
  info: 'storefront.customer.storeInfoTab',
  reviews: 'storefront.customer.storeReviewsTab',
} as const;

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
  const summary = store?.rating_summary;
  const cover = shopCoverImage(store?.category_codes);

  return (
    <section
      className="customer-store-hero"
      aria-labelledby="customer-store-name"
    >
      <div className="customer-store-cover" data-store-slug={slug}>
        <ShopCoverImage
          cover={table?.cover_image_url ?? store?.cover_image_url}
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
            {summary && hasValidRating(summary) && (
              <span className="customer-shop-rating">
                <Star size={15} aria-hidden="true" fill="currentColor" />
                <strong>{summary.average_rating.toFixed(1)}</strong>
                <span>
                  {t('landing.reviewCount', {
                    count: summary.review_count.toLocaleString(language),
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

export function StoreReviewsPanel({
  summary,
  recentReviews = [],
  showSampleReviews,
}: {
  summary: ShopRatingSummary | undefined;
  recentReviews?: PublicStoreReview[];
  showSampleReviews: boolean;
}) {
  const { t, language } = useLanguage();
  const rating = summary && hasValidRating(summary) ? summary : undefined;
  const empty = summary?.average_rating === null && summary.review_count === 0;
  return (
    <section
      id="store-panel-reviews"
      role="tabpanel"
      aria-labelledby="store-tab-reviews"
      tabIndex={0}
      className="customer-store-panel store-reviews"
    >
      <div className="store-reviews-score">
        <h2>{t('storefront.customer.storeRatingHeading')}</h2>
        {rating ? (
          <div className="store-reviews-summary">
            <p className="store-reviews-value">
              <strong>{rating.average_rating.toFixed(1)}</strong>
              <span> / 5</span>
            </p>
            <div className="store-reviews-details">
              <ReviewStars rating={rating.average_rating} />
              <p className="store-reviews-count">
                {t('landing.reviewCount', {
                  count: rating.review_count.toLocaleString(language),
                })}
              </p>
            </div>
          </div>
        ) : (
          <p className="store-reviews-empty">
            <MessageSquare size={20} aria-hidden="true" />
            {t(
              empty
                ? 'storefront.customer.storeNoReviews'
                : 'storefront.customer.storeRatingUnavailable',
            )}
          </p>
        )}
      </div>
      {(recentReviews.length > 0 || rating) && (
        <section
          className="store-written-reviews"
          aria-labelledby="store-written-reviews-title"
        >
          <h3 id="store-written-reviews-title">
            {t('storefront.customer.storeWrittenReviews')}
          </h3>
          {recentReviews.length > 0 ? (
            <ul>
              {recentReviews.map(
                ({ rating: score, comment, created_at }, index) => (
                  <li key={`${created_at}-${index}`}>
                    <div className="store-written-review-meta">
                      <strong>
                        {t('storefront.customer.storeVerifiedReviewer')}
                      </strong>
                      <time dateTime={created_at}>
                        {new Date(created_at).toLocaleDateString(
                          language === 'th' ? 'th-TH' : 'en-GB',
                          {
                            dateStyle: 'medium',
                            timeZone: 'Asia/Bangkok',
                          },
                        )}
                      </time>
                    </div>
                    <div className="store-written-review-meta">
                      <ReviewStars rating={score} />
                      <span>
                        {t('storefront.ratingOutOfFive', { rating: score })}
                      </span>
                    </div>
                    <p>{comment}</p>
                  </li>
                ),
              )}
            </ul>
          ) : (
            <p>{t('storefront.customer.storeNoWrittenReviews')}</p>
          )}
        </section>
      )}
      {import.meta.env.DEV && showSampleReviews && <StoreSampleReviews />}
    </section>
  );
}
