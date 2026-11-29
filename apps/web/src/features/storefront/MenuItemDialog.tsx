import { useEffect, useRef, useState } from 'react';
import { Minus, PackageOpen, Plus, ShoppingCart, X } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { exactDecimal, moneyText } from '../../lib/pos-api';
import {
  centsText,
  estimatedLine,
  type ShopModifierChoice,
  type ShopProduct,
} from '../../lib/storefront-api';
import { quantityText, useProductQuantity } from './use-product-quantity';
import './menu-options.css';

type Props = {
  product: ShopProduct | null;
  cartQuantity: string;
  disabled: boolean;
  onAdd: (quantity: string, choices?: ShopModifierChoice[]) => void | boolean;
  onClose: () => void;
};

export function MenuItemDialog(props: Props) {
  if (!props.product) return null;
  // Remount per product so quantity state never leaks between items.
  return (
    <OpenMenuItemDialog
      key={props.product.variant_id}
      {...props}
      product={props.product}
    />
  );
}

function OpenMenuItemDialog({
  product,
  cartQuantity,
  disabled,
  onAdd,
  onClose,
}: Props & { product: ShopProduct }) {
  const { t, language } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [imageFailed, setImageFailed] = useState(false);
  const [selection, setSelection] = useState<Record<string, string[]>>({});
  const groups = product.modifier_groups ?? [];
  const choices = groups.flatMap((group) => {
    const ids = selection[group.id] ?? [];
    return ids.length ? [{ group_id: group.id, option_ids: ids }] : [];
  });
  const extras = groups.reduce(
    (total, group) =>
      total +
      group.options.reduce(
        (sum, option) =>
          sum +
          (selection[group.id]?.includes(option.id)
            ? (exactDecimal(option.extra_price) ?? 0n)
            : 0n),
        0n,
      ),
    0n,
  );
  const choicesValid = groups.every((group) => {
    const count = selection[group.id]?.length ?? 0;
    return count >= group.min_choices && count <= group.max_choices;
  });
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
  } = useProductQuantity(product, cartQuantity);
  const titleId = `menu-item-${product.variant_id}`;
  const inputId = `${titleId}-quantity`;
  const errorId = `${titleId}-error`;
  const blocked = disabled || !ready || product.is_sold_out === true;
  const shownPrice = groups.length
    ? estimatedLine(
        centsText((exactDecimal(product.unit_price) ?? 0n) + extras),
        quantity,
      )
    : null;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    const closed = () => onClose();
    element.addEventListener('close', closed);
    return () => element.removeEventListener('close', closed);
  }, [onClose]);

  const close = () => {
    if (dialog.current?.open) dialog.current.close();
    else onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="customer-menu-dialog"
      aria-labelledby={titleId}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === event.currentTarget) close();
      }}
    >
      <button
        type="button"
        className="customer-menu-close"
        aria-label={t('storefront.customer.menuClose')}
        onClick={close}
      >
        <X size={20} aria-hidden="true" />
      </button>
      <div className="customer-menu-dialog-body">
        <div className="customer-menu-media">
          {product.image_url && !imageFailed ? (
            <img
              src={product.image_url}
              alt={product.product_name}
              referrerPolicy="no-referrer"
              onError={() => setImageFailed(true)}
            />
          ) : (
            <div className="catalog-product-placeholder">
              <PackageOpen size={48} strokeWidth={1.2} aria-hidden="true" />
              <span>{t('catalog.noProductImageYet')}</span>
            </div>
          )}
        </div>
        <div className="customer-menu-info">
          {product.category_name && (
            <span className="customer-menu-category">
              {product.category_name}
            </span>
          )}
          <h2 id={titleId}>{product.product_name}</h2>
          {product.variant_name &&
            product.variant_name !== product.product_name && (
              <p className="customer-menu-variant">{product.variant_name}</p>
            )}
          <strong className="customer-menu-price" aria-live="polite">
            ฿
            {shownPrice === null
              ? moneyText(product.unit_price)
              : centsText(shownPrice)}
          </strong>
          {product.is_sold_out ? (
            <p className="customer-menu-state">{t('storefront.soldOut')}</p>
          ) : (
            !ready && (
              <p className="customer-menu-state">
                {t('storefront.productUnavailableForSale')}
              </p>
            )
          )}
          {groups.map((group) => {
            const selected = selection[group.id] ?? [];
            const hintId = `${titleId}-group-${group.id}`;
            return (
              <fieldset
                key={group.id}
                className="menu-option-group"
                aria-describedby={hintId}
              >
                <legend>{group.label}</legend>
                <p id={hintId}>
                  {language === 'th'
                    ? group.min_choices
                      ? `เลือก ${group.min_choices}–${group.max_choices} รายการ`
                      : `ไม่บังคับ · เลือกได้สูงสุด ${group.max_choices} รายการ`
                    : group.min_choices
                      ? `Choose ${group.min_choices}–${group.max_choices}`
                      : `Optional · choose up to ${group.max_choices}`}
                </p>
                {group.options.map((option) => {
                  const checked = selected.includes(option.id);
                  return (
                    <label key={option.id} className="menu-option-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={
                          blocked ||
                          (!checked &&
                            (group.max_choices === 0 ||
                              (group.max_choices > 1 &&
                                selected.length >= group.max_choices)))
                        }
                        onChange={() =>
                          setSelection((current) => ({
                            ...current,
                            [group.id]: checked
                              ? selected.filter((id) => id !== option.id)
                              : group.max_choices === 1
                                ? [option.id]
                                : [...selected, option.id],
                          }))
                        }
                      />
                      <span>{option.label}</span>
                      {option.extra_price !== '0.00' && (
                        <span>+฿{moneyText(option.extra_price)}</span>
                      )}
                    </label>
                  );
                })}
                {group.options.length < group.min_choices && (
                  <p role="status">
                    {language === 'th'
                      ? 'ตัวเลือกที่จำเป็นหมดชั่วคราว'
                      : 'A required option is unavailable'}
                  </p>
                )}
              </fieldset>
            );
          })}
        </div>
      </div>
      <div className="customer-menu-footer">
        <div className="customer-menu-actions">
          <div className="catalog-quantity">
            <button
              type="button"
              className="button"
              aria-label={t('storefront.decreaseQuantityForValue0', {
                value0: product.product_name,
              })}
              disabled={blocked || units === null || units <= step}
              onClick={() => {
                if (units !== null) setQuantity(quantityText(units - step));
              }}
            >
              <Minus size={15} aria-hidden="true" />
            </button>
            <label className="sr-only" htmlFor={inputId}>
              {t('pos.quantity')} {product.product_name}
            </label>
            <input
              id={inputId}
              type="number"
              inputMode={whole ? 'numeric' : 'decimal'}
              min={quantityText(step)}
              max={quantityText(remaining > 0n ? remaining : 0n)}
              step={quantityText(step)}
              value={quantity}
              disabled={blocked || remaining < step}
              aria-invalid={!valid && ready && remaining >= step}
              aria-describedby={
                !valid && ready && remaining >= step ? errorId : undefined
              }
              onChange={(event) => setQuantity(event.target.value)}
            />
            <button
              type="button"
              className="button"
              aria-label={t('storefront.increaseQuantityForValue02', {
                value0: product.product_name,
              })}
              disabled={blocked || units === null || units + step > remaining}
              onClick={() => {
                if (units !== null) setQuantity(quantityText(units + step));
              }}
            >
              <Plus size={15} aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            className="button customer-menu-add"
            disabled={blocked || !valid || !choicesValid}
            onClick={() => {
              const added = choices.length
                ? onAdd(quantity, choices)
                : onAdd(quantity);
              if (added !== false) close();
            }}
          >
            <ShoppingCart size={18} aria-hidden="true" />
            {t('storefront.addToCart')}
          </button>
        </div>
        {!valid && ready && remaining >= step && (
          <small id={errorId} className="catalog-quantity-error">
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
    </dialog>
  );
}
