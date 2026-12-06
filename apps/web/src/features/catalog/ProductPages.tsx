import { useLanguage } from '../../app/language';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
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
import { CatalogError, CatalogHeader, Pagination } from './CatalogUI';
import { ProductFields, VariantEditor } from './ProductForm';
import { MenuModifierEditor, ModifierFields } from './MenuModifierEditor';
import {
  validModifierGroups,
  type ModifierGroup,
} from './menu-modifier-fields';
import { ApiError } from '../../lib/api';
import { organizationRequest } from '../../lib/organization-api';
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
  const canCreate = catalog.tenant.can('catalog.create');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const addTrigger = useRef<HTMLButtonElement>(null);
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
          {canCreate && (
            <Button
              className="sales-new-sale-btn"
              aria-haspopup="dialog"
              onClick={(event) => {
                addTrigger.current = event.currentTarget;
                setAdded(false);
                setAdding(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              <span>{t('catalog.addMenuItem')}</span>
            </Button>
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
      {added && <p role="status">{t('catalog.productSaved')}</p>}
      {canCreate && adding && (
        <AddFoodDialog
          onClose={(saved) => {
            setAdding(false);
            setAdded(saved);
            addTrigger.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function AddFoodDialog({ onClose }: { onClose: (saved: boolean) => void }) {
  const { t } = useLanguage();
  const titleID = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  function close(saved: boolean) {
    dialog.current?.close();
    onClose(saved);
  }

  return (
    <dialog
      ref={dialog}
      className="menu-taxonomy-dialog menu-food-dialog"
      aria-labelledby={titleID}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving.current) close(false);
      }}
    >
      <h2 id={titleID}>{t('catalog.addMenuItem')}</h2>
      <ProductEditorPage
        dialogControls={{
          close,
          setSaving: (busy) => {
            saving.current = busy;
          },
        }}
      />
    </dialog>
  );
}

type ProductDialogControls = {
  close: (saved: boolean) => void;
  setSaving: (busy: boolean) => void;
};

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
function productPhotoURL(orgID: string, productID: string, revision: number) {
  return `/api/v1/organizations/${encodeURIComponent(orgID)}/products/${encodeURIComponent(productID)}/image?revision=${revision}`;
}

function ProductDetailsPhoto({ src, name }: { src: string; name: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <span className="catalog-image catalog-image-large">
      {src && !failed ? (
        <img
          className="menu-food-image"
          src={src}
          alt={name}
          onError={() => setFailed(true)}
        />
      ) : (
        <Package size={40} aria-hidden="true" />
      )}
    </span>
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
  const photoURL = query.data?.has_menu_image
    ? productPhotoURL(catalog.orgID, query.data.id, query.data.revision)
    : '';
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
              <ProductDetailsPhoto
                key={photoURL}
                src={photoURL}
                name={query.data.name}
              />
              <div>
                <h2>{query.data.name}</h2>
                {query.data.description && <p>{query.data.description}</p>}
                <p>
                  {t('catalog.category')} {query.data.category_name || '—'}
                </p>
                {singleVariant && (
                  <p>
                    {t('catalog.sellingPrice')}{' '}
                    <strong>
                      {singleVariant.selling_price} {singleVariant.currency}
                    </strong>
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
                    <strong>
                      {variant.selling_price} {variant.currency}
                    </strong>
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
export function ProductEditorPage({
  edit = false,
  dialogControls,
}: {
  edit?: boolean;
  dialogControls?: ProductDialogControls;
}) {
  const { t } = useLanguage();
  const { id = '' } = useParams();
  const query = useCatalogQuery<Product>(`/products/${id}`, edit);
  const categories = useTaxonomyOptions('categories');
  const error = (edit ? query.error : null) ?? categories.error;
  const pending = (edit && query.isPending) || categories.isPending;
  if (pending || error) {
    return (
      <div className="catalog-page menu-content-page">
        {!dialogControls && (
          <CatalogHeader
            title={t(edit ? 'catalog.editProduct' : 'catalog.addMenuItem')}
            showDescription={false}
          />
        )}
        <QueryFeedback
          loading={(edit && query.isFetching) || categories.isFetching}
          error={error}
          retry={() => {
            if (edit && query.error) void query.refetch();
            if (categories.error) void categories.refetch();
          }}
        />
        {dialogControls && (
          <Button
            className="button-secondary"
            onClick={() => dialogControls.close(false)}
          >
            {t('common.cancel')}
          </Button>
        )}
      </div>
    );
  }
  return (
    <ProductEditor
      key={edit ? id : 'new'}
      initial={edit ? query.data : undefined}
      categories={categories.data ?? []}
      dialogControls={dialogControls}
    />
  );
}
function ProductEditor({
  initial,
  categories,
  dialogControls,
}: {
  initial?: Product;
  categories: Parameters<typeof ProductFields>[0]['categories'];
  dialogControls?: ProductDialogControls;
}) {
  const { t, language } = useLanguage();

  const catalog = useCatalog();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [value, setValue] = useState<ProductInput>(
    initial ? productInput(initial) : { ...blankProduct },
  );
  const [price, setPrice] = useState('');
  const [hasSavedPhoto, setHasSavedPhoto] = useState(!!initial?.has_menu_image);
  const [imagePreview, setImagePreview] = useState('');
  const [imageError, setImageError] = useState('');
  const [preparingImage, setPreparingImage] = useState(false);
  const photoHintID = useId();
  const displayedPhoto =
    imagePreview ||
    (initial && hasSavedPhoto
      ? productPhotoURL(catalog.orgID, initial.id, value.revision)
      : '');
  const menuCode = useRef('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [groups, setGroups] = useState<ModifierGroup[]>([]);
  const [created, setCreated] = useState<Product | null>(null);
  const [modifierAttempt, setModifierAttempt] = useState<{
    revision: number;
    key: string;
  } | null>(null);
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
    const withToppings = !initial && canSetToppings && groups.length > 0;
    if (withToppings && !validModifierGroups(groups)) {
      setError(
        language === 'th'
          ? 'กรุณาตรวจชื่อ ราคา และจำนวนที่เลือกได้ของท็อปปิ้ง'
          : 'Check the topping names, prices, and choice limits.',
      );
      return;
    }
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
    dialogControls?.setSaving(true);
    setError('');
    setSaved(false);
    let product = created;
    try {
      if (!initial) {
        menuCode.current ||=
          'MENU-' +
          Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
            byte.toString(16).padStart(2, '0'),
          )
            .join('')
            .toUpperCase();
      }
      product ??= await catalog.request<Product>(
        `/products${initial ? `/${initial.id}` : ''}`,
        initial ? 'PATCH' : 'POST',
        {
          ...value,
          ...(!initial && {
              variants: [
                { ...variant, sku: menuCode.current, unit_id: undefined },
              ],
          }),
          ...(imagePreview && { menu_image: imagePreview.split(',')[1] }),
        },
      );
      if (withToppings) {
        setCreated(product);
        const variantID = product.variants?.[0]?.id;
        if (!variantID) throw new Error(t('catalog.unableToSave'));
        const path = `/organizations/${catalog.orgID}/restaurant/menu/${encodeURIComponent(variantID)}/modifiers`;
        const options = {
          csrf: catalog.csrf,
          signal: catalog.controller.current.signal,
        };
        let attempt = modifierAttempt;
        if (!attempt) {
          const { revision } = await organizationRequest<{ revision: number }>(
            path,
            options,
          );
          attempt = { revision, key: crypto.randomUUID() };
          setModifierAttempt(attempt);
        }
        const { revision, key } = attempt;
        await organizationRequest(path, {
          ...options,
          method: 'PUT',
          key,
          body: { revision, groups },
        });
      }
      await catalog.refresh();
      if (initial) {
        setValue(productInput(product));
        setHasSavedPhoto(!!product.has_menu_image);
        setImagePreview('');
        setSaved(true);
      } else if (dialogControls) {
        dialogControls.close(true);
      } else {
        const next = new URLSearchParams();
        const barcode = params.get('barcode');
        if (barcode) next.set('barcode', barcode);
        navigate(`/menu/${product.id}${next.size ? `?${next}` : ''}`);
      }
    } catch (problem) {
      const message =
        problem instanceof Error ? problem.message : t('catalog.unableToSave');
      if (withToppings && product) {
        if (
          problem instanceof ApiError &&
          problem.status >= 400 &&
          problem.status < 500
        )
          setModifierAttempt(null);
        void catalog.refresh();
        setError(
          language === 'th'
            ? `สร้างเมนูแล้ว แต่ยังยืนยันการบันทึกท็อปปิ้งไม่ได้ กดบันทึกเมนูเพื่อลองเฉพาะท็อปปิ้งอีกครั้ง: ${message}`
            : `The menu item was created. Topping save is unconfirmed. Save again to retry only the toppings: ${message}`,
        );
      } else setError(message);
    } finally {
      setBusy(false);
      dialogControls?.setSaving(false);
    }
  }
  return (
    <div className="catalog-page menu-content-page">
      {!dialogControls && (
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
      )}
      <Card>
        <form onSubmit={(event) => void submit(event)}>
          {!dialogControls && (
            <h2>
              {t(
                initial
                  ? 'catalog.productInformation'
                  : 'catalog.menuInformation',
              )}
            </h2>
          )}
          <fieldset className="menu-taxonomy-fields" disabled={!!created}>
            <ProductFields
              value={value}
              change={setValue}
              categories={categories}
              archive={!!initial && catalog.tenant.can('catalog.archive')}
              creatingMenu={!initial}
            />
            <div className="tenant-form-grid">
              {!initial && (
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
              )}
                <div className="tenant-field">
                  <label className="tenant-field">
                    {t('catalog.foodPhoto')}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busy || preparingImage}
                      aria-invalid={!!imageError}
                      aria-describedby={photoHintID}
                      onChange={(event) => {
                        const input = event.currentTarget;
                        const file = input.files?.[0];
                        input.value = '';
                        if (file) void selectPhoto(file);
                      }}
                    />
                  </label>
                  <small id={photoHintID}>{t('catalog.foodPhotoHint')}</small>
                  {preparingImage && (
                    <p role="status">{t('catalog.preparingFoodPhoto')}</p>
                  )}
                  {imageError && <CatalogError error={imageError} />}
                  {displayedPhoto && (
                    <img
                      className="menu-food-photo-preview"
                      src={displayedPhoto}
                      alt={t('catalog.foodPhotoPreview')}
                    />
                  )}
                  {(imagePreview || imageError) && (
                    <Button
                      className="button-secondary"
                      disabled={busy}
                      onClick={() => {
                        setImagePreview('');
                        setImageError('');
                      }}
                    >
                      {t(initial ? 'catalog.discardFoodPhoto' : 'catalog.removeFoodPhoto')}
                    </Button>
                  )}
                </div>
              </div>
          </fieldset>
          {!initial && canSetToppings && (
            <fieldset
              className="menu-modifier-editor"
              disabled={busy || (!!created && !!modifierAttempt)}
            >
              <legend>
                {language === 'th'
                  ? 'ท็อปปิ้ง (ไม่บังคับ)'
                  : 'Toppings (optional)'}
              </legend>
              <ModifierFields
                groups={groups}
                update={(next) => {
                  setGroups(next);
                  setError('');
                }}
              />
            </fieldset>
          )}
          <CatalogError error={error} />
          {saved && <p role="status">{t('catalog.productSaved')}</p>}
          <div className="catalog-actions">
            {dialogControls && (
              <Button
                className="button-secondary"
                disabled={busy}
                onClick={() => dialogControls.close(false)}
              >
                {t('common.cancel')}
              </Button>
            )}
            <Button
              type="submit"
              disabled={busy || preparingImage || !!imageError}
            >
              {t(
                busy
                  ? 'catalog.saving'
                  : initial
                    ? 'catalog.saveProduct'
                    : 'catalog.saveMenuItem',
              )}
            </Button>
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
      if (
        preview.startsWith('data:image/jpeg;base64,') &&
        preview.length <= 1024 * 1024
      ) {
        return preview;
      }
    }
    throw new Error('Unable to prepare menu photo');
  } finally {
    photo.close();
  }
}
