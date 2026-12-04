import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Banknote,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  ClipboardList,
  Clock,
  HelpCircle,
  LayoutGrid,
  Monitor,
  QrCode,
  ShieldCheck,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../../app/AuthProvider';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import { useStoreStatus } from '../../app/useStoreStatus';
import { Tag } from '../../components/ui/primitives';
import type { TranslationKey } from '../../i18n';
import { authLink, clearGoogleReturn } from '../auth/auth-destination';
import { getMFAStatus } from '../auth/mfa-api';
import {
  findMerchantPlan,
  merchantRegisterWithPlanPath,
  merchantSetupWithPlanPath,
  parseBillingCycle,
  parseMerchantPlan,
} from './merchant-plans';
import { VeloAssistantChat } from '../storefront/VeloAssistantChat';
import { LandingFooter } from './LandingFooter';
import { MerchantBreadcrumb } from './MerchantBreadcrumb';
import { LandingHeader } from './LandingHeader';
import './landing.css';
import './merchants.css';

const highlights: ReadonlyArray<{
  label: TranslationKey;
  icon: typeof Monitor;
}> = [
  { label: 'merchants.highlightPos', icon: Monitor },
  { label: 'merchants.highlightKitchen', icon: UtensilsCrossed },
  { label: 'merchants.highlightQr', icon: QrCode },
  { label: 'merchants.highlightShop', icon: Store },
];

const prepItems: ReadonlyArray<{
  title: TranslationKey;
  body: TranslationKey;
  icon: typeof ShieldCheck;
}> = [
  {
    title: 'merchants.prepAccountTitle',
    body: 'merchants.prepAccountBody',
    icon: ShieldCheck,
  },
  {
    title: 'merchants.prepStoreTitle',
    body: 'merchants.prepStoreBody',
    icon: Store,
  },
  {
    title: 'merchants.prepTableTitle',
    body: 'merchants.prepTableBody',
    icon: LayoutGrid,
  },
  {
    title: 'merchants.prepPaymentTitle',
    body: 'merchants.prepPaymentBody',
    icon: Banknote,
  },
];

const guideSteps: ReadonlyArray<{
  step: number;
  title: TranslationKey;
  body: TranslationKey;
}> = [
  {
    step: 1,
    title: 'merchants.guideStep1Title',
    body: 'merchants.guideStep1Body',
  },
  {
    step: 2,
    title: 'merchants.guideStep2Title',
    body: 'merchants.guideStep2Body',
  },
  {
    step: 3,
    title: 'merchants.guideStep3Title',
    body: 'merchants.guideStep3Body',
  },
  {
    step: 4,
    title: 'merchants.guideStep4Title',
    body: 'merchants.guideStep4Body',
  },
];

const pricingFeatures: readonly TranslationKey[] = [
  'merchants.pricingFeature1',
  'merchants.pricingFeature2',
  'merchants.pricingFeature3',
  'merchants.pricingFeature4',
  'merchants.pricingFeature5',
];

const merchantFaqs: ReadonlyArray<{
  id: string;
  q: TranslationKey;
  a: TranslationKey;
}> = [
  { id: 'merchant-faq-1', q: 'merchants.faq1Q', a: 'merchants.faq1A' },
  { id: 'merchant-faq-2', q: 'merchants.faq2Q', a: 'merchants.faq2A' },
  { id: 'merchant-faq-3', q: 'merchants.faq3Q', a: 'merchants.faq3A' },
  { id: 'merchant-faq-4', q: 'merchants.faq4Q', a: 'merchants.faq4A' },
];

export function MerchantRegisterPage() {
  const { t } = useLanguage();
  const [openFaqs, setOpenFaqs] = useState<Record<string, boolean>>({});

  const toggleFaq = (id: string) => {
    setOpenFaqs((current) => ({ ...current, [id]: !current[id] }));
  };

  return (
    <div className="landing-page merchants-page-shell">
      <a className="skip-link" href="#merchants-main">
        {t('landing.skipToContent')}
      </a>
      <LandingHeader />
      <main id="merchants-main" tabIndex={-1}>
        <section
          className="merchants-hero"
          aria-labelledby="merchants-hero-title"
        >
          <div className="landing-container">
            <MerchantBreadcrumb
              items={[
                { label: t('merchants.breadcrumbHome'), to: '/', home: true },
                { label: t('merchants.breadcrumbMerchants') },
              ]}
            />
            <div className="merchants-hero-grid">
              <div className="merchants-hero-intro">
                <Tag tone="amber">{t('merchants.heroBadge')}</Tag>
                <h1 id="merchants-hero-title">{t('merchants.heroTitle')}</h1>
                <p className="merchants-hero-lead">
                  {t('merchants.heroDescription')}
                </p>
              </div>
              <MerchantGatewayCard />
              <ul
                className="merchants-highlights"
                aria-label={t('merchants.heroHighlightsAria')}
              >
                {highlights.map(({ label, icon: Icon }) => (
                  <li key={label}>
                    <span
                      className="merchants-highlight-icon"
                      aria-hidden="true"
                    >
                      <Icon size={18} />
                    </span>
                    <span>{t(label)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section
          id="guide"
          className="merchants-section merchants-section-surface"
          aria-labelledby="merchants-guide-title"
          tabIndex={-1}
        >
          <div className="landing-container">
            <div className="merchants-section-heading merchants-section-heading-row">
              <div>
                <h2 id="merchants-guide-title">{t('merchants.guideTitle')}</h2>
                <p>{t('merchants.guideDescription')}</p>
              </div>
              <Link className="button button-secondary" to={paths.help}>
                <BookOpen size={16} aria-hidden="true" />
                <span>{t('merchants.guideFullManual')}</span>
              </Link>
            </div>
            <ol className="merchants-steps-timeline">
              {guideSteps.map(({ step, title, body }) => (
                <li key={step} className="merchants-step-item">
                  <div className="merchants-step-marker" aria-hidden="true">
                    <span>{step}</span>
                  </div>
                  <div className="merchants-step-content">
                    <span className="merchants-step-eyebrow">
                      {t('merchants.guideStepLabel', { step })}
                    </span>
                    <h3>{t(title)}</h3>
                    <p>{t(body)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section
          className="merchants-section"
          aria-labelledby="merchants-prep-title"
        >
          <div className="landing-container">
            <div className="merchants-section-heading">
              <h2 id="merchants-prep-title">{t('merchants.prepTitle')}</h2>
              <p>{t('merchants.prepDescription')}</p>
            </div>
            <div className="card merchants-prep-panel">
              {prepItems.map(({ title, body, icon: Icon }) => (
                <article key={title} className="merchants-prep-cell">
                  <span className="merchants-icon-badge" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <div className="merchants-prep-copy">
                    <h3>{t(title)}</h3>
                    <p>{t(body)}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          id="pricing"
          className="merchants-section merchants-section-surface"
          aria-labelledby="merchants-pricing-title"
          tabIndex={-1}
        >
          <div className="landing-container">
            <div className="merchants-section-heading">
              <h2 id="merchants-pricing-title">
                {t('merchants.pricingTitle')}
              </h2>
              <p>{t('merchants.pricingDescription')}</p>
            </div>
            <div className="merchants-pricing-layout">
              <article className="card merchants-pricing-card">
                <Tag tone="amber">{t('merchants.pricingBadge')}</Tag>
                <h3>{t('merchants.pricingPlanName')}</h3>
                <p className="merchants-price-headline">
                  {t('merchants.pricingPrice')}
                </p>
                <p className="merchants-price-note">
                  {t('merchants.pricingPriceNote')}
                </p>
                <h4 className="merchants-pricing-includes-title">
                  {t('merchants.pricingIncludesTitle')}
                </h4>
                <ul className="merchants-pricing-features">
                  {pricingFeatures.map((feature) => (
                    <li key={feature}>
                      <CheckCircle2 size={18} aria-hidden="true" />
                      <span>{t(feature)}</span>
                    </li>
                  ))}
                </ul>
                <Link
                  className="button merchants-primary-action merchants-pricing-compare-btn"
                  to={paths.merchantPricing}
                >
                  <span>{t('merchants.pricingCompareAction')}</span>
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
              </article>
              <aside className="card merchants-payment-note-card">
                <span className="merchants-icon-badge" aria-hidden="true">
                  <Banknote size={20} />
                </span>
                <h3>{t('merchants.pricingPaymentNoteTitle')}</h3>
                <p>{t('merchants.pricingPaymentNoteBody')}</p>
              </aside>
            </div>
          </div>
        </section>

        <section
          className="merchants-section"
          aria-labelledby="merchants-faq-title"
        >
          <div className="landing-container">
            <div className="merchants-section-heading merchants-section-heading-row">
              <h2 id="merchants-faq-title">{t('merchants.faqTitle')}</h2>
              <div className="merchants-faq-links">
                <Link className="button button-secondary" to={paths.faq}>
                  <HelpCircle size={16} aria-hidden="true" />
                  <span>{t('merchants.faqViewAll')}</span>
                </Link>
                <Link
                  className="button button-secondary"
                  to={`${paths.help}#help-support`}
                >
                  <span>{t('merchants.faqSupport')}</span>
                </Link>
              </div>
            </div>
            <div className="card merchants-faq-panel">
              {merchantFaqs.map((faq) => {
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
        </section>
      </main>
      <LandingFooter />
      <VeloAssistantChat />
    </div>
  );
}

function MerchantGatewayCard() {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const { state, refresh } = useAuth();
  const user = state.session?.user;
  const selectedPlanId = parseMerchantPlan(searchParams.get('plan'));
  const billingCycle = parseBillingCycle(searchParams.get('billing'));
  const selectedPlan = selectedPlanId ? findMerchantPlan(selectedPlanId) : null;
  const returnDestination = merchantRegisterWithPlanPath(
    selectedPlanId,
    billingCycle,
  );
  const setupDestination = merchantSetupWithPlanPath(
    selectedPlanId,
    billingCycle,
  );
  const selectedPlanBanner = selectedPlan ? (
    <div className="merchants-selected-plan">
      <div>
        <span className="merchants-selected-plan-label">
          {t('merchants.selectedPlanLabel')}
        </span>
        <strong>
          {t('merchants.selectedPlanValue', {
            plan: t(selectedPlan.nameKey),
            billing: t(
              billingCycle === 'yearly'
                ? 'merchants.billingYearly'
                : 'merchants.billingMonthly',
            ),
          })}
        </strong>
      </div>
      <Link
        className="merchants-selected-plan-change"
        to={paths.merchantPricing}
      >
        {t('merchants.selectedPlanChange')}
      </Link>
    </div>
  ) : null;
  const stores = useStoreStatus(user?.email_verified ? user.id : undefined);
  const shouldCheckMfa =
    state.status === 'authenticated' &&
    Boolean(user?.email_verified) &&
    stores.isSuccess &&
    stores.data.canCreate;
  const mfaQuery = useQuery({
    queryKey: ['merchant-mfa-status', user?.id ?? ''],
    enabled: shouldCheckMfa,
    queryFn: ({ signal }) => getMFAStatus(signal),
    gcTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const checking =
    state.status === 'loading' ||
    (Boolean(user?.email_verified) && stores.isPending);

  return (
    <section
      className="card merchants-gateway-card"
      aria-label={t('merchants.gatewayRegionLabel')}
    >
      {checking ? (
        <div className="merchants-gateway-state">
          <Clock size={22} aria-hidden="true" />
          <h2>{t('merchants.gatewayReadyTitle')}</h2>
          <button
            type="button"
            className="button merchants-primary-action"
            disabled
          >
            {t('merchants.gatewayChecking')}
          </button>
        </div>
      ) : state.status === 'error' || stores.isError ? (
        <div className="merchants-gateway-state">
          <CircleAlert size={22} aria-hidden="true" />
          <h2>{t('merchants.gatewayRegionLabel')}</h2>
          <p className="merchants-alert" role="alert">
            {t('merchants.gatewayCheckFailed')}
          </p>
          <button
            type="button"
            className="button button-secondary"
            disabled={stores.isFetching}
            onClick={() =>
              void (state.status === 'error' ? refresh() : stores.refetch())
            }
          >
            {t('common.retry')}
          </button>
        </div>
      ) : state.status === 'anonymous' ? (
        <div className="merchants-gateway-state">
          {selectedPlanBanner}
          <h2>{t('merchants.gatewayReadyTitle')}</h2>
          <p>{t('merchants.gatewayReadyLead')}</p>
          <div className="merchants-gateway-actions">
            <Link
              className="button merchants-primary-action"
              to={authLink(paths.register, returnDestination)}
            >
              <span>{t('merchants.gatewaySignUp')}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <Link
              className="merchants-secondary-link"
              to={authLink(paths.login, returnDestination)}
            >
              <span>{t('merchants.gatewaySignIn')}</span>
            </Link>
          </div>
          <p className="merchants-gateway-note">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>{t('merchants.gatewayAnonymousNote')}</span>
          </p>
        </div>
      ) : user?.email_verified === false ? (
        <div className="merchants-gateway-state">
          {selectedPlanBanner}
          <Tag tone="amber">{t('merchants.gatewayVerifyTag')}</Tag>
          <h2>{t('merchants.gatewayVerifyTitle')}</h2>
          <p>{t('merchants.gatewayVerifyBody')}</p>
          <div className="merchants-gateway-actions">
            <Link
              className="button merchants-primary-action"
              to={authLink(paths.verifyEmail, returnDestination)}
            >
              <span>{t('merchants.gatewayVerifyAction')}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>
      ) : stores.data?.hasStore ? (
        <div className="merchants-gateway-state">
          <Tag tone="success">{t('merchants.gatewayHasStoreTag')}</Tag>
          <h2>{t('merchants.gatewayHasStoreTitle')}</h2>
          <p>{t('merchants.gatewayHasStoreBody')}</p>
          <div className="merchants-gateway-actions">
            <Link
              className="button merchants-primary-action"
              to={paths.workspace}
              onClick={clearGoogleReturn}
            >
              <span>{t('merchants.gatewayManageStore')}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <Link className="merchants-secondary-link" to={paths.shop}>
              <span>{t('merchants.gatewayExploreShops')}</span>
            </Link>
          </div>
        </div>
      ) : !stores.data?.canCreate ? (
        <div className="merchants-gateway-state">
          <Tag>{t('merchants.gatewayDisabledTag')}</Tag>
          <h2>{t('merchants.gatewayDisabledTitle')}</h2>
          <p>{t('merchants.gatewayDisabledBody')}</p>
          <div className="merchants-gateway-actions">
            <Link className="button button-secondary" to={paths.help}>
              <span>{t('merchants.gatewayHelpLink')}</span>
            </Link>
            <Link className="merchants-secondary-link" to="/">
              <span>{t('merchants.backToHome')}</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="merchants-gateway-state">
          {selectedPlanBanner}
          <h2>{t('merchants.gatewayChecklistTitle')}</h2>
          <ul className="merchants-readiness-list">
            <li className="is-done">
              <CheckCircle2 size={18} aria-hidden="true" />
              <div>
                <strong>{t('merchants.checkAccountLabel')}</strong>
                <span>{t('merchants.checkAccountDone')}</span>
              </div>
            </li>
            <li
              className={
                mfaQuery.data?.session_verified
                  ? 'is-done'
                  : mfaQuery.isError
                    ? 'is-error'
                    : 'is-pending'
              }
            >
              {mfaQuery.data?.session_verified ? (
                <CheckCircle2 size={18} aria-hidden="true" />
              ) : mfaQuery.isError ? (
                <CircleAlert size={18} aria-hidden="true" />
              ) : (
                <ShieldCheck size={18} aria-hidden="true" />
              )}
              <div>
                <strong>{t('merchants.checkMfaLabel')}</strong>
                <span>
                  {mfaQuery.isPending
                    ? t('merchants.checkMfaChecking')
                    : mfaQuery.isError
                      ? t('merchants.checkMfaError')
                      : mfaQuery.data?.session_verified
                        ? t('merchants.checkMfaVerified')
                        : mfaQuery.data?.enabled
                          ? t('merchants.checkMfaNeedVerify')
                          : t('merchants.checkMfaNeedSetup')}
                </span>
              </div>
            </li>
            <li className="is-pending">
              <ClipboardList size={18} aria-hidden="true" />
              <div>
                <strong>{t('merchants.checkSetupLabel')}</strong>
                <span>{t('merchants.checkSetupPending')}</span>
              </div>
            </li>
          </ul>
          <div className="merchants-gateway-actions">
            {mfaQuery.isPending ? (
              <button
                type="button"
                className="button merchants-primary-action"
                disabled
              >
                {t('merchants.gatewayChecking')}
              </button>
            ) : mfaQuery.isError ? (
              <>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={mfaQuery.isFetching}
                  onClick={() => void mfaQuery.refetch()}
                >
                  {t('common.retry')}
                </button>
                <Link
                  className="merchants-secondary-link"
                  to={setupDestination}
                  onClick={clearGoogleReturn}
                >
                  <span>{t('merchants.actionContinueSetup')}</span>
                </Link>
              </>
            ) : mfaQuery.data?.session_verified ? (
              <Link
                className="button merchants-primary-action"
                to={setupDestination}
                onClick={clearGoogleReturn}
              >
                <span>{t('merchants.actionStartSetup')}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  className="button merchants-primary-action"
                  to={
                    selectedPlanId
                      ? authLink(paths.security, returnDestination)
                      : paths.security
                  }
                >
                  <span>
                    {t(
                      mfaQuery.data?.enabled
                        ? 'merchants.actionVerifyMfa'
                        : 'merchants.actionSetupMfa',
                    )}
                  </span>
                  <ArrowRight size={17} aria-hidden="true" />
                </Link>
                <Link
                  className="merchants-secondary-link"
                  to={setupDestination}
                  onClick={clearGoogleReturn}
                >
                  <span>{t('merchants.actionContinueSetup')}</span>
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
