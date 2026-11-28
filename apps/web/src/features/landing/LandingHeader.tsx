import { useRef, useState } from 'react';
import { Menu } from 'lucide-react';
import { Link, NavLink } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import { LanguageSwitcher } from '../../components/ui/LanguageSwitcher';
import { Brand } from '../../components/ui/primitives';
import { PublicAccountMenu } from '../auth/PublicAccountMenu';
import './landing.css';

export function LandingHeader({
  variant = 'home',
  shopCount,
}: {
  variant?: 'home' | 'directory';
  shopCount?: number;
}) {
  const { t } = useLanguage();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenu = useRef<HTMLDetailsElement>(null);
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
          <LandingNavigation label={label} directory={directory} shopCount={shopCount} />
        </div>
        <div className="landing-mobile-language">
          <LanguageSwitcher />
        </div>
        <details
          className="landing-mobile-menu"
          ref={mobileMenu}
          onToggle={(event) => setMobileMenuOpen(event.currentTarget.open)}
        >
          <summary
            role="button"
            aria-label={t('landing.menu')}
            aria-expanded={mobileMenuOpen}
          >
            <Menu size={22} aria-hidden="true" />
          </summary>
          <LandingNavigation
            label={label}
            directory={directory}
            shopCount={shopCount}
            compactLanguage
            onNavigate={() => {
              if (!mobileMenu.current) return;
              mobileMenu.current.open = false;
              mobileMenu.current.querySelector('summary')?.focus();
            }}
          />
        </details>
        <PublicAccountMenu />
      </div>
    </header>
  );
}

function LandingNavigation({
  label,
  directory,
  shopCount,
  compactLanguage = false,
  onNavigate,
}: {
  label: string;
  directory: boolean;
  shopCount?: number;
  compactLanguage?: boolean;
  onNavigate?: () => void;
}) {
  const { t, language } = useLanguage();
  return (
    <nav className="landing-navigation" aria-label={label}>
      <div className="landing-nav-actions">
        {directory && (
          <NavLink className="landing-nav-link" to={paths.shop} onClick={onNavigate}>
            {t('storefront.customer.shopsNav')}
            {shopCount !== undefined && (
              <span className="landing-nav-shop-count">
                {shopCount.toLocaleString(language)}
              </span>
            )}
          </NavLink>
        )}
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
