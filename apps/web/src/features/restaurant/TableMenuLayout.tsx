import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ReceiptText, ShoppingCart } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import { LanguageSwitcher } from '../../components/ui/LanguageSwitcher';
import { Brand } from '../../components/ui/primitives';
import './table-menu-layout.css';

export function TableMenuLayout({
  children,
  cart,
  orders,
}: {
  children: ReactNode;
  tableLabel?: string;
  cart?: { count: number; open: () => void; expanded: boolean };
  orders?: { count: number; open: () => void; expanded: boolean };
}) {
  const { t, language } = useLanguage();
  const content = useRef<HTMLElement>(null);
  return (
    <div className="table-menu-page">
      <a
        className="skip-link"
        href="#table-menu-content"
        onClick={(event) => {
          // The URL fragment belongs to the scanned table.
          event.preventDefault();
          content.current?.focus();
        }}
      >
        {t('pos.skipToContent')}
      </a>
      <header
        className="table-menu-header"
        aria-label={t('restaurant.tableMenuPage')}
      >
        <div className="table-menu-header-inner">
          <Brand />
          <div className="table-menu-header-actions">
            <LanguageSwitcher />
            {orders && orders.count > 0 && (
              <button
                type="button"
                className="table-menu-orders-link"
                aria-label={t('restaurant.tableQRMyOrdersCount', {
                  count: orders.count,
                })}
                aria-expanded={orders.expanded}
                onClick={orders.open}
              >
                <ReceiptText size={20} aria-hidden="true" />
                <span className="table-menu-orders-text" aria-hidden="true">
                  {t('restaurant.tableQRMyOrders')}
                </span>
              </button>
            )}
            {cart && (
              <button
                type="button"
                className="table-menu-cart-link"
                aria-label={t('shell.cartValue0', { value0: cart.count })}
                aria-expanded={cart.expanded}
                onClick={cart.open}
              >
                <ShoppingCart size={20} aria-hidden="true" />
                {cart.count > 0 && (
                  <span className="customer-cart-count" aria-hidden="true">
                    {cart.count}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      </header>
      <main
        id="table-menu-content"
        className="table-menu-content"
        ref={content}
        tabIndex={-1}
      >
        {children}
      </main>
      <footer className="table-menu-footer">
        <div className="table-menu-footer-inner">
          <small>
            © {new Date().getFullYear()} VELOPOS · Smart POS Platform
          </small>
          <nav
            aria-label={
              language === 'th' ? 'ข้อมูลแพลตฟอร์ม' : 'Platform links'
            }
          >
            <Link to={paths.help}>
              {language === 'th' ? 'เงื่อนไขการให้บริการ' : 'Terms of Service'}
            </Link>
            <span aria-hidden="true">·</span>
            <Link to={paths.help}>
              {language === 'th' ? 'นโยบายความเป็นส่วนตัว' : 'Privacy Policy'}
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
