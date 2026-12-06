import { useLanguage } from '../../app/language';
import { Link, useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import {
  Heart,
  Info,
  LayoutGrid,
  Minus,
  PackageOpen,
  Plus,
  Search,
  ArrowRight,
  ShoppingCart,
  UtensilsCrossed,
  SlidersHorizontal,
} from 'lucide-react';
import { MenuItemDialog } from './MenuItemDialog';
import { CatalogViewToggle, type CatalogView } from './CatalogViewToggle';
import {
  StoreHero,
  StoreInfoPanel,
  StoreReviewsPanel,
  StoreTabs,
  type StoreTab,
} from './StoreHero';
import { Button, Card, Loading, Tag } from '../../components/ui/primitives';
import { TableMenuLayout } from '../restaurant/TableMenuLayout';
import { TableOrderCart } from '../restaurant/TableOrderMenu';
import { exactDecimal, moneyText } from '../../lib/pos-api';
import { quantityText, useProductQuantity } from './use-product-quantity';
import {
  centsText,
  estimatedLine,
  readTableToken,
  storefrontRequest,
  type ShopCatalogPage,
  type ShopModifierChoice,
  type ShopProduct,
  type ShopSettings,
} from '../../lib/storefront-api';
import {
  recordMenuCategoryClick,
  recordMenuItemFavoriteToggle,
  recordMenuItemInterest,
  recordSearchInterest,
  recordStoreInterest,
  useInterestScope,
  useInterestScopeSettled,
} from './customer-interests';
import { useShopCart } from './shop-cart';
import { useShopFavorites } from './shop-favorites';
import { tableCatalogPage, type TableCatalog } from './table-catalog';
import { TableOrdersPanel } from '../restaurant/TableOrdersPanel';
import {
  readTableCart,
  readTableOrders,
  tableSessionScope,
  writeTableCart,
} from '../restaurant/table-session';
import { ShopError, ShopPagination } from './shop-feedback';
import {
  ShopCategorySheet,
  ShopCategorySidebar,
} from './ShopCategoryNavigation';
import {
  enrichShopCatalogPage,
  enrichShopSettings,
} from './storefront-profiles';
import './catalog.css';

const CATEGORY_TRANSLATIONS: Record<string, string> = {
  ขนมขบเคี้ยว: 'Snacks',
  ผลิตภัณฑ์นมและเนย: 'Dairy & Butter',
  อาหารกึ่งสำเร็จรูป: 'Instant Food',
  เครื่องดื่ม: 'Beverages',
  ข้าวจานเดียว: 'Rice Dishes',
  เมนูเส้น: 'Noodles',
  ยำและกับข้าว: 'Spicy Salads & Mains',
  เพิ่มเติม: 'Extras & Drinks',
};

const PRODUCT_TRANSLATIONS: Record<string, string> = {
  'โค้ก ออริจินัล': 'Coca-Cola Original',
  'มันฝรั่งแท้ทอดกรอบ เลย์ รสคลาสสิค': "Lay's Classic Potato Chips",
  'บะหมี่กึ่งสำเร็จรูป มาม่า รสต้มยำกุ้ง': 'Mama Instant Noodles Tom Yum Kung',
  'ชาเขียวพร้อมดื่ม อิชิตัน กรีนที รสต้นตำรับ': 'Ichitan Green Tea Original',
  'นมเปรี้ยว ดัชมิลล์ 4อิน1 รสผลไม้รวม':
    'Dutch Mill 4-in-1 Mixed Fruit Drinking Yogurt',
  'เนสกาแฟ เบลนด์ แอนด์ บรู ริช อโรมา': 'Nescafe Blend & Brew Rich Aroma',
  'โออิชิ กรีนที รสข้าวญี่ปุ่น เก็นไมฉะ': 'Oishi Green Tea Genmaicha',
  'เป๊ปซี่ กลิ่นไลม์ มะนาว ลิมิเต็ด (เลิกจำหน่าย)':
    'Pepsi Lime Limited Edition',
  'เลย์ แม็กซ์ แผ่นหยัก กลิ่นพริกปีศาจ เอกซ์ตรีม (เลิกจำหน่าย)':
    "Lay's Max Ghost Pepper Extreme",
  ข้าวกะเพราหมูสับ: 'Stir-Fried Minced Pork with Holy Basil on Rice',
  ข้าวหมูกระเทียม: 'Garlic & Pepper Pork on Rice',
  ข้าวคะน้าหมูกรอบ: 'Crispy Pork Belly with Chinese Broccoli on Rice',
  ข้าวผัดกุ้ง: 'Shrimp Fried Rice',
  ผัดซีอิ๊วหมู: 'Pad See Ew with Pork',
  ราดหน้าหมูหมัก: 'Rad Na Noodles with Marinated Pork',
  สุกี้แห้งไก่: 'Dry Thai Suki with Chicken',
  ยำวุ้นเส้นหมูสับ: 'Spicy Glass Noodle Salad with Minced Pork',
  ยำรวมทะเล: 'Spicy Mixed Seafood Salad',
  ต้มจืดเต้าหู้หมูสับ: 'Clear Soup with Egg Tofu & Minced Pork',
  ไข่ดาว: 'Thai Crispy Fried Egg',
  ชาไทยเย็น: 'Iced Thai Milk Tea',
};

function translateCategory(name: string | undefined, lang: string): string {
  if (!name) return '';
  if (lang !== 'en') return name;
  return CATEGORY_TRANSLATIONS[name.trim()] ?? name;
}

function translateProduct(name: string | undefined, lang: string): string {
  if (!name) return '';
  if (lang !== 'en') return name;
  return PRODUCT_TRANSLATIONS[name.trim()] ?? name;
}
const initialFilters = {
  category: '',
  sort: 'name',
};

export function ShopCatalog({
  slug,
  table,
}: { slug: string; table?: never } | { table: TableCatalog; slug?: never }) {
  const { t, language } = useLanguage();
  const scope = useInterestScope();
  const scopeSettled = useInterestScopeSettled();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q')?.trim() ?? '';

  // A table cart lives for this tab's visit, keyed by restaurant and table.
  const tableScope =
    table?.restaurantID && table.tableToken
      ? tableSessionScope(table.restaurantID, table.tableToken)
      : undefined;
  const cart = useShopCart(
    slug,
    table !== undefined,
    tableScope
      ? {
          read: () => readTableCart(tableScope),
          write: (items) => writeTableCart(tableScope, items),
        }
      : undefined,
  );
  const [tableOrderCount, setTableOrderCount] = useState(() =>
    tableScope ? readTableOrders(tableScope).length : 0,
  );
  const [showTableOrders, setShowTableOrders] = useState(
    () =>
      Boolean(tableScope) &&
      searchParams.get('orders') === '1' &&
      tableOrderCount > 0,
  );
  const savedFavorites = useShopFavorites(slug);
  const [tableFavorites, setTableFavorites] = useState<Set<string>>(
    () => new Set(),
  );
  const favoriteIds = table ? tableFavorites : savedFavorites.favorites;
  const [search, setSearch] = useState(initialQuery);
  const [submitted, setSubmitted] = useState(initialQuery);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState(initialFilters);
  const [view, setView] = useState<CatalogView>('grid');
  const [tab, setTab] = useState<StoreTab>('menu');
  const [selected, setSelected] = useState<ShopProduct | null>(null);
  const [showTableCart, setShowTableCart] = useState(false);
  const catalogRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(false);
  const closeTableCart = () => {
    returnFocus.current = true;
    setShowTableCart(false);
    setShowTableOrders(false);
  };
  const openTableOrders = () => {
    if (tableScope) setTableOrderCount(readTableOrders(tableScope).length);
    setShowTableCart(false);
    setShowTableOrders(true);
  };
  const tableOverlay = showTableCart || showTableOrders;
  useEffect(() => {
    if (!tableOverlay && returnFocus.current) {
      returnFocus.current = false;
      catalogRef.current?.querySelector('h1')?.focus();
    }
  }, [tableOverlay]);
  const detailOpener = useRef<HTMLButtonElement | null>(null);
  const [addResult, setAddResult] = useState<{
    productName: string;
    succeeded: boolean;
    sequence: number;
  } | null>(null);

  const tableToken = table ? null : readTableToken(searchParams.toString());

  const cartTotal = cart.items.reduce(
    (total, item) =>
      total + (estimatedLine(item.unit_price, item.quantity) ?? 0n),
    0n,
  );
  const cartItemCount = cart.items.reduce((total, item) => {
    const qty = exactDecimal(item.quantity, 3) ?? 0n;
    return total + Number(qty / 1000n || 1n);
  }, 0);
  const tableQuery = new URLSearchParams();
  for (const token of searchParams.getAll('table')) {
    tableQuery.append('table', token);
  }
  const cartPath = `/shop/${encodeURIComponent(slug ?? '')}/cart${
    tableQuery.size ? `?${tableQuery.toString()}` : ''
  }`;

  const addProduct = (
    product: ShopProduct,
    quantity: string,
    choices?: ShopModifierChoice[],
  ) => {
    const succeeded = cart.add(product, quantity, choices);
    if (succeeded) {
      recordMenuItemInterest(
        {
          productName: product.product_name,
          shopSlug: slug ?? table?.slug,
          shopName: shop.data?.name ?? table?.name,
          categoryCodes: shop.data?.category_codes,
          menuCategoryName: product.category_name,
        },
        { scope, weight: 4 },
      );
    }
    setAddResult((previous) => ({
      productName: product.product_name,
      succeeded,
      sequence: (previous?.sequence ?? 0) + 1,
    }));
    return succeeded;
  };
  const closeDetails = useCallback(() => {
    setSelected(null);
    // Return focus to the card button that opened the dialog.
    detailOpener.current?.focus();
  }, []);

  const shop = useQuery({
    queryKey: ['storefront', slug, 'settings'],
    queryFn:
      slug === undefined
        ? skipToken
        : async ({ signal }) =>
            enrichShopSettings(
              slug,
              await storefrontRequest<ShopSettings>(`/${slug}`, { signal }),
            ),
    retry: false,
  });
  const recordedVisitKey = useRef<string | null>(null);
  useEffect(() => {
    if (!scopeSettled || !slug || !shop.data) return;
    const visitKey = `${scope}:${slug}`;
    if (recordedVisitKey.current === visitKey) return;
    recordedVisitKey.current = visitKey;
    recordStoreInterest(
      {
        slug,
        name: shop.data.name,
        category_codes: shop.data.category_codes,
      },
      { scope, weight: 2.5 },
    );
  }, [scopeSettled, slug, shop.data, scope]);
  const toggleFavorite = (product: ShopProduct) => {
    if (!table) {
      const nowFavorite = savedFavorites.toggle(product.variant_id);
      recordMenuItemFavoriteToggle(
        {
          productName: product.product_name,
          shopSlug: slug,
          shopName: shop.data?.name,
          categoryCodes: shop.data?.category_codes,
          menuCategoryName: product.category_name,
        },
        nowFavorite,
        scope,
      );
      return;
    }
    const nowFavorite = !tableFavorites.has(product.variant_id);
    setTableFavorites((previous) => {
      const next = new Set(previous);
      if (next.has(product.variant_id)) next.delete(product.variant_id);
      else next.add(product.variant_id);
      return next;
    });
    recordMenuItemFavoriteToggle(
      {
        productName: product.product_name,
        shopSlug: table.slug,
        shopName: table.name,
        menuCategoryName: product.category_name,
      },
      nowFavorite,
      scope,
    );
  };
  const parameters = new URLSearchParams({
    search: submitted,
    page: String(page),
  });
  if (filters.category) parameters.set('category_id', filters.category);
  if (filters.sort !== 'name' && filters.sort !== 'favorites')
    parameters.set('sort', filters.sort);
  const query = parameters.toString();
  const products = useQuery({
    queryKey: ['storefront', slug, 'products', query],
    queryFn:
      slug === undefined
        ? skipToken
        : async ({ signal }) =>
            enrichShopCatalogPage(
              slug,
              await storefrontRequest<ShopCatalogPage>(
                `/${slug}/products?${query}`,
                {
                  signal,
                },
              ),
              query,
            ),
    enabled: slug !== undefined && !!shop.data,
    placeholderData: (previous) => previous,
    retry: false,
  });
  const changeFilters = (change: Partial<typeof initialFilters>) => {
    setFilters((previous) => ({ ...previous, ...change }));
    setPage(1);
  };
  const clear = () => {
    setFilters(initialFilters);
    setSearch('');
    setSubmitted('');
    setPage(1);
    if (searchParams.has('q')) {
      const next = new URLSearchParams(searchParams);
      next.delete('q');
      setSearchParams(next, { replace: true, preventScrollReset: true });
    }
  };
  // Keep category choices in place while the next result page loads.
  const tablePage = useMemo(
    () =>
      table
        ? tableCatalogPage(table.menu, {
            search: submitted,
            category: filters.category,
            sort: filters.sort,
            page,
          })
        : undefined,
    [table, submitted, filters.category, filters.sort, page],
  );
  const productPage =
    tablePage ?? (products.isPlaceholderData ? undefined : products.data);
  const items = useMemo(() => {
    const rawItems = productPage?.items ?? [];
    if (filters.sort !== 'favorites') return rawItems;
    return [...rawItems].sort((a, b) => {
      const aFav = favoriteIds.has(a.variant_id) ? 1 : 0;
      const bFav = favoriteIds.has(b.variant_id) ? 1 : 0;
      return bFav - aFav;
    });
  }, [productPage?.items, filters.sort, favoriteIds]);
  if (!table && shop.isPending)
    return <Loading>{t('storefront.loadingStore')}</Loading>;
  if (!table && (shop.error || !shop.data))
    return <ShopError error={shop.error} retry={() => void shop.refetch()} />;
  const store = shop.data;
  const categoryPage = tablePage ?? products.data;
  const categories = categoryPage?.categories ?? [];
  const supportsFilters = categoryPage?.categories !== undefined;
  const allCount = supportsFilters
    ? categories.reduce((total, category) => total + category.count, 0)
    : categoryPage?.total;
  const canAdd = table !== undefined || store?.accepting_orders === true;
  const categoryNavigation = {
    label: t('storefront.customer.menuCategories'),
    categories: [
      { value: '', label: t('common.all'), icon: LayoutGrid, count: allCount },
      ...categories.map(({ id, name, count }) => ({
        value: id,
        label: translateCategory(name, language),
        count,
      })),
    ],
    selected: filters.category,
    onSelect: (category: string) => {
      changeFilters({ category });
      if (category) {
        const matched = categories.find((item) => item.id === category);
        if (matched?.name) recordMenuCategoryClick(matched.name, { scope });
      }
    },
  };
  const filtered = !!(submitted || filters.category || filters.sort !== 'name');
  const viewCartLabel =
    language === 'th'
      ? 'ดูรายการที่เลือก (' + cartItemCount + ')'
      : 'View Order (' + cartItemCount + ')';
  const content = (
    <div className="shop-catalog" ref={catalogRef} hidden={tableOverlay}>
      <div
        role="status"
        aria-label={t('storefront.addProductResult')}
        aria-atomic="true"
        className="catalog-visually-hidden"
      >
        {addResult && (
          <span key={addResult.sequence}>
            {addResult.succeeded
              ? t('storefront.addedValue0ToCart', {
                  value0: translateProduct(addResult.productName, language),
                })
              : t('storefront.unableToAddProductCheckQuantityAnd')}
          </span>
        )}
      </div>
      {table ? (
        <StoreHero table={table} />
      ) : (
        store && slug !== undefined && <StoreHero store={store} slug={slug} />
      )}
      <StoreTabs
        active={tab}
        onChange={setTab}
        menuOnly={table !== undefined}
      />
      {tab === 'info' && store && <StoreInfoPanel store={store} />}
      {tab === 'reviews' && store && (
        <StoreReviewsPanel
          summary={store.rating_summary}
          recentReviews={store.recent_reviews}
          showSampleReviews={searchParams.get('previewReviews') === '1'}
        />
      )}
      <div
        className="catalog-layout customer-catalog-layout"
        id="store-panel-menu"
        role="tabpanel"
        aria-labelledby="store-tab-menu"
        hidden={tab !== 'menu'}
      >
        <ShopCategorySidebar {...categoryNavigation} />
        <section
          className="catalog-main"
          aria-label={t('landing.yourProducts')}
        >
          {tableToken && (
            <section
              className="catalog-dinein-hero"
              aria-label="สั่งอาหารที่โต๊ะ"
            >
              <div className="catalog-dinein-hero-card">
                <div className="catalog-dinein-badge">
                  <UtensilsCrossed size={16} aria-hidden="true" />
                  <span>
                    {language === 'th'
                      ? 'สั่งอาหารที่โต๊ะ (Dine-in)'
                      : 'Dine-in Order'}
                  </span>
                </div>
                <h2 className="catalog-dinein-title">
                  {language === 'th'
                    ? 'ยินดีต้อนรับ สั่งอาหารภายในร้าน'
                    : 'Welcome to Dine-in Ordering'}
                </h2>
                <p className="catalog-dinein-subtitle">
                  {language === 'th'
                    ? 'เลือกเมนูอาหาร ชำระเงินผ่าน QR Code และติดตามสถานะคิวรับอาหารที่โต๊ะ'
                    : 'Select menu items, pay with QR code, and track your kitchen queue in real-time.'}
                </p>
                <div className="catalog-dinein-table-pill">
                  <span>
                    🛒{' '}
                    {language === 'th' ? 'สั่งสำหรับโต๊ะอาหาร' : 'Dining Table'}
                  </span>
                </div>
                <a href="#menu-catalog" className="catalog-dinein-cta">
                  {language === 'th' ? 'ดูเมนูอาหาร ➔' : 'View Food Menu ➔'}
                </a>
              </div>
            </section>
          )}

          <form
            id="menu-catalog"
            className="catalog-search"
            onSubmit={(event) => {
              event.preventDefault();
              const nextSearch = search.trim();
              setSubmitted(nextSearch);
              setPage(1);
              if (nextSearch) {
                recordSearchInterest(nextSearch, {
                  scope,
                  shopSlug: slug ?? table?.slug,
                  shopName: store?.name ?? table?.name,
                });
              }
            }}
          >
            <label htmlFor="shop-search" className="catalog-search-field">
              <Search size={19} aria-hidden="true" />
              <span className="catalog-visually-hidden">
                {t('common.searchProducts')}
              </span>
              <input
                id="shop-search"
                type="search"
                value={search}
                maxLength={100}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={
                  language === 'th'
                    ? 'ค้นหาเมนูอาหาร เช่น ผัดกะเพรา ราดหน้า ผัดซีอิ๊ว'
                    : t('storefront.productNameVariantOrSku')
                }
              />
            </label>
            <Button type="submit" className="catalog-search-submit">
              {t('customers.search')}
            </Button>
          </form>
          <div
            className="catalog-toolbar"
            role="group"
            aria-label={t('storefront.productFiltersAndDisplay')}
          >
            <ShopCategorySheet {...categoryNavigation} />
            <div className="catalog-sort-wrapper">
              <SlidersHorizontal size={15} aria-hidden="true" />
              <select
                aria-label={t('storefront.sortProducts')}
                value={filters.sort}
                disabled={!supportsFilters}
                onChange={(event) =>
                  changeFilters({ sort: event.target.value })
                }
              >
                <option value="name">
                  {language === 'th' ? 'เรียงตาม: ยอดนิยม' : 'Sort: Popular'}
                </option>
                <option value="favorites">
                  {language === 'th'
                    ? 'เรียงตาม: รายการโปรด'
                    : 'Sort: Favorites'}
                </option>
                <option value="price_asc">
                  {language === 'th'
                    ? 'เรียงตาม: ราคา ต่ำ-สูง'
                    : t('storefront.priceLowToHigh')}
                </option>
                <option value="price_desc">
                  {language === 'th'
                    ? 'เรียงตาม: ราคา สูง-ต่ำ'
                    : t('storefront.priceHighToLow')}
                </option>
              </select>
            </div>
            {filtered && (
              <Button className="catalog-clear" onClick={clear}>
                {t('storefront.clearFilters')}
              </Button>
            )}
            <div className="catalog-view-controls">
              <CatalogViewToggle
                label={t('storefront.productDisplayMode')}
                view={view}
                onChange={setView}
              />
            </div>
          </div>
          {productPage && !supportsFilters && (
            <p className="catalog-compatibility">
              {t('storefront.categoryPriceAndSortingFiltersRequireA')}
            </p>
          )}
          {!table && (products.isPending || products.isPlaceholderData) && (
            <Loading>{t('storefront.loadingProducts')}</Loading>
          )}
          {!table && products.error && (
            <ShopError
              error={products.error}
              retry={() => void products.refetch()}
            />
          )}
          {productPage?.total === 0 && (
            <Card className="catalog-empty">
              <PackageOpen size={40} aria-hidden="true" />
              <h2>{t('pos.noProductsFound')}</h2>
              <p>
                {t(
                  table
                    ? filtered
                      ? 'restaurant.tableQRNoMatches'
                      : 'restaurant.tableQRMenuEmpty'
                    : 'storefront.tryAnotherSearchOrWaitForThe',
                )}
              </p>
              {filtered && (
                <Button className="button-secondary" onClick={clear}>
                  {t('storefront.showAllProducts')}
                </Button>
              )}
            </Card>
          )}
          <div className={`catalog-products catalog-products-${view}`}>
            {items.map((product) => (
              <CatalogProductCard
                key={`${product.variant_id}:${product.image_url ?? ''}`}
                product={product}
                cartQuantity={cart.quantityFor(product.variant_id)}
                isFavorite={favoriteIds.has(product.variant_id)}
                onToggleFavorite={() => toggleFavorite(product)}
                showStock={table === undefined}
                disabled={
                  !canAdd ||
                  (cart.items.length >= 100 &&
                    !cart.items.some(
                      (item) => item.variant_id === product.variant_id,
                    ))
                }
                add={(quantity) => {
                  addProduct(product, quantity);
                }}
                onShowDetails={(opener) => {
                  detailOpener.current = opener;
                  setSelected(product);
                  recordMenuItemInterest(
                    {
                      productName: product.product_name,
                      shopSlug: slug ?? table?.slug,
                      shopName: store?.name ?? table?.name,
                      categoryCodes: store?.category_codes,
                      menuCategoryName: product.category_name,
                    },
                    { scope, weight: 2 },
                  );
                }}
              />
            ))}
          </div>
          <MenuItemDialog
            product={selected}
            cartQuantity={cart.quantityFor(selected?.variant_id)}
            disabled={
              !canAdd ||
              (cart.items.length >= 100 &&
                !cart.items.some(
                  (item) => item.variant_id === selected?.variant_id,
                ))
            }
            onAdd={(quantity, choices) =>
              selected ? addProduct(selected, quantity, choices) : false
            }
            onClose={closeDetails}
          />
          {cart.items.length > 0 && (
            <aside
              className="catalog-floating-cart-bar"
              aria-label="สรุปตะกร้าสินค้า"
            >
              <div className="catalog-floating-cart-info">
                <div className="catalog-floating-cart-icon-wrap">
                  <ShoppingCart size={20} aria-hidden="true" />
                  <span className="catalog-floating-cart-badge">
                    {cartItemCount}
                  </span>
                </div>
                <div className="catalog-floating-cart-text">
                  <span className="catalog-floating-cart-label">
                    {language === 'th' ? 'ยอดรวม' : 'Total'}
                  </span>
                  <strong className="catalog-floating-cart-price">
                    ฿{moneyText(centsText(cartTotal))}
                  </strong>
                </div>
              </div>
              {table ? (
                <button
                  className="catalog-floating-cart-btn"
                  type="button"
                  onClick={() => setShowTableCart(true)}
                >
                  <span>{viewCartLabel}</span>
                  <ArrowRight size={18} aria-hidden="true" />
                </button>
              ) : (
                <Link to={cartPath} className="catalog-floating-cart-btn">
                  <span>{viewCartLabel}</span>
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
              )}
            </aside>
          )}

          {productPage && (
            <ShopPagination
              page={page}
              pageSize={productPage.page_size}
              total={productPage.total}
              change={(next) => {
                setPage(next);
              }}
            />
          )}
        </section>
      </div>
    </div>
  );
  if (!table) return content;
  return (
    <TableMenuLayout
      tableLabel={table.label}
      cart={{
        count: cartItemCount,
        open: () => {
          setShowTableOrders(false);
          setShowTableCart(true);
        },
        expanded: showTableCart,
      }}
      orders={
        tableScope
          ? {
              count: tableOrderCount,
              open: openTableOrders,
              expanded: showTableOrders,
            }
          : undefined
      }
    >
      {content}
      {showTableCart && (
        <TableOrderCart
          items={cart.items}
          update={cart.update}
          slug={table.slug}
          tableToken={table.tableToken}
          restaurantID={table.restaurantID}
          tableScope={tableScope}
          tableLabel={table.label}
          tableName={table.tableName}
          onBack={closeTableCart}
          onOrderSent={openTableOrders}
        />
      )}
      {showTableOrders && tableScope && (
        <TableOrdersPanel
          scope={tableScope}
          tableLabel={table.tableName ?? table.label}
          onOrderMore={closeTableCart}
        />
      )}
    </TableMenuLayout>
  );
}

function CatalogProductCard({
  product,
  cartQuantity,
  isFavorite = false,
  onToggleFavorite,
  showStock,
  disabled,
  add,
  onShowDetails,
}: {
  product: ShopProduct;
  cartQuantity: string;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
  showStock: boolean;
  disabled: boolean;
  add: (quantity: string) => void;
  onShowDetails: (opener: HTMLButtonElement) => void;
}) {
  const { t, language } = useLanguage();

  const {
    quantity,
    setQuantity,
    units,
    step,
    whole,
    remaining,
    valid,
    ready,
    menuOnly,
    stock,
  } = useProductQuantity(product, cartQuantity);
  const [imageFailed, setImageFailed] = useState(false);
  const inputID = `quantity-${product.variant_id}`;
  const errorID = `${inputID}-error`;
  return (
    <article
      className="catalog-product"
      aria-labelledby={`product-${product.variant_id}`}
    >
      <div className="catalog-product-media">
        {product.image_url && !imageFailed ? (
          <img
            src={product.image_url}
            alt={product.product_name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <div className="catalog-product-placeholder">
            <PackageOpen size={48} strokeWidth={1.2} aria-hidden="true" />
            <span>{t('catalog.noProductImageYet')}</span>
          </div>
        )}
        <button
          type="button"
          className={`catalog-product-favorite ${isFavorite ? 'catalog-product-favorite-active' : ''}`}
          aria-pressed={isFavorite}
          aria-label={
            isFavorite
              ? language === 'th'
                ? 'นำออกจากรายการโปรด'
                : 'Remove from favorites'
              : language === 'th'
                ? 'บันทึกในรายการโปรด'
                : 'Add to favorites'
          }
          title={
            isFavorite
              ? language === 'th'
                ? 'นำออกจากรายการโปรด'
                : 'Remove from favorites'
              : language === 'th'
                ? 'บันทึกในรายการโปรด'
                : 'Add to favorites'
          }
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleFavorite?.();
          }}
        >
          <Heart
            size={16}
            strokeWidth={1.8}
            stroke={isFavorite ? '#ef4444' : 'currentColor'}
            fill={isFavorite ? '#ef4444' : 'none'}
            className={isFavorite ? 'heart-filled' : ''}
            aria-hidden="true"
          />
        </button>
      </div>
      <div className="catalog-product-body">
        <div className="catalog-product-info">
          <span className="catalog-product-category">
            {translateCategory(product.category_name, language) ||
              t('common.products')}
          </span>
          <h2 id={`product-${product.variant_id}`}>
            {translateProduct(product.product_name, language)}
          </h2>
          <p className="catalog-variant">{product.variant_name}</p>
          <button
            type="button"
            className="customer-menu-details-link"
            aria-label={t('storefront.customer.menuDetails', {
              name: translateProduct(product.product_name, language),
            })}
            onClick={(event) => onShowDetails(event.currentTarget)}
          >
            <Info size={15} aria-hidden="true" />
            <span aria-hidden="true">
              {t('storefront.customer.menuDetails', { name: '' }).trim()}
            </span>
          </button>
          {product.is_sold_out && (
            <Tag tone="amber">{t('storefront.soldOut')}</Tag>
          )}
          {(exactDecimal(cartQuantity, 3) ?? 0n) > 0n && (
            <span className="catalog-product-in-cart-tag">
              {language === 'th'
                ? 'ในตะกร้า ' +
                  quantityText(exactDecimal(cartQuantity, 3) ?? 0n) +
                  ' ' +
                  product.unit
                : 'In cart: ' +
                  quantityText(exactDecimal(cartQuantity, 3) ?? 0n)}
            </span>
          )}
        </div>
        <div className="catalog-product-meta-actions">
          <div className="catalog-product-price-stock">
            <strong className="catalog-product-price">
              ฿{moneyText(product.unit_price)}
            </strong>
            {showStock && (
              <p className="catalog-product-stock" data-ready={ready}>
                <span className="catalog-stock-dot" aria-hidden="true" />
                <span className="catalog-stock-text">
                  {product.is_sold_out
                    ? t('storefront.soldOut')
                    : ready
                      ? language === 'th'
                        ? 'พร้อมจำหน่าย'
                        : menuOnly
                          ? 'Available'
                          : 'In stock'
                      : t('storefront.productUnavailableForSale')}
                </span>
                <span className="catalog-visually-hidden">
                  {ready && !menuOnly
                    ? t('storefront.availableValue0Value1', {
                        value0: quantityText(stock),
                        value1: product.unit,
                      })
                    : !ready
                      ? t('storefront.productUnavailableForSale')
                      : null}
                </span>
              </p>
            )}
          </div>
          <div className="catalog-product-actions">
            {product.modifier_groups?.length ? (
              <Button
                className="catalog-add"
                disabled={disabled || !ready || remaining < step}
                onClick={(event) => onShowDetails(event.currentTarget)}
              >
                <Plus size={16} aria-hidden="true" />
                {language === 'th' ? 'เลือกตัวเลือก' : 'Choose options'}
              </Button>
            ) : (
              <>
                <div className="catalog-quantity">
                  <Button
                    aria-label={t('storefront.decreaseQuantityForValue0', {
                      value0: product.product_name,
                    })}
                    disabled={
                      disabled || !ready || units === null || units <= step
                    }
                    onClick={() => {
                      if (units !== null)
                        setQuantity(quantityText(units - step));
                    }}
                  >
                    <Minus size={15} aria-hidden="true" />
                  </Button>
                  <label className="catalog-visually-hidden" htmlFor={inputID}>
                    {t('pos.quantity')} {product.product_name}
                  </label>
                  <input
                    id={inputID}
                    type="number"
                    inputMode={whole ? 'numeric' : 'decimal'}
                    min={quantityText(step)}
                    max={quantityText(remaining > 0n ? remaining : 0n)}
                    step={quantityText(step)}
                    value={quantity}
                    disabled={disabled || !ready || remaining < step}
                    aria-invalid={!valid && ready && remaining >= step}
                    aria-describedby={
                      !valid && ready && remaining >= step ? errorID : undefined
                    }
                    onChange={(event) => setQuantity(event.target.value)}
                  />
                  <Button
                    aria-label={t('storefront.increaseQuantityForValue02', {
                      value0: product.product_name,
                    })}
                    disabled={
                      disabled ||
                      !ready ||
                      units === null ||
                      units + step > remaining
                    }
                    onClick={() => {
                      if (units !== null)
                        setQuantity(quantityText(units + step));
                    }}
                  >
                    <Plus size={15} aria-hidden="true" />
                  </Button>
                </div>
                <Button
                  className="catalog-add"
                  disabled={disabled || !ready || !valid}
                  onClick={() => add(quantity)}
                >
                  <ShoppingCart size={16} aria-hidden="true" />
                  {t('storefront.addToCart')}
                </Button>
              </>
            )}
          </div>
        </div>
        {!valid && ready && remaining >= step && (
          <small id={errorID} className="catalog-quantity-error">
            {t('storefront.enterQuantity')}
            {whole ? t('storefront.whole') : ''}
            {t('storefront.greaterThan0AndNoMoreThan')}{' '}
            {quantityText(remaining)} {product.unit}
          </small>
        )}
        {ready && remaining < step && !menuOnly && (
          <small className="catalog-cart-limit">
            {t('storefront.allAvailableQuantityIsAlreadyInYour')}
          </small>
        )}
      </div>
    </article>
  );
}
