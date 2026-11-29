import { useRef, type ReactNode } from 'react';
import { ShoppingCart, Utensils } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { LanguageSwitcher } from '../../components/ui/LanguageSwitcher';
import { Brand } from '../../components/ui/primitives';
import './table-menu-layout.css';

export function TableMenuLayout({
  children,
  tableLabel,
  cart,
}: {
  children: ReactNode;
  tableLabel?: string;
  cart?: { count: number; open: () => void; expanded: boolean };
}) {
  const { t } = useLanguage();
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
          <small>VELOPOS · Smart POS Platform</small>
          <span>
            <Utensils size={16} aria-hidden="true" />
            {tableLabel ?? t('restaurant.tableMenuPage')}
          </span>
        </div>
      </footer>
    </div>
  );
}
