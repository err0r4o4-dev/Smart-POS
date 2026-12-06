import { useLanguage } from '../../app/language';
import { useEffect, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '../../app/WorkspaceNavigation';
import { useWorkspaceNavigate as useNavigate } from '../../app/useWorkspaceNavigate';
import { useQuery } from '@tanstack/react-query';
import { ShoppingCart } from 'lucide-react';
import { Button, Card } from '../../components/ui/primitives';
import { StandardPageHeader } from '../../components/ui/StandardPage';
import { QueryFeedback } from '../../components/feedback/QueryFeedback';
import {
  posRequest,
  moneyText,
  adjustQuantity,
  exactDecimal,
  isKnownStockPolicy,
  hasValidCartStockPolicy,
  MAX_LINE_QUANTITY,
  type POSPage,
  type POSItem,
  type POSCart,
} from '../../lib/pos-api';
import { usePOS } from './POSContext';
import { CustomerPicker } from '../customers/CustomerPicker';
import { CartBatchPicker, type BatchSelection } from '../quality/BatchPicker';

export function POSTerminalPage() {
  const { t } = useLanguage();

  const pos = usePOS();
  const invalidCartPolicy = !!pos.cart && !hasValidCartStockPolicy(pos.cart);
  const hasCart = !!pos.cart;
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('');
  const scanner = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F2' && hasCart) {
        event.preventDefault();
        scanner.current?.focus();
        scanner.current?.select();
      } else if (event.key === 'F4') {
        event.preventDefault();
        navigate('/pos/held-carts');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasCart, navigate]);
  const products = useQuery({
    queryKey: [
      'tenant',
      pos.user,
      pos.org,
      'pos',
      pos.branch,
      'products',
      pos.terminal?.id,
      submitted,
      category,
    ],
    queryFn: ({ signal }) =>
      posRequest<POSPage<POSItem>>(
        pos.org,
        `/pos/products?terminal_id=${pos.terminal?.id}&search=${encodeURIComponent(submitted)}&category_id=${category}`,
        { signal },
      ),
    enabled: hasCart && !!pos.terminal,
  });
  const categories = useQuery({
    queryKey: ['tenant', pos.user, pos.org, 'pos-categories'],
    queryFn: ({ signal }) =>
      posRequest<POSPage<{ id: string; name: string }>>(
        pos.org,
        '/categories?page_size=100',
        { signal },
      ),
    enabled: hasCart,
  });
  const add = async (item: POSItem) => {
    const cart = pos.cart;
    if (
      !cart ||
      !pos.shift ||
      !pos.terminal ||
      invalidCartPolicy ||
      cart.stock_policy !== item.stock_policy ||
      !item.saleable ||
      !isKnownStockPolicy(item.stock_policy) ||
      (item.stock_policy !== 'MENU_ONLY' &&
        (exactDecimal(item.available ?? '', 3) ?? 0n) <= 0n)
    )
      return;
    const items = cart.items.map((value) => ({
      variant_id: value.variant_id,
      quantity: value.quantity,
      batch_id: value.batch_id,
      batch_verified: value.batch_verified,
    }));
    const current = items.find((value) => value.variant_id === item.variant_id);
    if (current) {
      const quantity = exactDecimal(current.quantity, 3);
      if (quantity === null || quantity + 1000n > MAX_LINE_QUANTITY) {
        pos.setMessage(t('pos.quantityMustBeGreaterThan0With'));
        return;
      }
      current.quantity = adjustQuantity(current.quantity, 1000n);
    } else
      items.push({
        variant_id: item.variant_id,
        quantity: '1',
        batch_id: null,
        batch_verified: false,
      });
    await pos.mutate(
      `/pos/carts/${cart.id}`,
      { revision: cart.revision, items },
      'PATCH',
    );
    scanner.current?.focus();
  };
  const scan = async () => {
    if (!barcode.trim() || !pos.terminal) return;
    try {
      const result = await posRequest<POSPage<POSItem>>(
        pos.org,
        `/pos/barcodes/${encodeURIComponent(barcode.trim())}?terminal_id=${pos.terminal.id}`,
      );
      const item = result.items[0];
      if (!item?.saleable) {
        pos.setMessage(t('pos.thisProductIsUnavailableForSale'));
        return;
      }
      await add(item);
      setBarcode('');
    } catch {
      pos.setMessage(t('pos.barcodeNotFoundInCatalogProductsAre'));
    }
  };
  return (
    <>
      <StandardPageHeader
        icon={<ShoppingCart size={24} />}
        title={t('pos.existingCart')}
        description={
          hasCart ? t('pos.stockShowsRecordedBalancesAtTheSelling') : undefined
        }
      />
      {!hasCart && !pos.loading && !pos.error && (
        <Card>
          <p>{t('pos.noExistingCart')}</p>
          <Link to="/pos/held-carts">{t('pos.heldCarts')}</Link>
        </Card>
      )}
      {hasCart && (
        <>
      {!pos.shift && (
        <p className="notice">
          {t('pos.youMust')}{' '}
          <Link to="/pos/shifts/open">{t('pos.openYourRegisterShift')}</Link>{' '}
          {t('pos.beforeSelling')}
        </p>
      )}
      <div className="pos-grid">
        <Card className="product-panel">
          <form
            className="pos-search"
            onSubmit={(event) => {
              event.preventDefault();
              void scan();
            }}
          >
            <label>
              {t('pos.scanBarcode')}
              <span
                className="shortcut-badge"
                title={t('pos.pressF2ToFocusThisField')}
              >
                F2
              </span>
              <input
                ref={scanner}
                aria-label={t('pos.scanBarcode')}
                value={barcode}
                onChange={(event) => setBarcode(event.target.value)}
                placeholder={t('pos.scanAndPressEnter')}
                autoComplete="off"
                disabled={pos.busy}
              />
            </label>
            <Button type="submit" disabled={pos.busy || !pos.shift}>
              {t('pos.addByBarcode')}
            </Button>
          </form>
          <form
            className="pos-search"
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(search);
            }}
          >
            <label>
              {t('common.searchProducts')}
              <input
                aria-label={t('common.searchProducts')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('pos.nameSku')}
              />
            </label>
            <Button type="submit">{t('customers.search')}</Button>
          </form>
          <label>
            {t('catalog.categories')}
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="">{t('pos.allCategories')}</option>
              {categories.data?.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <QueryFeedback
            loading={products.isFetching || categories.isFetching}
            error={products.error ?? categories.error}
            retry={() => {
              void products.refetch();
              void categories.refetch();
            }}
          />
          <div className="pos-products">
            {products.data?.items.map((item) => (
              <article className="pos-product" key={item.variant_id}>
                <h3>{item.product_name}</h3>
                <p>
                  {item.variant_name} · {item.sku}
                </p>
                <strong>
                  {moneyText(item.unit_price)} {t('pos.thb')} {item.unit}
                </strong>
                <small>
                  {item.stock_policy !== 'MENU_ONLY' && (
                    <>
                      {t('pos.available')} {item.available ?? '—'} ·{' '}
                    </>
                  )}
                  {item.product_status}/{item.variant_status}
                </small>
                <Button
                  disabled={
                    pos.busy ||
                    invalidCartPolicy ||
                    !pos.shift ||
                    !item.saleable ||
                    (!!pos.cart &&
                      pos.cart.stock_policy !== item.stock_policy) ||
                    !isKnownStockPolicy(item.stock_policy) ||
                    (item.stock_policy !== 'MENU_ONLY' &&
                      (exactDecimal(item.available ?? '', 3) ?? 0n) <= 0n)
                  }
                  onClick={() => void add(item)}
                >
                  {t('pos.add')} {item.sku}
                </Button>
              </article>
            ))}
          </div>
          {products.data?.total === 0 && <p>{t('pos.noProductsFound')}</p>}
          <p>
            {t('pos.showing')} {products.data?.items.length ?? 0} {t('pos.of')}{' '}
            {products.data?.total ?? 0} {t('pos.itemsUseSearchToNarrowResults')}
          </p>
        </Card>
        <Card className="cart-panel">
          <CartPanel />
          <Button
            disabled={
              !pos.cart?.items.length ||
              !pos.shift ||
              pos.busy ||
              invalidCartPolicy
            }
            onClick={() => navigate('/pos/checkout')}
          >
            {t('pos.goToCheckout')}
          </Button>
        </Card>
      </div>
        </>
      )}
    </>
  );
}

function CartPanel() {
  const { t } = useLanguage();

  const pos = usePOS();
  const cart = pos.cart;
  const invalidCartPolicy = !!cart && !hasValidCartStockPolicy(cart);
  const update = async (
    variantID: string,
    quantity: string,
    batch?: BatchSelection,
  ) => {
    if (!cart || invalidCartPolicy) return;
    const amount = exactDecimal(quantity, 3);
    const selected = cart.items.find((item) => item.variant_id === variantID);
    if (
      amount === null ||
      amount <= 0n ||
      amount > MAX_LINE_QUANTITY ||
      (selected &&
        ['COUNT', 'PACKAGING'].includes(selected.unit_type) &&
        amount % 1000n !== 0n)
    ) {
      pos.setMessage(t('pos.quantityMustBeGreaterThan0With'));
      return;
    }
    if (
      selected?.stock_policy === 'TRACKED' &&
      amount > (exactDecimal(selected.available ?? '', 3) ?? 0n)
    ) {
      pos.setMessage(t('pos.insufficientStockAvailable'));
      return;
    }
    await pos.mutate(
      `/pos/carts/${cart.id}`,
      {
        revision: cart.revision,
        items: cart.items.map((item) => ({
          variant_id: item.variant_id,
          quantity: item.variant_id === variantID ? quantity : item.quantity,
          batch_id:
            item.variant_id === variantID && batch
              ? batch.batch_id
              : item.batch_id,
          batch_verified:
            item.variant_id === variantID && batch
              ? batch.batch_verified
              : item.batch_verified,
        })),
      },
      'PATCH',
    );
  };
  const remove = async (variantID: string) => {
    if (cart && !invalidCartPolicy)
      await pos.mutate(
        `/pos/carts/${cart.id}`,
        {
          revision: cart.revision,
          items: cart.items
            .filter((item) => item.variant_id !== variantID)
            .map((item) => ({
              variant_id: item.variant_id,
              quantity: item.quantity,
              batch_id: item.batch_id,
              batch_verified: item.batch_verified,
            })),
        },
        'PATCH',
      );
  };
  return (
    <>
      <h2>{t('pos.shoppingCart')}</h2>
      {invalidCartPolicy && (
        <div role="alert">
          <p>{t('pos.cartPolicyRefresh')}</p>
          <Button onClick={() => void pos.refresh()}>
            {t('pos.refreshCart')}
          </Button>
        </div>
      )}
      <CustomerPicker />
      {!cart?.items.length && <p>{t('pos.yourCartIsEmpty')}</p>}
      {cart?.items.map((item) => (
        <div className="pos-cart-item" key={item.variant_id}>
          <h3>{item.product_name}</h3>
          {item.stock_policy !== 'MENU_ONLY' && (
            <CartBatchPicker
              key={`${item.variant_id}:${cart.revision}`}
              variant={item.variant_id}
              location={pos.terminal?.stock_location_id}
              label={`Batch/Lot ${item.sku}`}
              sellableOnly
              initial={{
                batch_id: item.batch_id ?? null,
                batch_verified: item.batch_verified ?? false,
              }}
              busy={pos.busy || invalidCartPolicy}
              save={(batch) => update(item.variant_id, item.quantity, batch)}
            />
          )}
          <small>
            {item.sku} · {item.unit} · {moneyText(item.unit_price)}{' '}
            {t('loyalty.thb')}
          </small>
          <div className="pos-quantity">
            <Button
              aria-label={t('pos.decreaseValue0', { value0: item.sku })}
              disabled={pos.busy || invalidCartPolicy}
              onClick={() =>
                void update(
                  item.variant_id,
                  adjustQuantity(item.quantity, -1000n),
                )
              }
            >
              −
            </Button>
            <QuantityInput
              key={`${item.variant_id}:${cart.revision}`}
              item={item}
              disabled={pos.busy || invalidCartPolicy}
              update={(quantity) => void update(item.variant_id, quantity)}
            />
            <Button
              aria-label={t('pos.increaseQuantityForValue0', {
                value0: item.sku,
              })}
              disabled={pos.busy || invalidCartPolicy}
              onClick={() =>
                void update(
                  item.variant_id,
                  adjustQuantity(item.quantity, 1000n),
                )
              }
            >
              +
            </Button>
            <Button
              aria-label={t('pos.deleteValue0', { value0: item.sku })}
              disabled={pos.busy || invalidCartPolicy}
              onClick={() => void remove(item.variant_id)}
            >
              {t('pos.delete')}
            </Button>
          </div>
          <strong>
            {moneyText(item.line_total)} {t('loyalty.thb')}
          </strong>
          {item.price_changed && (
            <p role="status">
              {t('pos.priceChangedFrom')} {item.previous_price}{' '}
              {t('pos.reviewAndUpdateTheCart')}
            </p>
          )}
          {!item.saleable && (
            <p>{t('pos.productUnavailableRemoveItFromTheCart')}</p>
          )}
          {item.stock_policy !== 'MENU_ONLY' &&
            (exactDecimal(item.available ?? '', 3) ?? 0n) <
              (exactDecimal(item.quantity, 3) ?? 0n) && (
              <p>
                {t('pos.insufficientStockAvailable')} {item.available}
              </p>
            )}
        </div>
      ))}
      <div className="checkout-summary">
        <span>{t('pos.totalNoDiscountNoSeparateTaxCalculation')}</span>
        <strong>
          {moneyText(cart?.total ?? '0.00')} {t('loyalty.thb')}
        </strong>
        <Button
          disabled={!cart?.items.length || pos.busy || invalidCartPolicy}
          onClick={() =>
            void (async () => {
              if (!cart) return;
              const result = await pos.mutate<POSCart>(
                `/pos/carts/${cart.id}/hold`,
                { revision: cart.revision },
              );
              if (result) {
                pos.setCart('');
                pos.setMessage(t('pos.cartHeldStockNotReserved'));
              }
            })()
          }
        >
          {t('pos.holdCart')}
        </Button>
        <Button
          disabled={!cart?.items.length || pos.busy || invalidCartPolicy}
          onClick={() =>
            cart &&
            void pos.mutate(
              `/pos/carts/${cart.id}`,
              { revision: cart.revision, items: [] },
              'PATCH',
            )
          }
        >
          {t('pos.clearCart')}
        </Button>
        {cart?.review_required && (
          <Button
            disabled={pos.busy || invalidCartPolicy}
            onClick={() =>
              void pos.mutate(
                `/pos/carts/${cart.id}`,
                {
                  revision: cart.revision,
                  items: cart.items.map((item) => ({
                    variant_id: item.variant_id,
                    quantity: item.quantity,
                    batch_id: item.batch_id,
                    batch_verified: item.batch_verified,
                  })),
                },
                'PATCH',
              )
            }
          >
            {t('pos.acceptCurrentPricesAndRecheck')}
          </Button>
        )}
      </div>
    </>
  );
}
function QuantityInput({
  item,
  disabled,
  update,
}: {
  item: POSItem;
  disabled: boolean;
  update: (value: string) => void;
}) {
  const { t } = useLanguage();

  const [value, setValue] = useState(item.quantity);
  return (
    <input
      aria-label={t('pos.quantityForValue0', { value0: item.sku })}
      inputMode="decimal"
      value={value}
      disabled={disabled}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (value !== item.quantity) update(value);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}
