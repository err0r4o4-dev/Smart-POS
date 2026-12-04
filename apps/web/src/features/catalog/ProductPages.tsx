import { useLanguage } from '../../app/language';
import { useRef, useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { WorkspaceLink as Link } from '../../app/WorkspaceNavigation';
import { useWorkspaceNavigate as useNavigate } from '../../app/useWorkspaceNavigate';
import { ArrowLeft, Eye, Package, Plus, Search, X } from 'lucide-react';
import { Button, Card, Tag } from '../../components/ui/primitives';
import { QueryFeedback } from '../../components/feedback/QueryFeedback';
import {
  productInput,
  blankProduct,
  blankVariant,
  validateVariantInput,
  type Product,
  type CatalogPage,
  type ProductInput,
  type VariantInput,
} from '../../lib/catalog-api';
import {
  useCatalog,
  useCatalogQuery,
  useTaxonomyOptions,
} from './catalog-hooks';
import {
  CatalogError,
  CatalogHeader,
  CatalogStatusFilter,
  Pagination,
} from './CatalogUI';
import { ProductFields, VariantFields, VariantEditor } from './ProductForm';
import { MenuModifierEditor } from './MenuModifierEditor';
import './menu-list.css';

function statusTone(status: string): 'success' | 'amber' | 'neutral' {
  if (status === 'ACTIVE') return 'success';
  if (status === 'INACTIVE') return 'amber';
  return 'neutral';
}

export function ProductsPage() {
  const { t, labelCode } = useLanguage();

  const catalog = useCatalog();
  const [params, setParams] = useSearchParams();
  const search = (params.get('search') ?? '').trim();
  const [view, setView] = useState({ search, draft: search, page: 1 });
  const draft = view.search === search ? view.draft : search;
  const page = view.search === search ? view.page : 1;
  const searchInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');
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
    status,
    sort: 'name',
  });
  const query = useCatalogQuery<CatalogPage<Product>>(
    `/products?${queryParams}`,
  );
  const rowOffset = query.data
    ? (query.data.page - 1) * query.data.page_size
    : 0;
  return (
    <div className="catalog-page sales-page menu-list-page">
      <CatalogHeader
        title={t('catalog.restaurantItems')}
        showDescription={false}
      >
        <>
          <Link className="button button-secondary" to="/settings/storefront">
            <Eye size={15} aria-hidden="true" />
            <span>{t('storefront.publishedProducts')}</span>
          </Link>
          {catalog.tenant.can('catalog.create') && (
            <Link className="button sales-new-sale-btn" to="/menu/new">
              <Plus size={16} aria-hidden="true" />
              <span>{t('catalog.addProduct')}</span>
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
          <CatalogStatusFilter
            value={status}
            onChange={(next) => {
              setStatus(next);
              setPage(1);
            }}
          />
        </div>
        <QueryFeedback
          loading={query.isFetching}
          error={query.error}
          retry={() => void query.refetch()}
        />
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
                    <th scope="col">{t('auth.status')}</th>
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
                      <td>
                        <Tag tone={statusTone(product.status)}>
                          {labelCode(product.status)}
                        </Tag>
                      </td>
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
export function ProductDetailsPage() {
  const { t, labelCode } = useLanguage();

  const { id = '' } = useParams();
  const catalog = useCatalog();
  const query = useCatalogQuery<Product>(`/products/${id}`);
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
        <Link className="button button-secondary" to="/settings/storefront">
          <Eye size={15} aria-hidden="true" />
          <span>{t('storefront.publishedProducts')}</span>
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
                <Package size={40} />
              </span>
              <div>
                <h2>{query.data.name}</h2>
                <Tag tone={statusTone(query.data.status)}>
                  {labelCode(query.data.status)}
                </Tag>
                {query.data.description && <p>{query.data.description}</p>}
                <p>
                  {t('catalog.category')} {query.data.category_name || '—'}
                </p>
              </div>
            </div>
          </Card>
          {query.data.variants.map((variant) => (
            <div key={variant.id}>
              <Card>
                <h2>{variant.name}</h2>
                <dl className="catalog-dl">
                  <dt>{t('common.sku')}</dt>
                  <dd>{variant.sku}</dd>
                  <dt>{t('catalog.costSellingPrice')}</dt>
                  <dd>
                    {variant.cost_price} / {variant.selling_price}{' '}
                    {variant.currency}
                  </dd>
                  <dt>{t('auth.status')}</dt>
                  <dd>
                    <Tag tone={statusTone(variant.status)}>
                      {labelCode(variant.status)}
                    </Tag>
                  </dd>
                  {Object.entries(variant.attributes).map(([key, value]) => (
                    <div className="catalog-dl-row" key={key}>
                      <dt>{key}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
              {catalog.tenant.context?.organization.business_type ===
                'RESTAURANT' &&
                catalog.tenant.context.membership.role === 'OWNER' && (
                  <MenuModifierEditor
                    key={`${catalog.orgID}:${variant.id}`}
                    variant={variant.id}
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
  const units = useTaxonomyOptions('units');
  const error = (edit ? query.error : null) ?? categories.error ?? units.error;
  const pending =
    (edit && query.isPending) || categories.isPending || units.isPending;
  if (pending || error) {
    return (
      <div className="catalog-page menu-content-page">
        <CatalogHeader
          title={t(edit ? 'catalog.editProduct' : 'catalog.addProduct')}
          showDescription={false}
        />
        <QueryFeedback
          loading={
            (edit && query.isFetching) ||
            categories.isFetching ||
            units.isFetching
          }
          error={error}
          retry={() => {
            if (edit && query.error) void query.refetch();
            if (categories.error) void categories.refetch();
            if (units.error) void units.refetch();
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
      units={units.data ?? []}
    />
  );
}
function ProductEditor({
  initial,
  categories,
  units,
}: {
  initial?: Product;
  categories: Parameters<typeof ProductFields>[0]['categories'];
  units: Parameters<typeof VariantFields>[0]['units'];
}) {
  const { t } = useLanguage();

  const catalog = useCatalog();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [value, setValue] = useState<ProductInput>(
    initial ? productInput(initial) : { ...blankProduct },
  );
  const [variants, setVariants] = useState<VariantInput[]>([
    { ...blankVariant },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!initial) {
      const invalid = variants.map(validateVariantInput).find(Boolean);
      if (invalid) {
        setError(invalid);
        return;
      }
    }
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const product = await catalog.request<Product>(
        `/products${initial ? `/${initial.id}` : ''}`,
        initial ? 'PATCH' : 'POST',
        initial ? value : { ...value, variants },
      );
      await catalog.refresh();
      if (initial) {
        setValue(productInput(product));
        setSaved(true);
      } else
        navigate(
          `/menu/${product.id}${params.get('barcode') ? `?barcode=${encodeURIComponent(params.get('barcode')!)}` : ''}`,
        );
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
        title={initial ? t('catalog.editProduct') : t('catalog.addProduct')}
        showDescription={false}
      >
        <Link className="button button-secondary" to="/settings/storefront">
          <Eye size={15} aria-hidden="true" />
          <span>{t('storefront.publishedProducts')}</span>
        </Link>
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
          <h2>{t('catalog.productInformation')}</h2>
          <ProductFields
            value={value}
            change={setValue}
            categories={categories}
            archive={!!initial && catalog.tenant.can('catalog.archive')}
          />
          {!initial && (
            <div className="catalog-variants-section">
              <h2>{t('catalog.variantsSaleItems')}</h2>
              {variants.map((variant, index) => (
                <fieldset className="catalog-variant-fieldset" key={index}>
                  <legend>
                    {t('catalog.variant')} {index + 1}
                  </legend>
                  <VariantFields
                    value={variant}
                    change={(next) =>
                      setVariants((current) =>
                        current.map((item, itemIndex) =>
                          itemIndex === index ? next : item,
                        ),
                      )
                    }
                    units={units}
                  />
                  {variants.length > 1 && (
                    <Button
                      className="button-secondary"
                      onClick={() =>
                        setVariants((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                    >
                      {t('catalog.removeVariant', { number: index + 1 })}
                    </Button>
                  )}
                </fieldset>
              ))}
              <Button
                className="button-secondary"
                disabled={variants.length >= 100}
                onClick={() =>
                  setVariants((current) => [...current, { ...blankVariant }])
                }
              >
                {t('catalog.addAnotherVariant')}
              </Button>
            </div>
          )}
          <p className="notice">
            {t('catalog.skusArePermanentAndCannotBeReused')}
          </p>
          <CatalogError error={error} />
          {saved && <p role="status">{t('catalog.productSaved')}</p>}
          <Button type="submit" disabled={busy || !units.length}>
            {busy ? t('catalog.saving') : t('catalog.saveProduct')}
          </Button>
          {!units.length && (
            <p role="alert">
              {t('catalog.create')}{' '}
              <Link to="/menu/units">{t('catalog.units')}</Link>{' '}
              {t('catalog.beforeAddingProducts')}
            </p>
          )}
        </form>
      </Card>
      {initial && initial.status !== 'ARCHIVED' && (
        <>
          {initial.variants.map((variant) => (
            <VariantEditor
              key={variant.id}
              variant={variant}
              units={units}
              productID={initial.id}
            />
          ))}
          {catalog.tenant.can('catalog.create') && (
            <VariantEditor units={units} productID={initial.id} />
          )}
        </>
      )}
    </div>
  );
}
