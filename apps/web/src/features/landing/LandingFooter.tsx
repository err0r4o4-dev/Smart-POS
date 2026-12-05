import { Link } from 'react-router-dom';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import type { TranslationKey } from '../../i18n';
import './landing.css';

const directoryLinks = [
  ['landing.navHome', '/'],
  ['landing.navCategories', '/#landing-categories'],
  ['landing.footerFaqShort', paths.faq],
  ['landing.footerTermsOfUse', paths.help],
  ['landing.footerPrivacy', paths.help],
] as const satisfies readonly [TranslationKey, string][];

export function LandingFooter({ directory = false }: { directory?: boolean }) {
  const { t } = useLanguage();
  if (directory) {
    return (
      <footer className="landing-footer landing-footer-compact">
        <div className="landing-container landing-footer-compact-inner">
          <small>© 2026 VELOPOS</small>
          <nav aria-label={t('landing.footerLinks')}>
            <ul>
              {directoryLinks.map(([label, href]) => (
                <li key={label}>
                  <Link to={href}>{t(label)}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </footer>
    );
  }

  const columns: {
    title: TranslationKey;
    links: [TranslationKey, string][];
  }[] = [
    {
      title: 'landing.footerMain',
      links: [
        ['landing.navHome', '/'],
        ['landing.navExplore', paths.shop],
        ['landing.navCategories', '#landing-categories'],
      ],
    },
    {
      title: 'landing.footerMerchants',
      links: [
        ['landing.footerRegister', paths.merchants],
        ['landing.footerMerchantGuide', `${paths.merchants}#guide`],
        ['landing.footerPricing', paths.merchantPricing],
      ],
    },
    {
      title: 'landing.footerSupport',
      links: [
        ['landing.footerFaq', paths.faq],
        ['landing.footerContact', paths.help],
        ['landing.footerReport', paths.help],
      ],
    },
    {
      title: 'landing.footerTerms',
      links: [
        ['landing.footerTermsOfUse', paths.help],
        ['landing.footerPrivacy', paths.help],
        ['landing.footerCookies', paths.help],
      ],
    },
  ];
  return (
    <footer className="landing-footer">
      <nav
        className="landing-container landing-footer-grid"
        aria-label={t('landing.footerLinks')}
      >
        <div className="landing-footer-about">
          <h2>{t('landing.footerAbout')}</h2>
          <p>{t('landing.footerAboutDescription')}</p>
          <small>© 2026 VELOPOS. All rights reserved.</small>
        </div>
        {columns.map(({ title, links }) => (
          <div key={title}>
            <h2>{t(title)}</h2>
            <ul>
              {links.map(([label, to]) => (
                <li key={label}>
                  {to.startsWith('#') ? (
                    <a href={to}>{t(label)}</a>
                  ) : (
                    <Link to={to}>{t(label)}</Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className="landing-footer-social">
          <h2>{t('landing.footerSocial')}</h2>
          <div className="landing-footer-social-icons">
            <a
              href="https://www.facebook.com/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Facebook"
            >
              <svg viewBox="0 0 24 24" role="img" aria-label="Facebook">
                <circle cx="12" cy="12" r="12" fill="currentColor" />
                <path
                  fill="var(--surface)"
                  d="M13.8 24v-9h3l.5-3.5h-3.5V9.3c0-1 .3-1.7 1.8-1.7h1.9V4.5c-.3 0-1.5-.2-2.8-.2-2.8 0-4.7 1.7-4.7 4.8v2.4H7V15h3v9z"
                />
              </svg>
            </a>
            <a
              href="https://www.instagram.com/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Instagram"
            >
              <svg viewBox="0 0 24 24" role="img" aria-label="Instagram">
                <rect
                  x="2"
                  y="2"
                  width="20"
                  height="20"
                  rx="5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="4.3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                />
                <circle cx="17.6" cy="6.4" r="1.4" fill="currentColor" />
              </svg>
            </a>
            <a
              href="https://line.me/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="LINE"
            >
              <svg viewBox="0 0 24 24" role="img" aria-label="LINE">
                <circle cx="12" cy="12" r="12" fill="currentColor" />
                <path
                  fill="var(--surface)"
                  d="M19 11.3c0-3-3.1-5.3-7-5.3s-7 2.3-7 5.3c0 2.6 2.5 4.8 5.8 5.2l-.3 2.1c0 .3.2.5.6.3 1.7-.8 7.9-4.1 7.9-7.6Z"
                />
                <text
                  x="12"
                  y="13"
                  textAnchor="middle"
                  fontSize="4.2"
                  fontWeight="800"
                  fill="currentColor"
                >
                  LINE
                </text>
              </svg>
            </a>
          </div>
        </div>
      </nav>
    </footer>
  );
}
