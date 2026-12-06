import { useState } from 'react';
import { Menu } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import { LanguageSwitcher } from '../../components/ui/LanguageSwitcher';
import { Brand } from '../../components/ui/primitives';
import { PublicAccountMenu } from '../auth/PublicAccountMenu';
import { myOrdersPath } from '../storefront/shop-saved-orders';
import './landing.css';

export function LandingHeader({
  variant = 'home',
}: {
  variant?: 'home' | 'directory';
}) {
  const { t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const directory = variant === 'directory';
  const label = t(
    directory ? 'shell.customerStorefrontNavigation' : 'landing.homeNavigation',
  );
  return (
    <header className="landing-header">
      <div className="layout-shell landing-header-inner">
        <Link
          className="landing-brand-link"
          to="/"
          aria-label={t('landing.veloPosHome')}
        >
          <Brand />
        </Link>
        <div className="landing-desktop-navigation">
          <LandingNavigation label={label} />
        </div>
        <div className="landing-mobile-language">
          <LanguageSwitcher />
        </div>
        <details
          className="landing-mobile-menu"
          onToggle={(event) => setMobileMenuOpen(event.currentTarget.open)}
        >
          <summary
            role="button"
            aria-label={t('landing.menu')}
            aria-expanded={mobileMenuOpen}
          >
            <Menu size={22} aria-hidden="true" />
          </summary>
          <LandingNavigation label={label} compactLanguage />
        </details>
        <PublicAccountMenu />
        {directory && (
          <Link className="customer-orders-nav-link" to={myOrdersPath}>
            {t('storefront.customer.myOrders')}
          </Link>
        )}
      </div>
    </header>
  );
}

function LandingNavigation({
  label,
  compactLanguage = false,
}: {
  label: string;
  compactLanguage?: boolean;
}) {
  return (
    <nav className="landing-navigation" aria-label={label}>
      <div className="landing-nav-actions">
        {compactLanguage ? (
          <div className="landing-menu-language">
            <LanguageSwitcher />
          </div>
        ) : (
          <LanguageSwitcher />
        )}
      </div>
    </nav>
  );
}
