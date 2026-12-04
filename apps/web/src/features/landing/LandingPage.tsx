import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ChartLine,
  ClipboardList,
  Flame,
  MapPin,
  Monitor,
  QrCode,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { Loading } from '../../components/ui/primitives';
import { useLanguage } from '../../app/language';
import { useAuth } from '../../app/AuthProvider';
import { paths } from '../../app/routes';
import { useStoreStatus } from '../../app/useStoreStatus';
import type { TranslationKey } from '../../i18n';
import type { ShopDirectoryEntry } from '../../lib/storefront-api';
import {
  recordCategoryInterest,
  recordPopularSuggestionClick,
  recordSearchInterest,
  recordStoreFavoriteToggle,
  useInterestScope,
  usePopularSuggestions,
} from '../storefront/customer-interests';
import { foodCategories } from '../storefront/food-categories';
import { ShopError } from '../storefront/shop-feedback';
import { useShopFavorites } from '../storefront/shop-favorites';
import {
  useMyShopDirectory,
  useShopDirectory,
} from '../storefront/useShopDirectory';
import { VeloAssistantChat } from '../storefront/VeloAssistantChat';
import { LandingFooter } from './LandingFooter';
import { LandingHeader } from './LandingHeader';
import { authLink, clearGoogleReturn } from '../auth/auth-destination';
import { LandingShopCard } from './LandingShopCard';
import './landing.css';

const referenceArt = '/images/home/reference';

const steps: {
  title: TranslationKey;
  description: TranslationKey;
  icon: LucideIcon;
}[] = [
  {
    title: 'landing.stepFind',
    description: 'landing.stepFindDescription',
    icon: Search,
  },
  {
    title: 'landing.stepOrder',
    description: 'landing.stepOrderDescription',
    icon: ShoppingBag,
  },
  {
    title: 'landing.stepReceive',
    description: 'landing.stepReceiveDescription',
    icon: UtensilsCrossed,
  },
];

const merchantFeatures: { label: TranslationKey; icon: LucideIcon }[] = [
  { label: 'landing.merchantPos', icon: Monitor },
  { label: 'landing.merchantOrders', icon: ClipboardList },
  { label: 'landing.merchantQr', icon: QrCode },
  { label: 'landing.merchantReports', icon: ChartLine },
];

function shopSearch(query: string) {
  return `${paths.shop}?q=${encodeURIComponent(query)}`;
}

export function LandingPage() {
  const { t } = useLanguage();
  const { state } = useAuth();
  const scope = useInterestScope();
  const isAuthenticated = state.status === 'authenticated';
  const publicDirectory = useShopDirectory(!isAuthenticated);
  const navigate = useNavigate();
  const [query, setQuery] = useState('');

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = query.trim();
    if (value) recordSearchInterest(value, { scope });
    void navigate(value ? shopSearch(value) : paths.shop);
  }

  return (
    <div className="landing-page">
      <a className="skip-link" href="#landing-main">
        {t('landing.skipToContent')}
      </a>
      <LandingHeader />
      <main id="landing-main" tabIndex={-1}>
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-hero-art" aria-hidden="true">
            <img
              src={`${referenceArt}/hero-meal.webp`}
              alt=""
              width="807"
              height="238"
              fetchPriority="high"
            />
          </div>
          <div className="landing-container landing-hero-inner">
            <div className="landing-hero-copy">
              <h1 id="landing-title">
                {t('landing.heroTitleLead')}
                <span className="landing-title-accent">
                  {t('landing.heroTitleAccent')}
                </span>
              </h1>
              <p className="landing-hero-description">
                {t('landing.heroDescription')}
              </p>
              <form
                className="landing-search"
                role="search"
                onSubmit={submitSearch}
              >
                <Search size={20} aria-hidden="true" />
                <input
                  type="search"
                  aria-label={t('landing.searchLabel')}
                  placeholder={t('landing.searchPlaceholder')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <button className="button" type="submit">
                  {t('landing.search')}
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
              </form>
              <LandingPopular shops={publicDirectory.data} scope={scope} />
            </div>
          </div>
        </section>

        <section
          className="landing-section"
          aria-labelledby="landing-categories"
        >
          <div className="landing-container">
            <SectionHeading
              id="landing-categories"
              title={t('landing.categoriesTitle')}
              action={{ to: paths.shop, label: t('landing.viewAllShops') }}
            />
            <ul
              className="landing-categories"
              aria-label={t('landing.categoriesList')}
            >
              {foodCategories.map(({ code, label }) => (
                <li key={label}>
                  <Link
                    className="landing-category"
                    to={`${paths.shop}?category=${code}`}
                    onClick={() => recordCategoryInterest(code, { scope })}
                  >
                    <img
                      src={`${referenceArt}/category-${code}.webp`}
                      alt=""
                      loading="lazy"
                    />
                    {t(label)}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <RecommendedShops />

        <section className="landing-section" aria-labelledby="landing-steps">
          <div className="landing-container">
            <div className="landing-steps">
              <div className="landing-steps-intro">
                <h2 id="landing-steps">{t('landing.stepsTitle')}</h2>
                <p>{t('landing.stepsDescription')}</p>
              </div>
              <ol aria-label={t('landing.stepsAria')}>
                {steps.map(({ title, description, icon: Icon }, index) => (
                  <li key={title}>
                    <span className="landing-step-icon">
                      <Icon size={22} aria-hidden="true" />
                    </span>
                    <span className="landing-step-copy">
                      <strong>
                        <span className="landing-step-number">{index + 1}</span>
                        {t(title)}
                      </strong>
                      <span>{t(description)}</span>
                    </span>
                    {index < steps.length - 1 && (
                      <ArrowRight
                        className="landing-step-arrow"
                        size={16}
                        aria-hidden="true"
                      />
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        <section
          id="for-merchants"
          className="landing-section landing-merchant-section"
          aria-labelledby="landing-merchant"
          tabIndex={-1}
        >
          <div className="landing-container">
            <div className="landing-merchant">
              <img
                className="landing-merchant-art"
                src={`${referenceArt}/merchant-terminal.webp`}
                alt=""
                width="116"
                height="83"
                loading="lazy"
              />
              <div className="landing-merchant-copy">
                <h2 id="landing-merchant">{t('landing.merchantTitle')}</h2>
                <p>{t('landing.merchantDescription')}</p>
              </div>
              <ul
                className="landing-merchant-features"
                aria-label={t('landing.merchantFeatures')}
              >
                {merchantFeatures.map(({ label, icon: Icon }) => (
                  <li key={label}>
                    <Icon size={26} strokeWidth={1.6} aria-hidden="true" />
                    {t(label)}
                  </li>
                ))}
              </ul>
              <MerchantActions />
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
      <VeloAssistantChat />
    </div>
  );
}

function MerchantActions() {
  const { t } = useLanguage();
  const { state, refresh } = useAuth();
  const user = state.session?.user;
  const stores = useStoreStatus(user?.email_verified ? user.id : undefined);
  const checking =
    state.status === 'loading' || (user?.email_verified && stores.isPending);
  const target =
    state.status === 'anonymous'
      ? paths.setup
      : user?.email_verified === false
        ? authLink(paths.verifyEmail, paths.setup)
        : stores.data?.hasStore
          ? paths.workspace
          : stores.data?.canCreate
            ? paths.setup
            : null;

  return (
    <div className="landing-merchant-actions">
      {checking ? (
        <button
          className="button landing-merchant-action"
          type="button"
          disabled
        >
          {t('landing.checking')}
        </button>
      ) : state.status === 'error' || stores.isError ? (
        <>
          <span role="alert">{t('landing.merchantCheckFailed')}</span>
          <button
            className="button button-secondary"
            type="button"
            disabled={stores.isFetching}
            onClick={() =>
              void (state.status === 'error' ? refresh() : stores.refetch())
            }
          >
            {t('common.retry')}
          </button>
        </>
      ) : target ? (
        <>
          <Link
            className="button landing-merchant-action"
            to={target}
            onClick={clearGoogleReturn}
          >
            {t(
              target === paths.workspace
                ? 'auth.manageStore'
                : 'landing.merchantSignUp',
            )}
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
          {state.status === 'anonymous' && (
            <Link className="button button-secondary" to={paths.login}>
              {t('auth.signIn')}
            </Link>
          )}
        </>
      ) : (
        <span>{t('landing.merchantCreationDisabled')}</span>
      )}
    </div>
  );
}

function SectionHeading({
  id,
  icon: Icon,
  title,
  description,
  action,
  children,
}: {
  id: string;
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: { to: string; label: string };
  children?: ReactNode;
}) {
  return (
    <div className="landing-section-heading">
      <div className="landing-section-lead">
        <h2 id={id} tabIndex={-1}>
          {Icon && (
            <span className="landing-section-icon">
              <Icon size={18} aria-hidden="true" />
            </span>
          )}
          {title}
        </h2>
        {description && <p>{description}</p>}
      </div>
      {(children || action) && (
        <div className="landing-section-actions">
          {children}
          {action && (
            <Link className="landing-more-link" to={action.to}>
              {action.label}
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

function LandingPopular({
  shops,
  scope,
}: {
  shops?: ShopDirectoryEntry[];
  scope: string;
}) {
  const { t, language } = useLanguage();
  const { personalized, items } = usePopularSuggestions(language, shops);
  const Icon = personalized ? Sparkles : Flame;

  return (
    <div className="landing-popular">
      <span>
        <Icon size={15} aria-hidden="true" />
        {t(
          personalized
            ? 'landing.interestedSuggestions'
            : 'landing.trySearching',
        )}
      </span>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <Link
              to={item.to}
              onClick={() => recordPopularSuggestionClick(item, scope)}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RecommendedShops() {
  const { t } = useLanguage();
  const { state } = useAuth();
  const scope = useInterestScope();
  const isAuthenticated = state.status === 'authenticated';
  const userID = isAuthenticated ? state.session?.user.id : undefined;
  const sectionTitle = t(
    isAuthenticated ? 'landing.myStoresTitle' : 'landing.nearbyTitle',
  );
  const publicDirectory = useShopDirectory(!isAuthenticated);
  const myDirectory = useMyShopDirectory(userID);
  const directory = isAuthenticated ? myDirectory : publicDirectory;
  // Directory favorites have a separate key from the product favorites of any shop.
  const saved = useShopFavorites(':directory');
  const sorted = [...(directory.data ?? [])].sort(
    (a, b) => Number(b.accepting_orders) - Number(a.accepting_orders),
  );
  const shops = isAuthenticated ? sorted : sorted.slice(0, 4);

  return (
    <section
      className="landing-section landing-discovery-section landing-recommended-section"
      aria-labelledby="landing-shops"
    >
      <div className="landing-container">
        <SectionHeading
          id="landing-shops"
          icon={isAuthenticated ? Star : MapPin}
          title={sectionTitle}
          action={{ to: paths.shop, label: t('landing.viewAllShops') }}
        ></SectionHeading>
        {directory.isPending && (
          <Loading>{t('storefront.loadingStorefronts')}</Loading>
        )}
        {directory.isError && (
          <ShopError
            error={directory.error}
            retry={() => void directory.refetch()}
          />
        )}
        {directory.isSuccess && (
          <div aria-live="polite">
            {shops.length === 0 ? (
              <p className="landing-shop-empty" role="status">
                {t(
                  isAuthenticated
                    ? 'landing.noMyStoresYet'
                    : 'storefront.noPublishedStoresYet',
                )}
              </p>
            ) : (
              <ul className="landing-shops" aria-label={sectionTitle}>
                {shops.map((shop) => (
                  <li key={shop.slug}>
                    <LandingShopCard
                      shop={shop}
                      favorite={saved.isFavorite(shop.slug)}
                      onToggleFavorite={() => {
                        const nowFavorite = saved.toggle(shop.slug);
                        recordStoreFavoriteToggle(shop, nowFavorite, scope);
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
