import { useLanguage } from '../../app/language';
import '../landing/landing.css';
import './shop-discovery.css';

export function ShopDirectoryHero() {
  const { t } = useLanguage();

  return (
    <section
      className="shop-discovery-hero"
      aria-labelledby="shop-discovery-title"
    >
      <div className="landing-page landing-hero shop-discovery-intro">
        <div
          className="landing-hero-art shop-discovery-intro-art"
          aria-hidden="true"
        >
          <img
            src="/images/shop-directory-market-stall.webp"
            alt=""
            width="590"
            height="424"
            fetchPriority="high"
          />
        </div>
        <div className="landing-container landing-hero-inner">
          <div className="landing-hero-copy">
            <h1 id="shop-discovery-title">
              {t('landing.heroTitleLead')}
              <span className="landing-title-accent">
                {t('landing.heroTitleAccent')}
              </span>
            </h1>
            <p className="landing-hero-description">
              {t('landing.directoryDescription')}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
