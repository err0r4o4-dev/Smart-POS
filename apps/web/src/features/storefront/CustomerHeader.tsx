import { useEffect, useRef, useState } from 'react';
import { Link, matchPath, useLocation } from 'react-router-dom';
import {
  Bell,
  ClipboardList,
  Grid2X2,
  House,
  ShoppingCart,
} from 'lucide-react';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import { LanguageSwitcher } from '../../components/ui/LanguageSwitcher';
import { Brand } from '../../components/ui/primitives';
import { PublicAccountMenu } from '../auth/PublicAccountMenu';
import { CustomerOrderNotifications } from './CustomerOrderNotifications';
import { myOrdersPath } from './shop-saved-orders';
import './customer-header.css';

export function CustomerHeader({
  slug,
  tableQuery = '',
  cartCount = 0,
  home = false,
}: {
  slug?: string;
  tableQuery?: string;
  cartCount?: number;
  home?: boolean;
} = {}) {
  const { t } = useLanguage();
  const location = useLocation();
  const storePath = slug ? `${paths.shop}/${encodeURIComponent(slug)}` : '';
  const cartLabel = t('shell.cartValue0', { value0: cartCount });
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  const shopIndex = location.pathname === paths.shop;
  const orders =
    (shopIndex && view === 'orders') ||
    Boolean(
      matchPath(`${paths.shop}/:slug/orders/:orderId`, location.pathname),
    );
  const items = [
    {
      to: '/',
      label: t('auth.navHome'),
      icon: House,
      current: location.pathname === '/',
    },
    {
      to: paths.shop,
      label: t('storefront.searchStores'),
      icon: Grid2X2,
      current:
        !orders &&
        ((shopIndex && view !== 'cart') ||
          Boolean(matchPath(`${paths.shop}/:slug`, location.pathname))),
    },
    {
      to: myOrdersPath,
      label: t('storefront.customer.myOrders'),
      icon: ClipboardList,
      current: orders,
    },
  ];
  const navLabel = t(
    home ? 'landing.homeNavigation' : 'shell.customerStorefrontNavigation',
  );

  return (
    <header
      className={
        home
          ? 'marketplace-header landing-header'
          : 'marketplace-header storefront-header'
      }
    >
      <div
        className={
          home
            ? 'layout-shell marketplace-header-inner landing-header-inner'
            : 'layout-shell marketplace-header-inner customer-header-inner'
        }
      >
        <Link
          className="customer-brand-link marketplace-brand"
          to={home ? '/' : slug ? `${storePath}${tableQuery}` : paths.shop}
          aria-label={t(
            home ? 'landing.veloPosHome' : 'landing.onlineStorefront',
          )}
        >
          <Brand subtitle="RESTAURANT MARKETPLACE" />
        </Link>
        {!tableQuery && (
          <nav className="marketplace-primary-nav" aria-label={navLabel}>
            {items.map(({ to, label, icon: Icon, current }) => (
              <Link
                className="marketplace-nav-link"
                key={to}
                to={to}
                aria-current={current ? 'page' : undefined}
              >
                <Icon size={19} aria-hidden="true" />
                <span>{label}</span>
              </Link>
            ))}
          </nav>
        )}
        <div className="marketplace-header-tools">
          <div className="marketplace-header-language">
            <LanguageSwitcher />
          </div>
          {slug && (
            <Link
              className="customer-cart-link"
              to={`${storePath}/cart${tableQuery}`}
              aria-label={cartLabel}
              aria-current={
                location.pathname === `${storePath}/cart` ? 'page' : undefined
              }
            >
              <ShoppingCart size={20} aria-hidden="true" />
              {cartCount > 0 && (
                <span className="customer-cart-count" aria-hidden="true">
                  {cartCount}
                </span>
              )}
            </Link>
          )}
          <OrderNotifications key={location.key} showTracking={!tableQuery} />
          <PublicAccountMenu />
        </div>
      </div>
    </header>
  );
}

function OrderNotifications({ showTracking }: { showTracking: boolean }) {
  const { t } = useLanguage();
  const root = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        root.current?.removeAttribute('open');
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return (
    <details
      className="marketplace-notifications"
      ref={root}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }}
    >
      <summary
        role="button"
        className="marketplace-notifications-trigger"
        aria-label={t('shell.notifications')}
        aria-expanded={open}
      >
        <Bell size={20} aria-hidden="true" />
      </summary>
      <div className="marketplace-notifications-panel" hidden={!open}>
        <strong>{t('shell.notifications')}</strong>
        {showTracking ? (
          <CustomerOrderNotifications />
        ) : (
          <p>{t('storefront.customer.notificationsEmpty')}</p>
        )}
        {showTracking && (
          <Link className="marketplace-nav-link" to={myOrdersPath}>
            <ClipboardList size={19} aria-hidden="true" />
            {t('storefront.trackOrder')}
          </Link>
        )}
      </div>
    </details>
  );
}
