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
        <svg
          className="shop-discovery-wave"
          viewBox="0 0 284 301"
          preserveAspectRatio="none"
          focusable="false"
        >
          <defs>
            <clipPath
              id="shop-discovery-photo-edge"
              clipPathUnits="objectBoundingBox"
            >
              <path d="M.2 0H1V1H.12C.098 .837 .101 .661 .123 .508C.148 .332 .184 .193 .2 0Z" />
            </clipPath>
          </defs>
          <path
            className="shop-discovery-wave-gold"
            d="M250 0H286C263 58 212 100 177 153C146 199 141 252 172 301H116C87 254 86 202 118 157C157 104 224 61 250 0Z"
          />
          <path
            className="shop-discovery-wave-highlight"
            d="M29 301C34 231 73 184 132 142C88 193 84 251 116 301Z"
          />
        </svg>
      </div>
      <div className="landing-container landing-hero-inner">
        <div className="landing-hero-copy shop-discovery-copy">
          <h1 id="shop-discovery-title">{t('landing.directoryTitle')}</h1>
          <p className="landing-hero-description">
            {t('landing.directoryDescription')}
          </p>
        </div>
      </div>
    </section>
  );
}
