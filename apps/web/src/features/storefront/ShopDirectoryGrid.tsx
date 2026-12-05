import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BadgeCheck,
  Beef,
  CakeSlice,
  Check,
  ChevronLeft,
  ChevronRight,
  CookingPot,
  CupSoda,
  Egg,
  Fish,
  Heart,
  LayoutGrid,
  Salad,
  Search,
  SlidersHorizontal,
  Soup,
  Sparkles,
  Utensils,
} from 'lucide-react';
import { useLanguage } from '../../app/language';
import type { ShopDirectoryEntry } from '../../lib/storefront-api';
import { foodCategories, foodCategory } from './food-categories';
import { ShopCard } from './ShopCard';
import { LandingShopCard } from '../landing/LandingShopCard';
import {
  inferCategoriesFromText,
  recordCategoryInterest,
  recordSearchInterest,
  recordStoreFavoriteToggle,
  useInterestScope,
} from './customer-interests';
import { useShopFavorites } from './shop-favorites';
import { DiscoveryHero } from './DiscoveryHero';
import { CatalogViewToggle, type CatalogView } from './CatalogViewToggle';
import {
  ShopCategorySheet,
  ShopCategorySidebar,
} from './ShopCategoryNavigation';
import { enrichDirectoryEntries } from './storefront-profiles';

const chips = [
  { value: 'all', label: 'landing.recommended', icon: Sparkles },
  { value: 'open', label: 'landing.openNow', icon: BadgeCheck },
  { value: 'favorites', label: 'landing.favoriteShops', icon: Heart },
] as const;
type Chip = (typeof chips)[number]['value'];

const categoryIcons = {
  'made-to-order': CookingPot,
  noodles: Soup,
  isan: Beef,
  fried: Beef,
  drinks: CupSoda,
  desserts: CakeSlice,
  healthy: Salad,
  snacks: CookingPot,
  'southern-thai': CookingPot,
  'northern-thai': Soup,
  seafood: Fish,
  breakfast: Egg,
  asian: Utensils,
} satisfies Record<(typeof foodCategories)[number]['code'], typeof Utensils>;

export function ShopDirectoryGrid({
  shops,
  initialQuery = '',
  action = 'store',
  headingId,
  status,
  hero,
  directoryMode = false,
}: {
  shops: ShopDirectoryEntry[];
  initialQuery?: string;
  action?: 'store' | 'cart';
  headingId: string;
  /** Loading/error/empty slot rendered instead of results while present. */
  status?: ReactNode;
  hero?: { title: string; description: string };
  directoryMode?: boolean;
}) {
  const { t, language } = useLanguage();
  const scope = useInterestScope();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<CatalogView>('grid');
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const search = params.toString();
  const query = params.get('q') ?? initialQuery;
  const filter = params.get('filter');
  const activeFilters = useMemo(
    () => new URLSearchParams(search).getAll('filter'),
    [search],
  );
  const chip: Chip =
    filter === 'open' || filter === 'favorites' ? filter : 'all';
  const sort = params.get('sort') === 'name' ? 'name' : 'recommended';
  const selectedCategory = foodCategory(params.get('category'));
  const category = selectedCategory?.code ?? null;
  const directorySearch = search ? `?${search}` : '';

  function updateFilters(updates: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    next.delete('type');
    if (directoryMode && !('page' in updates)) next.delete('page');
    for (const [key, value] of Object.entries(updates)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true, preventScrollReset: true });
    if ('category' in updates && updates.category) {
      recordCategoryInterest(updates.category, { scope });
    }
  }

  function clearFilters() {
    updateFilters({
      ...(directoryMode ? {} : { q: initialQuery ? '' : null }),
      filter: null,
      sort: null,
      category: null,
      page: null,
    });
  }
  // Directory favorites have a separate key from the product favorites of any shop.
  const saved = useShopFavorites(':directory');
  const enrichedShops = useMemo(() => enrichDirectoryEntries(shops), [shops]);

  const visible = (() => {
    const needle = query.trim().toLocaleLowerCase();
    const inferredCategories = needle ? inferCategoriesFromText(needle) : [];
    const filtered = enrichedShops.filter(
      (shop) =>
        (!needle ||
          shop.name.toLocaleLowerCase().includes(needle) ||
          Boolean(
            inferredCategories.length &&
            shop.category_codes?.some((code) =>
              inferredCategories.includes(code),
            ),
          )) &&
        (category === null || shop.category_codes?.includes(category)) &&
        (!(directoryMode ? activeFilters.includes('open') : chip === 'open') ||
          shop.accepting_orders) &&
        (!(directoryMode
          ? activeFilters.includes('favorites')
          : chip === 'favorites') ||
          saved.isFavorite(shop.slug)) &&
        (!directoryMode ||
          !activeFilters.includes('delivery') ||
          shop.delivery_enabled === true),
    );
    if (sort === 'name')
      return [...filtered].sort((a, b) =>
        a.name.localeCompare(b.name, language),
      );
    // Stable: open stores first, then the directory order.
    return [...filtered].sort(
      (a, b) => Number(b.accepting_orders) - Number(a.accepting_orders),
    );
  })();

  const empty =
    chip === 'favorites' &&
    !query.trim() &&
    (!directoryMode || (activeFilters.length === 1 && !category))
      ? t('landing.noFavoriteShops')
      : chip === 'open' &&
          !query.trim() &&
          (!directoryMode || (activeFilters.length === 1 && !category))
        ? t('landing.noOpenShops')
        : t('storefront.noMatchingStores');

  const searchField = (
    <label className="customer-search">
      <Search size={20} aria-hidden="true" />
      <input
        type="search"
        aria-label={t('storefront.searchStores')}
        placeholder={t('storefront.customer.searchByName')}
        value={query}
        onChange={(event) =>
          updateFilters({ q: event.target.value || (initialQuery ? '' : null) })
        }
      />
    </label>
  );

  if (directoryMode) {
    function updateSearch(value: string) {
      updateFilters({ q: value || (initialQuery ? '' : null) });
    }

    const pageCount = Math.max(1, Math.ceil(visible.length / 8));
    const requestedPage = Number(params.get('page'));
    const page =
      Number.isSafeInteger(requestedPage) && requestedPage > 0
        ? Math.min(requestedPage, pageCount)
        : 1;
    const firstPage = Math.max(1, Math.min(page - 2, pageCount - 4));
    const pageNumbers = Array.from(
      { length: Math.min(pageCount, 5) },
      (_, index) => firstPage + index,
    );
    const quickFilters = [
      { value: 'open', label: 'landing.openNow' },
      { value: 'delivery', label: 'landing.deliveryAvailable' },
      { value: 'favorites', label: 'landing.favoriteShops' },
    ] as const;

    function toggleFilter(value: string) {
      const next = new URLSearchParams(params);
      next.delete('type');
      const values = activeFilters.includes(value)
        ? activeFilters.filter((item) => item !== value)
        : [...activeFilters, value];
      next.delete('filter');
      values.forEach((item) => next.append('filter', item));
      next.delete('page');
      setParams(next, { replace: true, preventScrollReset: true });
    }

    const categoryNavigation = {
      label: t('storefront.customer.foodCategories'),
      categories: [
        {
          value: '',
          label: t('storefront.customer.allCategories'),
          icon: LayoutGrid,
        },
        ...foodCategories.map(({ code, label }) => ({
          value: code,
          label: t(label),
          icon: categoryIcons[code],
        })),
      ],
      selected: category ?? '',
      onSelect: (value: string) => updateFilters({ category: value || null }),
    };
    const filters = (
      <div
        className="shop-discover-quick-filters"
        role="group"
        aria-label={t('storefront.customer.shopFilters')}
      >
        <p>{t('storefront.customer.quickFilters')}</p>
        {quickFilters.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={activeFilters.includes(value)}
            onClick={() => toggleFilter(value)}
          >
            <span className="shop-discover-check" aria-hidden="true">
              <Check size={14} />
            </span>
            <span>{t(label)}</span>
          </button>
        ))}
      </div>
    );

    return (
      <div className="landing-page customer-directory shop-discover-directory">
        <ShopCategorySidebar {...categoryNavigation}>
          {filters}
        </ShopCategorySidebar>
        <section
          className="customer-directory-results"
          aria-labelledby={headingId}
        >
          <h2
            className="sr-only"
            id={headingId}
            ref={resultsHeading}
            tabIndex={-1}
          >
            {t('storefront.publishedStores')}
          </h2>
          <div className="shop-discover-toolbar">
            <form
              className="landing-search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                const trimmed = query.trim();
                if (query !== trimmed) updateSearch(trimmed);
                if (trimmed && visible.length > 0) {
                  recordSearchInterest(trimmed, { scope });
                }
                resultsHeading.current?.focus();
              }}
            >
              <Search size={20} aria-hidden="true" />
              <input
                type="search"
                aria-label={t('storefront.searchStores')}
                placeholder={t('storefront.customer.searchByName')}
                value={query}
                onChange={(event) => updateSearch(event.target.value)}
              />
              <button className="button" type="submit">
                {t('landing.search')}
              </button>
            </form>
            <div className="shop-discover-view-controls">
              <div className="catalog-sort-wrapper">
                <SlidersHorizontal size={15} aria-hidden="true" />
                <select
                  aria-label={t('storefront.customer.sortLabel')}
                  value={sort}
                  onChange={(event) =>
                    updateFilters({
                      sort: event.target.value === 'name' ? 'name' : null,
                    })
                  }
                >
                  <option value="recommended">
                    {`${t('storefront.customer.sortLabel')}: ${t('storefront.customer.sortRecommended')}`}
                  </option>
                  <option value="name">
                    {`${t('storefront.customer.sortLabel')}: ${t('storefront.customer.sortName')}`}
                  </option>
                </select>
              </div>
              <CatalogViewToggle
                label={t('storefront.shopDisplayMode')}
                view={view}
                onChange={setView}
              />
            </div>
            <ShopCategorySheet {...categoryNavigation}>
              {filters}
            </ShopCategorySheet>
          </div>
          {status ??
            (visible.length ? (
              <>
                <ul
                  className="landing-shops"
                  data-layout={view}
                  aria-label={t('storefront.publishedStores')}
                  aria-live="polite"
                  onClickCapture={(event) => {
                    const trimmed = query.trim();
                    if (
                      trimmed &&
                      event.target instanceof Element &&
                      event.target.closest('a[href]')
                    ) {
                      recordSearchInterest(trimmed, { scope });
                    }
                  }}
                >
                  {visible.slice((page - 1) * 8, page * 8).map((shop) => (
                    <li key={shop.slug}>
                      <LandingShopCard
                        shop={shop}
                        layout={view}
                        directorySearch={directorySearch}
                        statusLabel={t(
                          shop.accepting_orders
                            ? 'storefront.acceptingOrders'
                            : 'storefront.notAcceptingOrders',
                        )}
                        favorite={saved.isFavorite(shop.slug)}
                        onToggleFavorite={() => {
                          const nowFavorite = saved.toggle(shop.slug);
                          recordStoreFavoriteToggle(shop, nowFavorite, scope);
                        }}
                      />
                    </li>
                  ))}
                </ul>
                {pageCount > 1 && (
                  <nav
                    className="shop-discover-pagination"
                    aria-label={t('storefront.customer.pagination')}
                  >
                    <button
                      type="button"
                      disabled={page === 1}
                      onClick={() =>
                        updateFilters({
                          page: page === 2 ? null : String(page - 1),
                        })
                      }
                    >
                      <ChevronLeft size={16} aria-hidden="true" />
                      {t('storefront.customer.previousPage')}
                    </button>
                    {pageNumbers.map((number) => (
                      <button
                        key={number}
                        type="button"
                        aria-current={page === number ? 'page' : undefined}
                        onClick={() =>
                          updateFilters({
                            page: number === 1 ? null : String(number),
                          })
                        }
                      >
                        {number}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={page === pageCount}
                      onClick={() => updateFilters({ page: String(page + 1) })}
                    >
                      {t('storefront.customer.nextPage')}
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </nav>
                )}
              </>
            ) : (
              <div className="customer-empty">
                <p role="status">{empty}</p>
                {(category ||
                  activeFilters.length > 0 ||
                  sort !== 'recommended') && (
                  <button
                    type="button"
                    className="button"
                    onClick={clearFilters}
                  >
                    {t('storefront.customer.clearFilters')}
                  </button>
                )}
              </div>
            ))}
        </section>
      </div>
    );
  }

  return (
    <div className="customer-directory">
      {hero && (
        <DiscoveryHero {...hero} compact>
          {searchField}
        </DiscoveryHero>
      )}
      <div className="customer-directory-toolbar">
        {!hero && searchField}
        <label className="customer-sort">
          <span>{t('storefront.customer.sortLabel')}</span>
          <select
            aria-label={t('storefront.customer.sortLabel')}
            value={sort}
            onChange={(event) =>
              updateFilters({
                sort: event.target.value === 'name' ? 'name' : null,
              })
            }
          >
            <option value="recommended">
              {t('storefront.customer.sortRecommended')}
            </option>
            <option value="name">{t('storefront.customer.sortName')}</option>
          </select>
        </label>
      </div>
      <div
        className="customer-chips"
        role="group"
        aria-label={t('storefront.customer.shopFilters')}
      >
        {chips.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={chip === value}
            onClick={() =>
              updateFilters({ filter: value === 'all' ? null : value })
            }
          >
            <Icon size={15} aria-hidden="true" />
            {t(label)}
          </button>
        ))}
      </div>
      <div className="customer-directory-layout">
        <aside className="customer-type-panel">
          {hero && (
            <details className="discovery-mobile-filter">
              <summary>
                <SlidersHorizontal size={17} aria-hidden="true" />{' '}
                {t('storefront.customer.filterLabel')}
                {selectedCategory && ` · ${t(selectedCategory.label)}`}
              </summary>
              <label className="customer-sort">
                <span>{t('storefront.customer.foodCategories')}</span>
                <select
                  value={category ?? ''}
                  onChange={(event) =>
                    updateFilters({
                      category: event.target.value || null,
                    })
                  }
                >
                  <option value="">
                    {t('storefront.customer.allCategories')}
                  </option>
                  {foodCategories.map(({ code: value, label }) => (
                    <option key={value} value={value}>
                      {t(label)}
                    </option>
                  ))}
                </select>
              </label>
            </details>
          )}
          <h2 className="customer-type-heading">
            {t('storefront.customer.foodCategories')}
          </h2>
          <div
            className="customer-type-list"
            role="group"
            aria-label={t('storefront.customer.foodCategories')}
          >
            <button
              type="button"
              aria-pressed={category === null}
              onClick={() => updateFilters({ category: null })}
            >
              <LayoutGrid size={16} aria-hidden="true" />
              {t('storefront.customer.allCategories')}
            </button>
            {foodCategories.map(({ code: value, label }) => (
              <button
                key={value}
                type="button"
                aria-pressed={category === value}
                onClick={() => updateFilters({ category: value })}
              >
                {t(label)}
              </button>
            ))}
          </div>
        </aside>
        <section
          className="customer-directory-results"
          aria-labelledby={headingId}
        >
          <h2
            id={headingId}
            className={hero ? 'discovery-results-heading' : 'sr-only'}
          >
            {t('storefront.publishedStores')}
          </h2>
          {hero && !status && (
            <p className="discovery-result-count" role="status">
              {t('storefront.customer.areaListed', {
                count: visible.length.toLocaleString(language),
              })}
            </p>
          )}
          {status ??
            (visible.length > 0 ? (
              <ul
                className="customer-shop-grid"
                aria-label={t('storefront.publishedStores')}
                aria-live="polite"
                onClickCapture={(event) => {
                  const trimmed = query.trim();
                  if (
                    trimmed &&
                    event.target instanceof Element &&
                    event.target.closest('a[href]')
                  ) {
                    recordSearchInterest(trimmed, { scope });
                  }
                }}
              >
                {visible.map((shop) => (
                  <li key={shop.slug}>
                    <ShopCard
                      shop={shop}
                      action={action}
                      directorySearch={hero ? directorySearch : undefined}
                      favorite={saved.isFavorite(shop.slug)}
                      onToggleFavorite={() => {
                        const nowFavorite = saved.toggle(shop.slug);
                        recordStoreFavoriteToggle(shop, nowFavorite, scope);
                      }}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <div className="customer-empty">
                <p role="status">{empty}</p>
                {(query ||
                  category ||
                  chip !== 'all' ||
                  sort !== 'recommended') && (
                  <button
                    type="button"
                    className="button"
                    onClick={clearFilters}
                  >
                    {t('storefront.customer.clearFilters')}
                  </button>
                )}
              </div>
            ))}
        </section>
      </div>
    </div>
  );
}
