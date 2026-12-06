import { Outlet } from 'react-router-dom';
import { useAuth } from '../app/AuthProvider';
import { useLanguage } from '../app/language';
import { LandingFooter } from '../features/landing/LandingFooter';
import { LandingHeader } from '../features/landing/LandingHeader';
import { VeloAssistantChat } from '../features/storefront/VeloAssistantChat';
import { RoleWorkspaceLayout } from './RoleWorkspaceLayout';
import '../features/help/help.css';

export function HelpRouteLayout() {
  const { t } = useLanguage();
  const { state } = useAuth();

  if (state.status !== 'authenticated') {
    return (
      <div className="landing-page faq-page-shell">
        <a className="skip-link" href="#help-main">
          {t('landing.skipToContent')}
        </a>
        <LandingHeader />
        <main id="help-main" className="public-help-page" tabIndex={-1}>
          <Outlet />
        </main>
        <LandingFooter />
        <VeloAssistantChat />
      </div>
    );
  }

  return <RoleWorkspaceLayout />;
}
