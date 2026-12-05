import { useLanguage } from '../../app/language';
import { useRef, useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { WorkspaceLink as Link } from '../../app/WorkspaceNavigation';
import { useWorkspaceNavigate as useNavigate } from '../../app/useWorkspaceNavigate';
import { ArrowLeft, Package, Plus, Search, X } from 'lucide-react';
import { Button, Card } from '../../components/ui/primitives';
import { QueryFeedback } from '../../components/feedback/QueryFeedback';
import {
  productInput,
  blankProduct,
  blankVariant,
  validateVariantInput,
  type Product,
  type CatalogPage,
  type ProductInput,
} from '../../lib/catalog-api';
import type { ShopProduct } from '../../lib/storefront-api';
import {
  useCatalog,
  useCatalogQuery,
  useStorefrontListings,
  useTaxonomyOptions,
  type StorefrontListings,
} from './catalog-hooks';
import {
  CatalogError,
  CatalogHeader,
  Pagination,
} from './CatalogUI';
import {
  ProductFields,
  VariantEditor,
} from './ProductForm';
import { MenuModifierEditor } from './MenuModifierEditor';
import './menu-list.css';

export function ProductsPage() {
  const { t } = useLanguage();

  const catalog = useCatalog();
  const [params, setParams] = useSearchParams();
  const search = (params.get('search') ?? '').trim();
  const [view, setView] = useState({ search, draft: search, page: 1 });
  const draft = view.search === search ? view.draft : search;
  const page = view.search === search ? view.page : 1;
  const searchInput = useRef<HTMLInputElement>(null);
  const setPage = (next: number) => setView({ search, draft, page: next });
  const applySearch = (value: string) => {
    const next = value.trim();
    setView({ search: next, draft: next, page: 1 });
    if (next === (params.get('search') ?? '')) return;
    const updated = new URLSearchParams(params);
    if (next) updated.set('search', next);
    else updated.delete('search');
    setParams(updated);
  };
  const queryParams = new URLSearchParams({
    search,
    page: String(page),
    page_size: '20',
    sort: 'name',
  });
  const query = useCatalogQuery<CatalogPage<Product>>(
    `/products?${queryParams}`,
  );
  const rowOffset = query.data
    ? (query.data.page - 1) * query.data.page_size
    : 0;
  const canPublish = catalog.tenant.can('storefront.manage');
  const listings = useStorefrontListings(canPublish);
  const publication = listings.data;
  const publishable = !!publication?.settings?.terminal_id;
  const [publishing, setPublishing] = useState('');
  const [publishError, setPublishError] = useState('');
  async function togglePublished(item: ShopProduct) {
    if (!publication?.settings) return;
    setPublishing(item.variant_id);
    setPublishError('');
    try {
      await catalog.request(`/storefront/products/${item.variant_id}`, 'PUT', {
        published: !item.published,
        is_sold_out: item.is_sold_out ?? false,
        revision: publication.settings.revision,
      });
    } catch (problem) {
      setPublishError(
        problem instanceof Error ? problem.message : t('catalog.unableToSave'),
      );
    } finally {
      setPublishing('');
      await listings.refresh();
    }
  }
  return (
    <div className="catalog-page sales-page menu-list-page">
      <CatalogHeader
        title={t('catalog.restaurantItems')}
        showDescription={false}
      >
        <>
          {catalog.tenant.can('catalog.create') && (
            <Link className="button sales-new-sale-btn" to="/menu/new">
              <Plus size={16} aria-hidden="true" />
              <span>{t('catalog.addMenuItem')}</span>
            </Link>
          )}
        </>
      </CatalogHeader>

      <Card className="sales-table-card">
        <div className="menu-filter-bar">
          <form
            className="menu-search"
            role="search"
            aria-label={t('catalog.searchMenu')}
            onSubmit={(event) => {
              event.preventDefault();
              applySearch(draft);
            }}
          >
            <button type="submit" aria-label={t('landing.search')}>
              <Search aria-hidden="true" />
            </button>
            <input
              ref={searchInput}
              type="search"
              aria-label={t('catalog.searchMenu')}
              placeholder={t('catalog.searchMenu')}
              maxLength={200}
              value={draft}
              onChange={(event) =>
                setView({ search, page, draft: event.target.value })
              }
            />
            {(draft || search) && (
              <button
                type="button"
                aria-label={t('catalog.clearMenuSearch')}
                onClick={() => {
                  applySearch('');
                  searchInput.current?.focus();
                }}
              >
                <X aria-hidden="true" />
              </button>
            )}
          </form>
        </div>
        <QueryFeedback
          loading={query.isFetching}
          error={query.error}
          retry={() => void query.refetch()}
        />
        {canPublish && (
          <QueryFeedback
            loading={false}
            error={listings.error}
            retry={() => void listings.refresh()}
          />
        )}
        {canPublish && publication && !publishable && (
          <p className="notice" role="status">
            {t('catalog.storefrontNeedsTerminal')}
          </p>
        )}
        <CatalogError error={publishError} />
        {query.data && (
          <>
            <div
              className="catalog-table-wrap table-scroll sales-history-table"
              tabIndex={0}
              role="region"
              aria-label={t('catalog.productList')}
            >
              <table className="catalog-table record-table">
                <thead>
                  <tr>
                    <th scope="col" className="menu-row-number">
                      {t('catalog.rowNumber')}
                    </th>
                    <th scope="col">{t('catalog.restaurantItems')}</th>
                    <th scope="col" className="sales-amount">
                      {t('catalog.sellingPrice')}
                    </th>
                    {canPublish && (
                      <th scope="col">{t('catalog.onlineStorefront')}</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((product, index) => (
                    <tr key={product.id}>
                      <td className="menu-row-number">
                        {rowOffset + index + 1}
                      </td>
                      <td>
                        <Link
                          className="menu-item-link"
                          to={`/menu/${product.id}`}
                        >
                          {product.name}
                        </Link>
                      </td>
                      <td className="sales-amount">
                        {product.variants.map((variant) => (
                          <div key={variant.id}>
                            <strong>
                              {variant.currency === 'THB' ? '฿' : ''}
                              {variant.selling_price}
                            </strong>{' '}
                            <span
                              className="menu-price-currency"
                              data-currency={variant.currency}
                            >
                              {variant.currency}
                            </span>
                          </div>
                        ))}
                      </td>
                      {canPublish && (
                        <td>
                          {product.variants.map((variant) => (
                            <PublishControl
                              key={variant.id}
                              item={publication?.items[variant.id]}
                              name={
                                product.variants.length > 1
                                  ? `${product.name} ${variant.name}`
                                  : product.name
                              }
                              publication={publication}
                              busy={!!publishing}
                              toggle={(item) => void togglePublished(item)}
                            />
                          ))}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!query.data.items.length && (
              <p className="empty-state sales-empty-message" role="status">
                {t(search ? 'catalog.noMenuMatches' : 'pos.noProductsFound')}
              </p>
            )}
            {(page > 1 || query.data.total > query.data.page_size) && (
              <Pagination
                page={page}
                total={query.data.total}
                size={query.data.page_size}
                change={setPage}
              />
            )}
          </>
        )}
      </Card>
    </div>
  );
}
function PublishControl({
  item,
  name,
  publication,
  busy,
  toggle,
}: {
  item?: ShopProduct;
  name: string;
  publication?: StorefrontListings;
  busy: boolean;
  toggle: (item: ShopProduct) => void;
}) {
  const { t } = useLanguage();
  if (!item || !publication?.settings?.terminal_id)
    return <div className="menu-publish">—</div>;
  const action = t(item.published ? 'catalog.closeMenu' : 'catalog.openMenu');
  return (
    <div className="menu-publish">
      <Button
        className="button-secondary"
        aria-label={`${action} ${name}`}
        disabled={busy || (!item.published && !item.saleable)}
        onClick={() => toggle(item)}
      >
        {action}
      </Button>
    </div>
  );
}
export function ProductDetailsPage() {
  const { t } = useLanguage();

  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const catalog = useCatalog();
  const query = useCatalogQuery<Product>(`/products/${id}`);
  const variants = query.data?.variants ?? [];
  const singleVariant = variants.length === 1 ? variants[0] : undefined;
  return (
    <div className="catalog-page menu-content-page">
      <CatalogHeader
        title={t('catalog.productDetails')}
        showDescription={false}
      >
        <Link className="button button-secondary sales-export-btn" to="/menu">
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{t('catalog.backToProducts')}</span>
        </Link>
        {catalog.tenant.can('catalog.update') && (
          <Link className="button sales-new-sale-btn" to={`/menu/${id}/edit`}>
            <span>{t('catalog.editProduct')}</span>
          </Link>
        )}
      </CatalogHeader>
      <QueryFeedback
        loading={query.isFetching}
        error={query.error}
        retry={() => void query.refetch()}
      />
      {query.data && (
        <>
          <Card>
            <div className="catalog-product-summary">
              <span className="catalog-image catalog-image-large">
                {query.data.has_menu_image ? (
                  <img
                    className="menu-food-image"
                    src={`/api/v1/organizations/${encodeURIComponent(catalog.orgID)}/products/${encodeURIComponent(id)}/image`}
                    alt={query.data.name}
                  />
                ) : (
                  <Package size={40} aria-hidden="true" />
                )}
              </span>
              <div>
                <h2>{query.data.name}</h2>
                {query.data.description && <p>{query.data.description}</p>}
                <p>
                  {t('catalog.category')} {query.data.category_name || '—'}
                </p>
                {singleVariant && (
                  <p>
                    {t('catalog.sellingPrice')}{' '}
                    <strong>{singleVariant.selling_price} {singleVariant.currency}</strong>
                  </p>
                )}
              </div>
            </div>
          </Card>
          {variants.map((variant) => (
            <div key={variant.id}>
              {!singleVariant && (
                <Card>
                  <h2>{variant.name}</h2>
                  <p>
                    {t('catalog.sellingPrice')}{' '}
                    <strong>{variant.selling_price} {variant.currency}</strong>
                  </p>
                </Card>
              )}
              {catalog.tenant.context?.organization.business_type ===
                'RESTAURANT' &&
                catalog.tenant.context.membership.role === 'OWNER' && (
                  <MenuModifierEditor
                    key={`${catalog.orgID}:${variant.id}`}
                    variant={variant.id}
                    initiallyOpen={params.get('toppings') === variant.id}
                  />
                )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
export function ProductEditorPage({ edit = false }: { edit?: boolean }) {
  const { t } = useLanguage();
  const { id = '' } = useParams();
  const query = useCatalogQuery<Product>(`/products/${id}`, edit);
  const categories = useTaxonomyOptions('categories');
  const error = (edit ? query.error : null) ?? categories.error;
  const pending = (edit && query.isPending) || categories.isPending;
  if (pending || error) {
    return (
      <div className="catalog-page menu-content-page">
        <CatalogHeader
          title={t(edit ? 'catalog.editProduct' : 'catalog.addMenuItem')}
          showDescription={false}
        />
        <QueryFeedback
          loading={
            (edit && query.isFetching) || categories.isFetching
          }
          error={error}
          retry={() => {
            if (edit && query.error) void query.refetch();
            if (categories.error) void categories.refetch();
          }}
        />
      </div>
    );
  }
  return (
    <ProductEditor
      key={edit ? id : 'new'}
      initial={edit ? query.data : undefined}
      categories={categories.data ?? []}
    />
  );
}
function ProductEditor({
  initial,
  categories,
}: {
  initial?: Product;
  categories: Parameters<typeof ProductFields>[0]['categories'];
}) {
  const { t } = useLanguage();

  const catalog = useCatalog();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [value, setValue] = useState<ProductInput>(
    initial ? productInput(initial) : { ...blankProduct },
  );
  const [price, setPrice] = useState('');
  const [imagePreview, setImagePreview] = useState('');
  const [imageError, setImageError] = useState('');
  const [preparingImage, setPreparingImage] = useState(false);
  const menuCode = useRef('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const canSetToppings =
    catalog.tenant.context?.organization.business_type === 'RESTAURANT' &&
    catalog.tenant.context.membership.role === 'OWNER';
  async function selectPhoto(file: File) {
    setImagePreview('');
    setImageError('');
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setImageError(t('catalog.invalidFoodPhoto'));
      return;
    }
    setPreparingImage(true);
    try {
      setImagePreview(await prepareMenuPhoto(file));
    } catch {
      setImageError(t('catalog.unreadableFoodPhoto'));
    } finally {
      setPreparingImage(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || preparingImage || imageError) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const withToppings =
      canSetToppings && submitter?.getAttribute('name') === 'add-toppings';
    const variant = {
      ...blankVariant,
      name: t('catalog.standardMenuOption'),
      sku: menuCode.current || 'MENU',
      selling_price: price,
    };
    if (!initial && validateVariantInput(variant)) {
      setError(t('catalog.invalidMenuPrice'));
      return;
    }
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      if (!initial) {
        menuCode.current ||= 'MENU-' + Array.from(
          crypto.getRandomValues(new Uint8Array(16)),
          (byte) => byte.toString(16).padStart(2, '0'),
        ).join('').toUpperCase();
      }
      const product = await catalog.request<Product>(
        `/products${initial ? `/${initial.id}` : ''}`,
        initial ? 'PATCH' : 'POST',
        initial
          ? value
          : {
              ...value,
              variants: [{ ...variant, sku: menuCode.current, unit_id: undefined }],
              ...(imagePreview && { menu_image: imagePreview.split(',')[1] }),
            },
      );
      await catalog.refresh();
      if (initial) {
        setValue(productInput(product));
        setSaved(true);
      } else {
        const next = new URLSearchParams();
        const barcode = params.get('barcode');
        if (barcode) next.set('barcode', barcode);
        if (withToppings && product.variants[0])
          next.set('toppings', product.variants[0].id);
        navigate(`/menu/${product.id}${next.size ? `?${next}` : ''}`);
      }
    } catch (problem) {
      setError(
        problem instanceof Error ? problem.message : t('catalog.unableToSave'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="catalog-page menu-content-page">
      <CatalogHeader
        title={initial ? t('catalog.editProduct') : t('catalog.addMenuItem')}
        showDescription={false}
      >
        <Link
          className="button button-secondary"
          to={initial ? `/menu/${initial.id}` : '/menu'}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {t('catalog.backReturnToList')}
        </Link>
      </CatalogHeader>
      <Card>
        <form onSubmit={(event) => void submit(event)}>
          <h2>{t(initial ? 'catalog.productInformation' : 'catalog.menuInformation')}</h2>
          <ProductFields
            value={value}
            change={setValue}
            categories={categories}
            archive={!!initial && catalog.tenant.can('catalog.archive')}
            creatingMenu={!initial}
          />
          {!initial && (
            <div className="tenant-form-grid">
              <label className="tenant-field">
                {t('catalog.menuSellingPrice')}
                <input
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  inputMode="decimal"
                  maxLength={19}
                  required
                />
              </label>
              <div className="tenant-field">
                <label className="tenant-field">
                  {t('catalog.foodPhoto')}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={busy || preparingImage}
                    aria-invalid={!!imageError}
                    onChange={(event) => {
                      const input = event.currentTarget;
                      const file = input.files?.[0];
                      input.value = '';
                      if (file) void selectPhoto(file);
                    }}
                  />
                </label>
                <small>{t('catalog.foodPhotoHint')}</small>
                {preparingImage && <p role="status">{t('catalog.preparingFoodPhoto')}</p>}
                {imageError && <CatalogError error={imageError} />}
                {imagePreview && (
                  <img className="menu-food-photo-preview" src={imagePreview} alt={t('catalog.foodPhotoPreview')} />
                )}
                {(imagePreview || imageError) && (
                  <Button className="button-secondary" disabled={busy} onClick={() => {
                    setImagePreview('');
                    setImageError('');
                  }}>
                    {t('catalog.removeFoodPhoto')}
                  </Button>
                )}
              </div>
            </div>
          )}
          <CatalogError error={error} />
          {saved && <p role="status">{t('catalog.productSaved')}</p>}
          <div className="catalog-actions">
            <Button type="submit" disabled={busy || preparingImage || !!imageError}>
              {t(
                busy
                  ? 'catalog.saving'
                  : initial
                    ? 'catalog.saveProduct'
                    : 'catalog.saveMenuItem',
              )}
            </Button>
            {!initial && canSetToppings && (
              <Button type="submit" name="add-toppings" className="button-secondary" disabled={busy || preparingImage || !!imageError}>
                {t('catalog.saveAndAddToppings')}
              </Button>
            )}
          </div>
        </form>
      </Card>
      {initial && initial.status !== 'ARCHIVED' && (
        <>
          {initial.variants.map((variant) => (
            <VariantEditor
              key={variant.id}
              variant={variant}
              productID={initial.id}
            />
          ))}
          {catalog.tenant.can('catalog.create') && (
            <VariantEditor productID={initial.id} />
          )}
        </>
      )}
    </div>
  );
}

async function prepareMenuPhoto(file: File) {
  const photo = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas unavailable');
    const longestSide = Math.max(photo.width, photo.height);
    for (const limit of [1600, 1200, 900, 640]) {
      const scale = Math.min(1, limit / longestSide);
      canvas.width = Math.max(1, Math.round(photo.width * scale));
      canvas.height = Math.max(1, Math.round(photo.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(photo, 0, 0, canvas.width, canvas.height);
      const preview = canvas.toDataURL('image/jpeg', 0.82);
      // Leave room for the server to re-encode the JPEG within its 1 MiB limit.
      if (preview.startsWith('data:image/jpeg;base64,') && preview.length <= 1024 * 1024) {
        return preview;
      }
    }
    throw new Error('Unable to prepare menu photo');
  } finally {
    photo.close();
  }
}
