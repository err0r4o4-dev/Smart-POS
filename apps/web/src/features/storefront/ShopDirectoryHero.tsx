import { Utensils } from 'lucide-react';
import { useLanguage } from '../../app/language';
import '../landing/landing.css';
import './shop-discovery.css';

export function ShopDirectoryHero() {
  const { t } = useLanguage();

  return (
    <section
      className="landing-hero shop-discovery-hero"
      aria-labelledby="shop-discovery-title"
    >
      <div className="landing-hero-art shop-discovery-art" aria-hidden="true">
        <img
          src="/images/shop-directory-market-stall.webp"
          alt=""
          width="590"
          height="424"
          fetchPriority="high"
        />
      </div>
      <div className="landing-container landing-hero-inner">
        <div className="landing-hero-copy shop-discovery-copy">
          <div className="shop-discovery-kicker">
            <span aria-hidden="true">
              <Utensils size={16} />
            </span>
            {t('landing.directoryKicker')}
          </div>
          <h1 id="shop-discovery-title">{t('landing.directoryTitle')}</h1>
          <p className="landing-hero-description">
            {t('landing.directoryDescription')}
          </p>
        </div>
      </div>
    </section>
  );
}
