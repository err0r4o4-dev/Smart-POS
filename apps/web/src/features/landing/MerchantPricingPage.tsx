import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  HelpCircle,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../app/AuthProvider';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import { useStoreStatus } from '../../app/useStoreStatus';
import { Tag } from '../../components/ui/primitives';
import type { TranslationKey } from '../../i18n';
import { clearGoogleReturn } from '../auth/auth-destination';
import { VeloAssistantChat } from '../storefront/VeloAssistantChat';
import { LandingFooter } from './LandingFooter';
import { LandingHeader } from './LandingHeader';
import {
  merchantPlanComparisonGroups,
  merchantPlans,
  merchantRegisterWithPlanPath,
  parseBillingCycle,
  type BillingCycle,
  type MerchantPlanDefinition,
} from './merchant-plans';
import './landing.css';
import './merchants.css';

const pricingFaqs: ReadonlyArray<{
  id: string;
  q: TranslationKey;
  a: TranslationKey;
}> = [
  {
    id: 'pricing-faq-1',
    q: 'merchants.pricingFaq1Q',
    a: 'merchants.pricingFaq1A',
  },
  {
    id: 'pricing-faq-2',
    q: 'merchants.pricingFaq2Q',
    a: 'merchants.pricingFaq2A',
  },
  {
    id: 'pricing-faq-3',
    q: 'merchants.pricingFaq3Q',
    a: 'merchants.pricingFaq3A',
  },
];

export function MerchantPricingPage() {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const [billing, setBilling] = useState<BillingCycle>(() =>
    parseBillingCycle(searchParams.get('billing')),
  );
  const [openFaqs, setOpenFaqs] = useState<Record<string, boolean>>({});
  const { state } = useAuth();
  const user = state.session?.user;
  const stores = useStoreStatus(user?.email_verified ? user.id : undefined);

  const hasStore = Boolean(stores.data?.hasStore);
  const creationDisabled = Boolean(
    stores.isSuccess && !stores.data.hasStore && !stores.data.canCreate,
  );

  function toggleFaq(id: string) {
    setOpenFaqs((current) => ({ ...current, [id]: !current[id] }));
  }

  function resolvePlanAction(plan: MerchantPlanDefinition): {
    label: string;
    to: string;
    clearGoogle?: boolean;
  } {
    if (plan.contactOnly) {
      return {
        label: t(plan.ctaKey),
        to: `${paths.help}#help-support`,
      };
    }
    if (hasStore) {
      return {
        label: t('merchants.pricingCtaManageStore'),
        to: paths.workspace,
        clearGoogle: true,
      };
    }
    if (creationDisabled) {
      return {
        label: t('merchants.pricingCtaDisabled'),
        to: paths.merchants,
      };
    }
    return {
      label: t(plan.ctaKey),
      to: merchantRegisterWithPlanPath(plan.id, billing),
    };
  }

  return (
    <div className="landing-page merchants-page-shell">
      <a className="skip-link" href="#pricing-main">
        {t('landing.skipToContent')}
      </a>
      <LandingHeader />
      <main id="pricing-main" tabIndex={-1}>
        <section
          className="merchants-hero pricing-hero"
          aria-labelledby="pricing-hero-title"
        >
          <div className="landing-container">
            <div className="merchants-breadcrumb-row">
              <Link className="merchants-back-link" to={paths.merchants}>
                <ArrowLeft size={16} aria-hidden="true" />
                <span>{t('merchants.pricingPageBackToMerchants')}</span>
              </Link>
              <Link className="merchants-back-link" to="/">
                <span>{t('merchants.backToHome')}</span>
              </Link>
            </div>
            <div className="pricing-hero-stack">
              <Tag tone="amber">{t('merchants.pricingPageBadge')}</Tag>
              <h1 id="pricing-hero-title">{t('merchants.pricingPageTitle')}</h1>
              <p className="merchants-hero-lead pricing-hero-lead">
                {t('merchants.pricingPageSubtitle')}
              </p>

              <div
                className="pricing-billing-switch"
                role="group"
                aria-label={t('merchants.billingCycleAria')}
              >
                <button
                  type="button"
                  className={`pricing-billing-option ${billing === 'monthly' ? 'is-active' : ''}`}
                  aria-pressed={billing === 'monthly'}
                  onClick={() => setBilling('monthly')}
                >
                  {t('merchants.billingMonthly')}
                </button>
                <button
                  type="button"
                  className={`pricing-billing-option ${billing === 'yearly' ? 'is-active' : ''}`}
                  aria-pressed={billing === 'yearly'}
                  onClick={() => setBilling('yearly')}
                >
                  <span>{t('merchants.billingYearly')}</span>
                  <span className="pricing-billing-badge">
                    {t('merchants.billingYearlySave')}
                  </span>
                </button>
              </div>

              <div className="pricing-pilot-banner" role="note">
                <span className="merchants-icon-badge" aria-hidden="true">
                  <Sparkles size={18} />
                </span>
                <div>
                  <strong>{t('merchants.pricingPilotBannerTitle')}</strong>
                  <p>{t('merchants.pricingPilotBannerBody')}</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section
          className="merchants-section merchants-section-surface"
          aria-labelledby="pricing-tiers-heading"
        >
          <div className="landing-container">
            <h2 id="pricing-tiers-heading" className="pricing-sr-only">
              {t('merchants.pricingTitle')}
            </h2>
            <div className="pricing-tiers-grid">
              {merchantPlans.map((plan) => {
                const action = resolvePlanAction(plan);
                const priceDisplay = t(
                  billing === 'yearly'
                    ? plan.yearlyPriceKey
                    : plan.monthlyPriceKey,
                );
                const billingNote =
                  billing === 'yearly' && plan.yearlyTotalAmountKey
                    ? t('merchants.pricingYearlyTotal', {
                        amount: t(plan.yearlyTotalAmountKey),
                      })
                    : plan.yearlyTotalAmountKey
                      ? t('merchants.pricingTrialNote')
                      : t('merchants.pricingFreeForever');

                return (
                  <article
                    key={plan.id}
                    className={`card pricing-tier-card ${plan.recommended ? 'is-featured' : ''}`}
                  >
                    <div className="pricing-tier-header">
                      <div className="pricing-tier-title-row">
                        <h3>{t(plan.nameKey)}</h3>
                        {plan.recommended && (
                          <Tag tone="amber">
                            {t('merchants.pricingRecommendedTag')}
                          </Tag>
                        )}
                        {plan.contactOnly && (
                          <Tag>{t('merchants.pricingRoadmapTag')}</Tag>
                        )}
                      </div>
                      <p className="pricing-tier-tagline">
                        {t(plan.taglineKey)}
                      </p>
                    </div>

                    <div className="pricing-tier-price-block">
                      <div className="pricing-tier-price-row">
                        <strong className="pricing-tier-price">
                          {priceDisplay}
                        </strong>
                        <span className="pricing-tier-period">
                          {t('merchants.pricingPerMonth')}
                        </span>
                      </div>
                      <p className="pricing-tier-billing-note">{billingNote}</p>
                    </div>

                    <Link
                      className={`button pricing-tier-cta ${plan.recommended ? 'merchants-primary-action' : 'button-secondary'}`}
                      to={action.to}
                      onClick={
                        action.clearGoogle ? clearGoogleReturn : undefined
                      }
                    >
                      <span>{action.label}</span>
                      <ArrowRight size={17} aria-hidden="true" />
                    </Link>

                    <ul className="merchants-pricing-features">
                      {plan.featureKeys.map((featureKey) => (
                        <li key={featureKey}>
                          <CheckCircle2 size={18} aria-hidden="true" />
                          <span>{t(featureKey)}</span>
                        </li>
                      ))}
                    </ul>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section
          className="merchants-section"
          aria-labelledby="pricing-comparison-title"
        >
          <div className="landing-container">
            <div className="merchants-section-heading">
              <h2 id="pricing-comparison-title">
                {t('merchants.comparisonTitle')}
              </h2>
              <p>{t('merchants.comparisonDescription')}</p>
            </div>
            <div className="card pricing-compare-card">
              <div className="pricing-compare-scroll">
                <table className="pricing-compare-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('merchants.comparisonFeatureCol')}</th>
                      <th scope="col">{t('merchants.planStarterName')}</th>
                      <th scope="col" className="is-featured-col">
                        {t('merchants.planProName')}
                      </th>
                      <th scope="col">{t('merchants.planBusinessName')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {merchantPlanComparisonGroups.map((group) => (
                      <Fragment key={group.titleKey}>
                        <tr className="pricing-compare-group-row">
                          <th colSpan={4} scope="colgroup">
                            {t(group.titleKey)}
                          </th>
                        </tr>
                        {group.rows.map((row) => (
                          <tr key={row.labelKey}>
                            <th scope="row">{t(row.labelKey)}</th>
                            <td>{t(row.starterKey)}</td>
                            <td className="is-featured-col">{t(row.proKey)}</td>
                            <td>{t(row.businessKey)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section
          className="merchants-section merchants-section-surface"
          aria-labelledby="pricing-faq-title"
        >
          <div className="landing-container pricing-bottom-grid">
            <aside className="card merchants-payment-note-card">
              <span className="merchants-icon-badge" aria-hidden="true">
                <Banknote size={20} />
              </span>
              <h2>{t('merchants.pricingPaymentNoteTitle')}</h2>
              <p>{t('merchants.pricingPaymentNoteBody')}</p>
              <div className="pricing-note-actions">
                <Link
                  className="button button-secondary"
                  to={`${paths.merchants}#guide`}
                >
                  <BookOpen size={16} aria-hidden="true" />
                  <span>{t('merchants.pricingExploreGuide')}</span>
                </Link>
              </div>
            </aside>

            <div className="pricing-faq-column">
              <div className="merchants-section-heading merchants-section-heading-row">
                <h2 id="pricing-faq-title">{t('merchants.pricingFaqTitle')}</h2>
                <Link className="button button-secondary" to={paths.faq}>
                  <HelpCircle size={16} aria-hidden="true" />
                  <span>{t('merchants.faqViewAll')}</span>
                </Link>
              </div>
              <div className="card merchants-faq-panel">
                {pricingFaqs.map((faq) => {
                  const isOpen = Boolean(openFaqs[faq.id]);
                  return (
                    <div
                      key={faq.id}
                      className={`merchants-faq-item ${isOpen ? 'open' : ''}`}
                    >
                      <button
                        type="button"
                        className="merchants-faq-trigger"
                        aria-expanded={isOpen}
                        aria-controls={`${faq.id}-answer`}
                        onClick={() => toggleFaq(faq.id)}
                      >
                        <span>{t(faq.q)}</span>
                        <ChevronDown
                          size={18}
                          className="merchants-faq-chevron"
                          aria-hidden="true"
                        />
                      </button>
                      {isOpen && (
                        <div
                          id={`${faq.id}-answer`}
                          className="merchants-faq-answer"
                          role="region"
                        >
                          <p>{t(faq.a)}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </main>
      <LandingFooter />
      <VeloAssistantChat />
    </div>
  );
}
