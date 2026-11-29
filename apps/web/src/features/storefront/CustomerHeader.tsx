import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, ShoppingCart } from 'lucide-react';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import { LanguageSwitcher } from '../../components/ui/LanguageSwitcher';
import { Brand } from '../../components/ui/primitives';
import { PublicAccountMenu } from '../auth/PublicAccountMenu';

export function CustomerHeader({
  slug,
  tableQuery,
  cartCount,
  onViewTableCart,
}: {
  slug?: string;
  tableQuery: string;
  cartCount: number;
  onViewTableCart?: () => void;
}) {
  const { t } = useLanguage();
  const [menuOpen, setMenuOpen] = useState(false);
  const storePath = slug ? `${paths.shop}/${encodeURIComponent(slug)}` : '';
  const cartLabel = t('shell.cartValue0', { value0: cartCount });
  const cartIcon = (
    <>
      <ShoppingCart size={20} aria-hidden="true" />
      {cartCount > 0 && (
        <span className="customer-cart-count" aria-hidden="true">
          {cartCount}
        </span>
      )}
    </>
  );

  return (
    <header className="storefront-header customer-header">
      <div className="layout-shell customer-header-inner">
        {onViewTableCart ? (
          <span className="customer-brand-link">
            <Brand />
          </span>
        ) : (
          <Link
            className="customer-brand-link"
            to={slug ? `${storePath}${tableQuery}` : paths.shop}
            aria-label={t('landing.onlineStorefront')}
          >
            <Brand />
          </Link>
        )}
        <div className="customer-desktop-navigation">
          <CustomerNavigation />
        </div>
        {onViewTableCart ? (
          <button
            type="button"
            className="customer-cart-link"
            aria-label={cartLabel}
            onClick={onViewTableCart}
          >
            {cartIcon}
          </button>
        ) : (
          slug && (
            <Link
              className="customer-cart-link"
              to={`${storePath}/cart${tableQuery}`}
              aria-label={cartLabel}
            >
              {cartIcon}
            </Link>
          )
        )}
        <details
          className="customer-mobile-menu"
          onToggle={(event) => setMenuOpen(event.currentTarget.open)}
        >
          <summary
            role="button"
            aria-label={t('landing.menu')}
            aria-expanded={menuOpen}
          >
            <Menu size={22} aria-hidden="true" />
          </summary>
          <CustomerNavigation />
        </details>
        {!onViewTableCart && <PublicAccountMenu />}
      </div>
    </header>
  );
}

function CustomerNavigation() {
  const { t } = useLanguage();
  return (
    <nav
      className="customer-navigation"
      aria-label={t('shell.customerStorefrontNavigation')}
    >
      <LanguageSwitcher />
    </nav>
  );
}
