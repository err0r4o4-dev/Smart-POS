import { useCallback } from 'react';
import { Minus, Plus } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { Button } from '../../components/ui/primitives';
import { exactDecimal, MAX_LINE_QUANTITY, moneyText } from '../../lib/pos-api';
import { centsText, estimatedLine } from '../../lib/storefront-api';
import type { ConfiguredCartEntry } from '../storefront/shop-cart';

export function TableOrderCart({
  items,
  update,
  tableLabel,
  onBack,
}: {
  items: ConfiguredCartEntry[];
  update: (items: ConfiguredCartEntry[]) => void;
  tableLabel: string;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const focusHeading = useCallback((node: HTMLHeadingElement | null) => {
    node?.focus();
  }, []);
  const lines = items.map((item) => ({
    item,
    cents: estimatedLine(item.unit_price, item.quantity) ?? 0n,
  }));
  const total = lines.reduce((sum, line) => sum + line.cents, 0n);
  const changeQuantity = (id: string, quantity: string, delta: bigint) => {
    const next = (exactDecimal(quantity, 3) ?? 0n) + delta;
    if (next > MAX_LINE_QUANTITY) return;
    update(
      items.flatMap((item) =>
        item.variant_id !== id
          ? [item]
          : next > 0n
            ? [{ ...item, quantity: String(next / 1000n) }]
            : [],
      ),
    );
  };

  return (
    <section className="table-qr-menu" aria-labelledby="table-qr-cart-heading">
      <div className="table-qr-order-toolbar">
        <div>
          <h2 id="table-qr-cart-heading" ref={focusHeading} tabIndex={-1}>
            {t('restaurant.tableQRCart')}
          </h2>
          <p className="table-qr-context">{tableLabel}</p>
        </div>
        <Button className="button-secondary" onClick={onBack}>
          {t('restaurant.tableQRBackToMenu')}
        </Button>
      </div>
      {lines.length === 0 ? (
        <p>{t('restaurant.tableQRCartEmpty')}</p>
      ) : (
        <>
          <p>{t('restaurant.tableQRStaffOrder')}</p>
          <ul>
            {lines.map(({ item, cents }) => {
              const variant =
                item.variant_name !== item.product_name
                  ? item.variant_name
                  : '';
              const label = variant
                ? item.product_name + ' (' + variant + ')'
                : item.product_name;
              return (
                <li key={item.variant_id}>
                  <span>
                    <strong>{item.product_name}</strong>
                    {variant && <small>{variant}</small>}
                  </span>
                  <div className="table-qr-menu-action">
                    <strong>฿{moneyText(centsText(cents))}</strong>
                    <div className="table-qr-stepper">
                      <Button
                        className="button-secondary"
                        aria-label={t('storefront.decreaseQuantityForValue0', {
                          value0: label,
                        })}
                        onClick={() =>
                          changeQuantity(item.variant_id, item.quantity, -1000n)
                        }
                      >
                        <Minus size={16} aria-hidden="true" />
                      </Button>
                      <span>{Number(item.quantity)}</span>
                      <Button
                        className="button-secondary"
                        aria-label={t('storefront.increaseQuantityForValue02', {
                          value0: label,
                        })}
                        disabled={
                          (exactDecimal(item.quantity, 3) ?? 0n) >=
                          MAX_LINE_QUANTITY
                        }
                        onClick={() =>
                          changeQuantity(item.variant_id, item.quantity, 1000n)
                        }
                      >
                        <Plus size={16} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="table-qr-estimate" role="status">
            <span>{t('restaurant.tableQREstimate')}</span>
            <strong>฿{moneyText(centsText(total))}</strong>
          </div>
        </>
      )}
    </section>
  );
}
