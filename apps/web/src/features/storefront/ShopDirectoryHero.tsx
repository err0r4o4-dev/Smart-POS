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
          <div className="shop-discovery-intro-meal">
            <img
              className="shop-discovery-intro-snack"
              src="/images/home/reference/category-fried.webp"
              alt=""
            />
            <img
              className="shop-discovery-intro-tea"
              src="/images/home/hero-tea-cutout.webp"
              alt=""
            />
            <img
              className="shop-discovery-intro-noodles"
              src="/images/shop-directory-noodles.webp"
              alt=""
              width="624"
              height="524"
            />
          </div>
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
              {t('landing.heroDescription')}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
