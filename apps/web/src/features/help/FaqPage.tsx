import { HelpCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import { StandardPageHeader } from '../../components/ui/StandardPage';
import { LandingFooter } from '../landing/LandingFooter';
import { LandingHeader } from '../landing/LandingHeader';
import { VeloAssistantChat } from '../storefront/VeloAssistantChat';
import { FaqList } from './FaqList';
import { faqs } from './faq-content';
import './help.css';

export function FaqPage() {
  const { t } = useLanguage();

  return (
    <div className="landing-page faq-page-shell">
      <a className="skip-link" href="#faq-main">
        {t('landing.skipToContent')}
      </a>
      <LandingHeader />
      <main id="faq-main" className="help-center public-faq-page" tabIndex={-1}>
        <StandardPageHeader
          icon={<HelpCircle size={24} />}
          title={t('help.faqSectionTitle')}
          headingTabIndex={-1}
          actions={
            <Link className="button secondary" to="/">
              {t('landing.navHome')}
            </Link>
          }
        />
        <FaqList items={faqs} />
      </main>
      <LandingFooter />
      <VeloAssistantChat />
    </div>
  );
}
