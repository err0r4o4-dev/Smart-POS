import { useMutation } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  CreditCard,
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
import {
  centsText,
  estimatedLine,
  newTrackingToken,
  storefrontRequest,
  type OnlineOrder,
  type ShopQuote,
} from '../../lib/storefront-api';
import {
  cartLineInput,
  cartLineKey,
  type ConfiguredCartEntry,
} from '../storefront/shop-cart';
import { ShopError } from '../storefront/shop-feedback';
import '../storefront/shop-customer.css';

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const phonePattern = /^[0-9+\-() ]{6,30}$/;

function displayQuantity(value: string) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? String(numeric) : value;
}

export function TableOrderCart({
  items,
  update,
  slug,
  tableToken,
  tableLabel,
  tableName,
  onBack,
}: {
  items: ConfiguredCartEntry[];
  update: (items: ConfiguredCartEntry[]) => void;
  slug?: string;
  tableToken?: string;
  tableLabel: string;
  tableName?: string;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const [staffView, setStaffView] = useState(false);
  const [diningType, setDiningType] = useState<'dine-in' | 'takeaway'>(
    'dine-in',
  );
  const [reviewedQuote, setReviewedQuote] = useState<ShopQuote | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<OnlineOrder | null>(
    null,
  );
  const [customerName, setCustomerName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [customerNote, setCustomerNote] = useState('');
  const [reviewedConfirmed, setReviewedConfirmed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(() => ({
    key: crypto.randomUUID(),
    token: newTrackingToken(),
  }));

  const canCheckout = Boolean(
    slug &&
    tableToken &&
    items.length > 0 &&
    items.every((item) => uuidPattern.test(item.variant_id)),
  );

  const quote = useMutation({
    mutationFn: () =>
      storefrontRequest<ShopQuote & { shipping_fee?: string }>(
        `/${slug}/quote`,
        {
          body: {
            fulfillment: 'PICKUP',
            table_token: tableToken,
            items: items.map(cartLineInput),
          },
        },
      ),
    onSuccess: (result) => {
      setFormError(null);
      setReviewedConfirmed(false);
      setReviewedQuote(result);
    },
  });

  const submission = useMutation({
    mutationFn: () => {
      if (!slug || !tableToken || !reviewedQuote) {
        throw new Error('Table order context is incomplete');
      }
      return storefrontRequest<OnlineOrder>(`/${slug}/orders`, {
        key: attempt.key,
        body: {
          fulfillment: 'PICKUP',
          table_token: tableToken,
          quote_id: reviewedQuote.quote_id,
          customer_name: customerName.trim(),
          contact_phone: contactPhone.trim(),
          customer_note: customerNote.trim(),
          access_token: attempt.token,
          items: items.map(cartLineInput),
        },
      });
    },
    onSuccess: (order) => {
      setSubmittedOrder(order);
      setReviewedQuote(null);
      setFormError(null);
      setAttempt({
        key: crypto.randomUUID(),
        token: newTrackingToken(),
      });
      update([]);
    },
  });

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
    setReviewedQuote(null);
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
    setReviewedQuote(null);
    update(items.filter((item) => cartLineKey(item) !== lineKey));
  };

  const backToTableCart = () => {
    setReviewedQuote(null);
    setFormError(null);
    submission.reset();
  };

  const submitTableOrder = () => {
    if (!customerName.trim() || !phonePattern.test(contactPhone.trim())) {
      setFormError(t('restaurant.tableQRMissingCustomerDetails'));
      return;
    }
    if (!reviewedConfirmed) {
      setFormError(t('restaurant.tableQRMissingConfirmCheck'));
      return;
    }
    setFormError(null);
    submission.mutate();
  };

  const steps = [
    t('restaurant.tableQRStepMenu'),
    t('restaurant.tableQRStepCart'),
    canCheckout || reviewedQuote || submittedOrder
      ? t('restaurant.tableQRStepConfirm')
      : t('restaurant.tableQRStepStaff'),
  ];
  const activeStep =
    submittedOrder || reviewedQuote ? 3 : !canCheckout && staffView ? 3 : 2;

  if (submittedOrder) {
    return (
      <section
        className="shop-cart-page table-qr-cart-page table-qr-review-page"
        aria-labelledby="table-qr-confirmed-heading"
      >
        <div className="table-qr-empty-card table-qr-confirmed-card">
          <CheckCircle2 size={44} aria-hidden="true" />
          <h2 id="table-qr-confirmed-heading" ref={focusHeading} tabIndex={-1}>
            {t('restaurant.tableQROrderSentTitle')}
          </h2>
          <p className="table-qr-confirmed-meta">
            <strong>{tableName || tableLabel}</strong>
            {' · '}
            <span>
              {t('restaurant.tableQROrderNumber')}: #{submittedOrder.number}
            </span>
          </p>
          <p className="table-qr-confirmed-total">
            ฿{moneyText(submittedOrder.estimated_total)}
          </p>
          <p>{t('restaurant.tableQROrderSentHint')}</p>
          <Button
            type="button"
            onClick={() => {
              setSubmittedOrder(null);
              setReviewedQuote(null);
              onBack();
            }}
          >
            {t('restaurant.tableQRBackToMenu')}
          </Button>
        </div>
      </section>
    );
  }

  if (reviewedQuote) {
    return (
      <section
        className="shop-cart-page shop-review-page table-qr-cart-page table-qr-review-page"
        aria-labelledby="table-qr-confirm-heading"
      >
        <div className="shop-page-heading">
          <h2 id="table-qr-confirm-heading" ref={focusHeading} tabIndex={-1}>
            {t('restaurant.tableQRConfirmTitle')}
          </h2>
          <button
            type="button"
            className="shop-secondary-action"
            onClick={backToTableCart}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            {t('restaurant.tableQRBackToCart')}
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

        <p className="table-qr-review-hint">
          {t('restaurant.tableQRConfirmHint')}
        </p>

        <div className="shop-review-layout">
          <section
            className="table-qr-review-card"
            aria-label={t('restaurant.tableQRVerifiedItems')}
          >
            <h3 className="table-qr-review-title">
              <ShoppingBag size={21} aria-hidden="true" />
              <span>{t('restaurant.tableQRVerifiedItems')}</span>
            </h3>

            <p className="customer-cart-store">
              <UtensilsCrossed size={18} aria-hidden="true" />
              <span>
                {tableName || tableLabel}
                {' · '}
                {diningType === 'dine-in'
                  ? t('restaurant.tableQRFulfillmentDineIn')
                  : t('restaurant.tableQRFulfillmentTakeaway')}
              </span>
            </p>

            {reviewedQuote.items.map((item) => (
              <div
                key={item.line_key ?? item.variant_id}
                className="table-qr-review-line"
              >
                <div>
                  <strong>{item.product_name}</strong>
                  <div className="table-qr-review-line-meta">
                    {item.variant_name} · {displayQuantity(item.quantity)}{' '}
                    {item.unit}
                  </div>
                  {item.selected_options?.length ? (
                    <div className="menu-option-summary">
                      {item.selected_options
                        .map((option) => option.option_label)
                        .join(', ')}
                    </div>
                  ) : null}
                </div>
                <strong>฿{moneyText(item.line_total)}</strong>
              </div>
            ))}

            <div className="shop-cart-estimated-total table-qr-verified-total">
              <strong>{t('restaurant.tableQRLatestShopTotal')}</strong>
              <strong className="table-qr-estimated-value">
                ฿{moneyText(reviewedQuote.estimated_total)}
              </strong>
            </div>

            <p className="table-qr-review-payment-note">
              {t('restaurant.tableQRPaymentStatusHint')}
            </p>
          </section>

          <section
            className="table-qr-review-card"
            aria-label={t('restaurant.tableQRCustomerDetails')}
          >
            <h3 className="table-qr-review-title">
              <span>{t('restaurant.tableQRCustomerDetails')}</span>
            </h3>

            <div className="table-qr-review-fields">
              <label className="table-qr-field">
                <span>{t('restaurant.tableQRCustomerName')}</span>
                <input
                  type="text"
                  value={customerName}
                  onChange={(event) => setCustomerName(event.target.value)}
                  disabled={submission.isPending}
                />
              </label>

              <label className="table-qr-field">
                <span>{t('storefront.contactPhone')}</span>
                <input
                  type="tel"
                  value={contactPhone}
                  onChange={(event) => setContactPhone(event.target.value)}
                  disabled={submission.isPending}
                />
              </label>

              <label className="table-qr-field">
                <span>{t('storefront.noteToStore')}</span>
                <textarea
                  rows={3}
                  value={customerNote}
                  onChange={(event) => setCustomerNote(event.target.value)}
                  disabled={submission.isPending}
                />
              </label>

              <label className="table-qr-confirm-checkbox">
                <input
                  type="checkbox"
                  checked={reviewedConfirmed}
                  onChange={(event) =>
                    setReviewedConfirmed(event.target.checked)
                  }
                  disabled={submission.isPending}
                />
                <span>{t('restaurant.tableQRConfirmCheckbox')}</span>
              </label>
            </div>

            {formError && (
              <div className="error-state" role="alert">
                <p>{formError}</p>
              </div>
            )}

            {submission.error && <ShopError error={submission.error} />}

            <div className="table-qr-review-actions">
              <Button
                type="button"
                className="table-qr-primary-cta"
                disabled={submission.isPending}
                onClick={submitTableOrder}
              >
                <span>
                  {submission.isPending
                    ? t('common.loading')
                    : t('restaurant.tableQRConfirmAndSend')}
                </span>
                <ArrowRight size={18} aria-hidden="true" />
              </Button>

              <button
                type="button"
                className="shop-secondary-action table-qr-review-back-btn"
                onClick={backToTableCart}
                disabled={submission.isPending}
              >
                <ArrowLeft size={16} aria-hidden="true" />
                {t('restaurant.tableQRBackToCart')}
              </button>
            </div>
          </section>
        </div>
      </section>
    );
  }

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
                    <small>{tableLabel}</small>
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
              {canCheckout ? (
                <>
                  <div className="table-qr-status-title">
                    <CreditCard size={17} aria-hidden="true" />
                    <span>{t('restaurant.tableQRPaymentStatus')}</span>
                  </div>
                  <div className="table-qr-status-row">
                    <span className="table-qr-status-dot" aria-hidden="true" />
                    <div>
                      <p>{t('restaurant.tableQRPaymentStatusHint')}</p>
                    </div>
                  </div>
                </>
              ) : (
                <>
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
                </>
              )}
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
                <strong>
                  {canCheckout
                    ? t('storefront.estimatedCartTotal')
                    : t('restaurant.tableQREstimate')}
                </strong>
                <strong className="table-qr-estimated-value">
                  ฿{moneyText(centsText(total))}
                </strong>
              </div>
            </div>

            {quote.error && <ShopError error={quote.error} />}

            {canCheckout ? (
              <Button
                type="button"
                className="table-qr-primary-cta"
                disabled={quote.isPending}
                onClick={() => quote.mutate()}
              >
                <span>
                  {quote.isPending
                    ? t('common.loading')
                    : t('storefront.reviewItemsAndLatestTotal')}
                </span>
                <ArrowRight size={18} aria-hidden="true" />
              </Button>
            ) : (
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
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
