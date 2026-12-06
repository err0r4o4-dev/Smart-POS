import { useState, useMemo, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useOptionalAuth } from '../../app/AuthProvider';
import { useLanguage } from '../../app/language';
import { paths } from '../../app/routes';
import type { TranslationKey } from '../../i18n';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Clock,
  CookingPot,
  HelpCircle,
  LifeBuoy,
  LogIn,
  ReceiptText,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  UserPlus,
  Utensils,
  X,
} from 'lucide-react';
import { merchantGuide } from './help-content';
import type { CategoryKey } from './faq-content';
import './help.css';

type HelpCategoryKey = CategoryKey | 'customer' | 'merchant' | 'policy';

interface GuideItem {
  id: string;
  category: HelpCategoryKey;
  icon: typeof Store;
  titleKey: TranslationKey;
  bodyKey: TranslationKey;
  secondaryBodyKey?: TranslationKey;
  steps?: TranslationKey[];
}

interface HelpFaqItem {
  id: string;
  category: HelpCategoryKey;
  questionKey: TranslationKey;
  answerKey: TranslationKey;
}

export function HelpPage() {
  const { t } = useLanguage();
  const auth = useOptionalAuth();
  const isGuest = auth !== null && auth.state.status !== 'authenticated';
  const { hash } = useLocation();
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<HelpCategoryKey>('all');
  const [openFaqs, setOpenFaqs] = useState<Record<string, boolean>>({});

  const toggleFaq = (id: string) => {
    setOpenFaqs((prev) => ({
      ...prev,
      [id]: !(prev[id] ?? hash === `#${id}`),
    }));
  };

  const categories: { key: HelpCategoryKey; label: string }[] = useMemo(
    () =>
      isGuest
        ? [
            { key: 'all', label: t('help.categoryAll') },
            { key: 'customer', label: t('help.guestCategoryCustomer') },
            { key: 'merchant', label: t('help.guestCategoryMerchant') },
            { key: 'policy', label: t('help.guestCategoryPolicy') },
            { key: 'faq', label: t('help.categoryFaq') },
          ]
        : [
            { key: 'all', label: t('help.categoryAll') },
            { key: 'getting-started', label: t('help.categoryGettingStarted') },
            { key: 'pos', label: t('help.categoryPos') },
            { key: 'kitchen', label: t('help.categoryKitchen') },
            { key: 'menu', label: t('help.categoryMenu') },
            { key: 'faq', label: t('help.categoryFaq') },
          ],
    [isGuest, t],
  );

  const selectedCategory: HelpCategoryKey = categories.some(
    (category) => category.key === activeCategory,
  )
    ? activeCategory
    : 'all';

  function navigateCategories(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = categories.length - 1;
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : index;
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setActiveCategory(categories[next].key);
    event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  const guides: GuideItem[] = useMemo(
    () =>
      isGuest
        ? [
            {
              id: 'guest-order',
              category: 'customer',
              icon: ShoppingBag,
              titleKey: 'help.guestOrderTitle',
              bodyKey: 'help.guestOrderBody',
              steps: ['help.guestOrderStep1', 'help.guestOrderStep2'],
            },
            {
              id: 'guest-tracking',
              category: 'customer',
              icon: Clock,
              titleKey: 'help.guestTrackTitle',
              bodyKey: 'help.guestTrackBody',
              steps: ['help.guestTrackStep1', 'help.guestTrackStep2'],
            },
            {
              id: 'guest-merchant',
              category: 'merchant',
              icon: Store,
              titleKey: 'help.guestMerchantTitle',
              bodyKey: 'help.guestMerchantBody',
              steps: ['help.guestMerchantStep1', 'help.guestMerchantStep2'],
            },
            {
              id: 'guest-policy',
              category: 'policy',
              icon: ShieldCheck,
              titleKey: 'help.guestPolicyTitle',
              bodyKey: 'help.guestPolicyBody',
              steps: ['help.guestPolicyStep1', 'help.guestPolicyStep2'],
            },
          ]
        : [
            {
              id: 'setup',
              category: 'getting-started',
              icon: Store,
              titleKey: 'help.setupTitle',
              bodyKey: merchantGuide.setup.body,
              steps: ['help.setupStep1', 'help.setupStep2'],
            },
            {
              id: 'orders',
              category: 'kitchen',
              icon: CookingPot,
              titleKey: 'help.ordersTitle',
              bodyKey: merchantGuide.orders.body,
              secondaryBodyKey: 'help.statusBody',
              steps: merchantGuide.orders.steps,
            },
            {
              id: 'pos',
              category: 'pos',
              icon: ReceiptText,
              titleKey: 'help.posGuideTitle',
              bodyKey: 'help.posGuideBody',
              steps: ['help.posStep1', 'help.posStep2', 'help.posStep3'],
            },
            {
              id: 'menu',
              category: 'menu',
              icon: Utensils,
              titleKey: 'help.menuTitle',
              bodyKey: merchantGuide.menu.body,
              steps: merchantGuide.menu.steps,
            },
            {
              id: 'tracking',
              category: 'faq',
              icon: BookOpen,
              titleKey: 'help.trackingTitle',
              bodyKey: merchantGuide.tracking.body,
              secondaryBodyKey: 'help.recoveryBody',
            },
          ],
    [isGuest],
  );

  const faqs: HelpFaqItem[] = useMemo(
    () =>
      isGuest
        ? [
            {
              id: 'guest-faq-order',
              category: 'customer',
              questionKey: 'help.guestFaqOrderQ',
              answerKey: 'help.guestFaqOrderA',
            },
            {
              id: 'guest-faq-track',
              category: 'customer',
              questionKey: 'help.guestFaqTrackQ',
              answerKey: 'help.guestFaqTrackA',
            },
            {
              id: 'guest-faq-store',
              category: 'merchant',
              questionKey: 'help.guestFaqStoreQ',
              answerKey: 'help.guestFaqStoreA',
            },
            {
              id: 'guest-faq-support',
              category: 'faq',
              questionKey: 'help.guestFaqSupportQ',
              answerKey: 'help.guestFaqSupportA',
            },
          ]
        : [
            {
              id: 'faq-kitchen',
              category: 'kitchen',
              questionKey: 'help.faqKitchenQueueQ',
              answerKey: merchantGuide.kitchen.body,
            },
            {
              id: 'faq-permission',
              category: 'getting-started',
              questionKey: 'help.faqPermissionQ',
              answerKey: 'help.faqPermissionA',
            },
            {
              id: 'faq-shift',
              category: 'pos',
              questionKey: 'help.faqShiftQ',
              answerKey: 'help.faqShiftA',
            },
            {
              id: 'faq-offline',
              category: 'faq',
              questionKey: 'help.faqOfflineQ',
              answerKey: merchantGuide.offline.body,
            },
            {
              id: 'faq-online-order',
              category: 'menu',
              questionKey: 'help.faqOnlineOrderQ',
              answerKey: 'help.faqOnlineOrderA',
            },
          ],
    [isGuest],
  );

  const normalizedQuery = search.trim().toLowerCase();

  const filteredGuides = useMemo(() => {
    return guides.filter((guide) => {
      if (selectedCategory !== 'all' && guide.category !== selectedCategory) {
        return false;
      }
      if (!normalizedQuery) return true;

      const title = t(guide.titleKey).toLowerCase();
      const body = t(guide.bodyKey).toLowerCase();
      const secondary = guide.secondaryBodyKey
        ? t(guide.secondaryBodyKey).toLowerCase()
        : '';
      const stepText = (guide.steps ?? [])
        .map((step) => t(step).toLowerCase())
        .join(' ');

      return (
        title.includes(normalizedQuery) ||
        body.includes(normalizedQuery) ||
        secondary.includes(normalizedQuery) ||
        stepText.includes(normalizedQuery)
      );
    });
  }, [guides, selectedCategory, normalizedQuery, t]);

  const filteredFaqs = useMemo(() => {
    return faqs.filter((faq) => {
      if (selectedCategory !== 'all' && faq.category !== selectedCategory) {
        return false;
      }
      if (!normalizedQuery) return true;

      const question = t(faq.questionKey).toLowerCase();
      const answer = t(faq.answerKey).toLowerCase();

      return (
        question.includes(normalizedQuery) || answer.includes(normalizedQuery)
      );
    });
  }, [faqs, selectedCategory, normalizedQuery, t]);

  const totalResultsCount = filteredGuides.length + filteredFaqs.length;

  const quickShortcuts = isGuest
    ? [
        {
          to: paths.shop,
          icon: Store,
          titleKey: 'help.guestQuickShop' as const,
          descKey: 'help.guestQuickShopDesc' as const,
        },
        {
          to: paths.login,
          icon: LogIn,
          titleKey: 'help.guestQuickLogin' as const,
          descKey: 'help.guestQuickLoginDesc' as const,
        },
        {
          to: paths.register,
          icon: UserPlus,
          titleKey: 'help.guestQuickRegister' as const,
          descKey: 'help.guestQuickRegisterDesc' as const,
        },
        {
          to: paths.faq,
          icon: HelpCircle,
          titleKey: 'help.guestQuickFaq' as const,
          descKey: 'help.guestQuickFaqDesc' as const,
        },
      ]
    : [
        {
          to: '/orders',
          icon: ShoppingBag,
          titleKey: 'help.quickOrders' as const,
          descKey: 'help.quickOrdersDesc' as const,
        },
        {
          to: '/kitchen',
          icon: CookingPot,
          titleKey: 'help.quickKitchen' as const,
          descKey: 'help.quickKitchenDesc' as const,
        },
        {
          to: '/menu',
          icon: Utensils,
          titleKey: 'help.quickMenu' as const,
          descKey: 'help.quickMenuDesc' as const,
        },
        {
          to: '/settings',
          icon: Settings,
          titleKey: 'help.quickSettings' as const,
          descKey: 'help.quickSettingsDesc' as const,
        },
      ];

  return (
    <div className="help-center">
      <header className="page-heading sales-page-heading">
        <div className="sales-heading-main">
          <div>
            <h1 tabIndex={-1}>{t(isGuest ? 'help.guestTitle' : 'help.title')}</h1>
            <p>{t(isGuest ? 'help.guestDescription' : 'help.description')}</p>
          </div>
        </div>
      </header>

      {/* Search and Filters */}
      <section className="help-search-section" aria-label={t('help.eyebrow')}>
        <div className="help-search-box">
          <Search size={18} className="help-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="help-search-input"
            placeholder={t(
              isGuest
                ? 'help.guestSearchPlaceholder'
                : 'help.searchPlaceholder',
            )}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t(
              isGuest
                ? 'help.guestSearchPlaceholder'
                : 'help.searchPlaceholder',
            )}
          />
          {search && (
            <button
              type="button"
              className="help-search-clear"
              onClick={() => setSearch('')}
              aria-label={t('help.searchClear')}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>

        {search.trim() && (
          <span className="help-results-badge" role="status">
            {t('help.searchResultsCount', { count: totalResultsCount })}
          </span>
        )}

        <div
          className="help-category-bar"
          role="tablist"
          aria-label={t('help.eyebrow')}
        >
          {categories.map((cat, index) => (
            <button
              key={cat.key}
              type="button"
              role="tab"
              id={`help-category-${cat.key}`}
              aria-selected={selectedCategory === cat.key}
              aria-controls="help-category-content"
              tabIndex={selectedCategory === cat.key ? 0 : -1}
              className={`help-category-tab ${
                selectedCategory === cat.key ? 'active' : ''
              }`}
              onClick={() => setActiveCategory(cat.key)}
              onKeyDown={(event) => navigateCategories(event, index)}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </section>

      <div
        id="help-category-content"
        className="help-category-content"
        role="tabpanel"
        aria-labelledby={`help-category-${selectedCategory}`}
        tabIndex={0}
      >
      {/* Quick Shortcuts (only when not searching and on 'all' tab) */}
      {!normalizedQuery && selectedCategory === 'all' && (
        <section
          className="help-quick-section"
          aria-labelledby="help-quick-title"
        >
          <h2 id="help-quick-title" className="help-section-title">
            <Store size={20} className="help-icon" aria-hidden="true" />
            {t(
              isGuest
                ? 'help.guestQuickActionsTitle'
                : 'help.quickActionsTitle',
            )}
          </h2>
          <div className="help-quick-grid">
            {quickShortcuts.map(({ to, icon: Icon, titleKey, descKey }) => (
              <Link key={to} to={to} className="help-quick-card">
                <div className="help-quick-icon-wrap" aria-hidden="true">
                  <Icon size={22} />
                </div>
                <h3>{t(titleKey)}</h3>
                <p>{t(descKey)}</p>
                <span className="help-quick-action-link">
                  <ArrowRight size={15} aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Guides Grid */}
      {filteredGuides.length > 0 && (
        <div className="help-guide-grid help-grid">
          {filteredGuides.map((guide) => {
            const Icon = guide.icon;
            return (
              <article
                id={guide.id}
                key={guide.id}
                className="help-guide-card card"
              >
                <div className="help-guide-card-icon" aria-hidden="true">
                  <Icon size={24} className="help-icon" />
                </div>
                <h2>{t(guide.titleKey)}</h2>
                <p>{t(guide.bodyKey)}</p>
                {guide.secondaryBodyKey && <p>{t(guide.secondaryBodyKey)}</p>}

                {guide.steps && guide.steps.length > 0 && (
                  <ul className="help-steps-list">
                    {guide.steps.map((stepKey, idx) => (
                      <li key={idx} className="help-step-item">
                        <CheckCircle2
                          size={15}
                          className="help-step-bullet"
                          aria-hidden="true"
                        />
                        <span>{t(stepKey)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* FAQs Section */}
      {filteredFaqs.length > 0 && (
        <section className="help-faq-section" aria-labelledby="help-faq-title">
          <h2 id="help-faq-title" className="help-section-title">
            <HelpCircle size={20} className="help-icon" aria-hidden="true" />
            {t('help.faqSectionTitle')}
          </h2>
          <div className="help-faq-list">
            {filteredFaqs.map((faq) => {
              const isOpen = openFaqs[faq.id] ?? hash === `#${faq.id}`;
              return (
                <div
                  id={faq.id}
                  key={faq.id}
                  className={`help-faq-item ${isOpen ? 'open' : ''}`}
                >
                  <button
                    type="button"
                    className="help-faq-trigger"
                    aria-expanded={isOpen}
                    aria-controls={`${faq.id}-answer`}
                    onClick={() => toggleFaq(faq.id)}
                  >
                    <span>{t(faq.questionKey)}</span>
                    <ChevronDown
                      size={18}
                      className="help-faq-chevron"
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div
                      id={`${faq.id}-answer`}
                      className="help-faq-answer"
                      role="region"
                    >
                      <p>{t(faq.answerKey)}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Empty State when search returns 0 */}
      {totalResultsCount === 0 && (
        <div className="help-empty-state">
          <HelpCircle
            size={36}
            style={{ color: 'var(--text-tertiary)' }}
            aria-hidden="true"
          />
          <h3>{t('help.noResults')}</h3>
          <p>{t('help.noResultsHint')}</p>
        </div>
      )}

      </div>

      {/* Support Card */}
      <aside
        id="help-support"
        className="help-support-card"
        aria-label={t('help.supportTitle')}
      >
        <div className="help-support-left">
          <div className="help-support-icon" aria-hidden="true">
            <LifeBuoy size={26} />
          </div>
          <div className="help-support-info">
            <h3>{t('help.supportTitle')}</h3>
            <p>{t('help.supportDescription')}</p>
            <p style={{ marginTop: 4, color: 'var(--text-tertiary)' }}>
              {t(isGuest ? 'help.guestSupportContact' : 'help.supportContact')}
            </p>
            <p>
              <a className="underline" href="/images/home/photo-credits.html">
                {t('landing.photoCredits')}
              </a>
            </p>
          </div>
        </div>
        <div className="help-support-badge">
          <Clock size={15} aria-hidden="true" />
          <span>{t('help.supportHours')}</span>
        </div>
      </aside>
    </div>
  );
}
