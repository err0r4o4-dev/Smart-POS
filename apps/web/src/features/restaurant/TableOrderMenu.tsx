import { useCallback, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardList,
  Minus,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { useLanguage } from '../../app/language';
import { Button } from '../../components/ui/primitives';
import { exactDecimal, MAX_LINE_QUANTITY, moneyText } from '../../lib/pos-api';
import { centsText, estimatedLine } from '../../lib/storefront-api';
import { cartLineKey, type ConfiguredCartEntry } from '../storefront/shop-cart';
import '../storefront/shop-customer.css';

export function TableOrderCart({
  items,
  update,
  tableLabel,
  tableName,
  onBack,
}: {
  items: ConfiguredCartEntry[];
  update: (items: ConfiguredCartEntry[]) => void;
  tableLabel: string;
  tableName?: string;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const [staffView, setStaffView] = useState(false);
  const [diningType, setDiningType] = useState<'dine-in' | 'takeaway'>(
    'dine-in',
  );

  const focusHeading = useCallback((node: HTMLHeadingElement | null) => {
    node?.focus();
  }, []);

  const lines = items.map((item) => ({
    key: cartLineKey(item),
    item,
    cents: estimatedLine(item.unit_price, item.quantity) ?? 0n,
  }));
  const total = lines.reduce((sum, line) => sum + line.cents, 0n);
  const totalCount = items.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0,
  );

  const changeQuantity = (lineKey: string, quantity: string, delta: bigint) => {
    const next = (exactDecimal(quantity, 3) ?? 0n) + delta;
    if (next > MAX_LINE_QUANTITY) return;
    update(
      items.flatMap((item) =>
        cartLineKey(item) !== lineKey
          ? [item]
          : next > 0n
            ? [{ ...item, quantity: String(next / 1000n) }]
            : [],
      ),
    );
  };

  const removeLine = (lineKey: string) => {
    update(items.filter((item) => cartLineKey(item) !== lineKey));
  };

  const steps = [
    t('restaurant.tableQRStepMenu'),
    t('restaurant.tableQRStepCart'),
    t('restaurant.tableQRStepStaff'),
  ];
  const activeStep = staffView ? 3 : 2;

  return (
    <section
      className="shop-cart-page table-qr-cart-page"
      aria-labelledby="table-qr-cart-heading"
    >
      <div className="shop-page-heading">
        <h2 id="table-qr-cart-heading" ref={focusHeading} tabIndex={-1}>
          {t('restaurant.tableQRCart')}
        </h2>
        <button
          type="button"
          className="shop-secondary-action"
          onClick={onBack}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          {t('restaurant.tableQRBackToMenu')}
        </button>
      </div>

      <nav
        className="shop-order-steps"
        aria-label={t('restaurant.tableQRStepsLabel')}
      >
        <ol>
          {steps.map((label, index) => {
            const stepNumber = index + 1;
            const complete = stepNumber < activeStep;
            const current = stepNumber === activeStep;
            return (
              <li
                key={label}
                aria-current={current ? 'step' : undefined}
                data-complete={complete}
              >
                <span className="shop-step-number" aria-hidden="true">
                  {complete ? <Check size={16} /> : stepNumber}
                </span>
                <span>{label}</span>
              </li>
            );
          })}
        </ol>
      </nav>

      {lines.length === 0 ? (
        <div className="table-qr-empty-card">
          <ShoppingCart size={38} aria-hidden="true" />
          <p>{t('restaurant.tableQRCartEmpty')}</p>
          <Button type="button" onClick={onBack}>
            {t('restaurant.tableQRChooseMenu')}
          </Button>
        </div>
      ) : (
        <div className="shop-cart-layout">
          <section
            className="shop-cart-products table-qr-cart-products"
            aria-label={t('storefront.cartItems')}
          >
            <p className="customer-cart-store">
              <UtensilsCrossed size={18} aria-hidden="true" />
              {tableName || tableLabel}
            </p>

            {lines.map(({ key, item, cents }) => {
              const variant =
                item.variant_name && item.variant_name !== item.product_name
                  ? item.variant_name
                  : '';
              const label = variant
                ? item.product_name + ' (' + variant + ')'
                : item.product_name;
              const optionsText = item.optionLabels?.length
                ? item.optionLabels.join(', ')
                : '';

              return (
                <article key={key} className="shop-cart-product">
                  <div className="shop-cart-product-media">
                    {item.image_url ? (
                      <img src={item.image_url} alt={item.product_name} />
                    ) : (
                      <div className="shop-cart-product-fallback">
                        <UtensilsCrossed size={24} aria-hidden="true" />
                      </div>
                    )}
                  </div>

                  <div className="shop-cart-product-content">
                    <div className="table-qr-product-info">
                      <h3>{item.product_name}</h3>
                      {variant && (
                        <p className="table-qr-product-variant">{variant}</p>
                      )}
                      {optionsText && (
                        <p className="menu-option-summary">{optionsText}</p>
                      )}
                      <p className="table-qr-unit-price">
                        <strong>฿{moneyText(item.unit_price)}</strong>
                        {item.unit ? <span> / {item.unit}</span> : null}
                      </p>
                    </div>

                    <div className="shop-cart-line-actions">
                      {!staffView && (
                        <button
                          type="button"
                          className="shop-cart-remove-button"
                          onClick={() => removeLine(key)}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                          <span>{t('restaurant.tableQRRemoveItem')}</span>
                        </button>
                      )}

                      {staffView ? (
                        <span className="table-qr-staff-qty">
                          × {Number(item.quantity)}
                        </span>
                      ) : (
                        <div className="shop-cart-quantity-control table-qr-quantity-control">
                          <button
                            type="button"
                            className="shop-cart-quantity-button table-qr-quantity-button"
                            aria-label={t(
                              'storefront.decreaseQuantityForValue0',
                              { value0: label },
                            )}
                            onClick={() =>
                              changeQuantity(key, item.quantity, -1000n)
                            }
                          >
                            <Minus size={17} aria-hidden="true" />
                          </button>
                          <span className="table-qr-quantity-value">
                            {Number(item.quantity)}
                          </span>
                          <button
                            type="button"
                            className="shop-cart-quantity-button table-qr-quantity-button"
                            aria-label={t(
                              'storefront.increaseQuantityForValue02',
                              { value0: label },
                            )}
                            disabled={
                              (exactDecimal(item.quantity, 3) ?? 0n) >=
                              MAX_LINE_QUANTITY
                            }
                            onClick={() =>
                              changeQuantity(key, item.quantity, 1000n)
                            }
                          >
                            <Plus size={17} aria-hidden="true" />
                          </button>
                        </div>
                      )}

                      <div className="table-qr-line-total">
                        <small>{t('restaurant.tableQRLineTotal')}</small>
                        <strong>฿{moneyText(centsText(cents))}</strong>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}

            {!staffView && (
              <button
                type="button"
                className="customer-cart-add-more table-qr-add-more"
                onClick={onBack}
              >
                {t('restaurant.tableQRAddMore')}
              </button>
            )}
          </section>

          <aside className="shop-cart-summary table-qr-summary">
            <div className="table-qr-summary-block">
              <h3
                id="table-qr-fulfillment-title"
                className="table-qr-summary-heading"
              >
                <UtensilsCrossed size={21} aria-hidden="true" />
                <span>{t('storefront.customer.fulfillmentTitle')}</span>
              </h3>
              <div
                className="customer-fulfillment-options"
                role="group"
                aria-labelledby="table-qr-fulfillment-title"
              >
                <button
                  type="button"
                  className="customer-fulfillment-option"
                  aria-pressed={diningType === 'dine-in'}
                  disabled={staffView}
                  onClick={() => setDiningType('dine-in')}
                >
                  <UtensilsCrossed size={18} aria-hidden="true" />
                  <span className="table-qr-fulfillment-text">
                    <span>{t('restaurant.tableQRFulfillmentDineIn')}</span>
                    {(tableName || tableLabel) && (
                      <small className="table-qr-fulfillment-sub">
                        {tableLabel}
                      </small>
                    )}
                  </span>
                  {diningType === 'dine-in' && (
                    <Check
                      size={16}
                      className="customer-fulfillment-check"
                      aria-hidden="true"
                    />
                  )}
                </button>
                <button
                  type="button"
                  className="customer-fulfillment-option"
                  aria-pressed={diningType === 'takeaway'}
                  disabled={staffView}
                  onClick={() => setDiningType('takeaway')}
                >
                  <ShoppingBag size={18} aria-hidden="true" />
                  <span className="table-qr-fulfillment-text">
                    <span>{t('restaurant.tableQRFulfillmentTakeaway')}</span>
                  </span>
                  {diningType === 'takeaway' && (
                    <Check
                      size={16}
                      className="customer-fulfillment-check"
                      aria-hidden="true"
                    />
                  )}
                </button>
              </div>
            </div>

            <div className="table-qr-status-box">
              <div className="table-qr-status-title">
                <ClipboardList size={17} aria-hidden="true" />
                <span>{t('restaurant.tableQROrderStatus')}</span>
              </div>
              <div className="table-qr-status-row">
                <span className="table-qr-status-dot" aria-hidden="true" />
                <div>
                  <strong>{t('restaurant.tableQRNotSent')}</strong>
                  <p>
                    {staffView
                      ? t('restaurant.tableQRStaffViewHint')
                      : t('restaurant.tableQRStaffOrder')}
                  </p>
                </div>
              </div>
            </div>

            <div className="table-qr-summary-totals">
              <h3>{t('restaurant.tableQRSummaryTitle')}</h3>
              <div className="table-qr-summary-row">
                <span>
                  {t('restaurant.tableQRItemCount', { count: totalCount })}
                </span>
                <span className="table-qr-summary-amount">
                  ฿{moneyText(centsText(total))}
                </span>
              </div>
              <div className="table-qr-summary-row">
                <span>{t('restaurant.tableQRDiscount')}</span>
                <span>—</span>
              </div>
              <div className="shop-cart-estimated-total" role="status">
                <strong>{t('restaurant.tableQREstimate')}</strong>
                <strong className="table-qr-estimated-value">
                  ฿{moneyText(centsText(total))}
                </strong>
              </div>
            </div>

            <Button
              type="button"
              className="table-qr-primary-cta"
              onClick={() => setStaffView((prev) => !prev)}
            >
              <span>
                {staffView
                  ? t('restaurant.tableQRBackToEdit')
                  : t('restaurant.tableQRShowStaff')}
              </span>
              {!staffView && <ArrowRight size={18} aria-hidden="true" />}
            </Button>
          </aside>
        </div>
      )}
    </section>
  );
}
