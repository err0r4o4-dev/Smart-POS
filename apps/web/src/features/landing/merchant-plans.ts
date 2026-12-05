import { paths } from '../../app/routes';
import type { TranslationKey } from '../../i18n';

export type MerchantPlanId = 'starter' | 'pro' | 'business';
export type BillingCycle = 'monthly' | 'yearly';

export interface MerchantPlanDefinition {
  id: MerchantPlanId;
  nameKey: TranslationKey;
  taglineKey: TranslationKey;
  monthlyPriceKey: TranslationKey;
  yearlyPriceKey: TranslationKey;
  yearlyTotalAmountKey?: TranslationKey;
  ctaKey: TranslationKey;
  recommended?: boolean;
  contactOnly?: boolean;
  featureKeys: readonly TranslationKey[];
}

export const merchantPlans: readonly MerchantPlanDefinition[] = [
  {
    id: 'starter',
    nameKey: 'merchants.planStarterName',
    taglineKey: 'merchants.planStarterTagline',
    monthlyPriceKey: 'merchants.planStarterPriceMonthly',
    yearlyPriceKey: 'merchants.planStarterPriceYearly',
    ctaKey: 'merchants.planStarterCta',
    featureKeys: [
      'merchants.planStarterF1',
      'merchants.planStarterF2',
      'merchants.planStarterF3',
      'merchants.planStarterF4',
      'merchants.planStarterF5',
    ],
  },
  {
    id: 'pro',
    nameKey: 'merchants.planProName',
    taglineKey: 'merchants.planProTagline',
    monthlyPriceKey: 'merchants.planProPriceMonthly',
    yearlyPriceKey: 'merchants.planProPriceYearly',
    yearlyTotalAmountKey: 'merchants.planProYearlyNote',
    ctaKey: 'merchants.planProCta',
    recommended: true,
    featureKeys: [
      'merchants.planProF1',
      'merchants.planProF2',
      'merchants.planProF3',
      'merchants.planProF4',
      'merchants.planProF5',
      'merchants.planProF6',
    ],
  },
  {
    id: 'business',
    nameKey: 'merchants.planBusinessName',
    taglineKey: 'merchants.planBusinessTagline',
    monthlyPriceKey: 'merchants.planBusinessPriceMonthly',
    yearlyPriceKey: 'merchants.planBusinessPriceYearly',
    yearlyTotalAmountKey: 'merchants.planBusinessYearlyNote',
    ctaKey: 'merchants.planBusinessCta',
    contactOnly: true,
    featureKeys: [
      'merchants.planBusinessF1',
      'merchants.planBusinessF2',
      'merchants.planBusinessF3',
      'merchants.planBusinessF4',
      'merchants.planBusinessF5',
    ],
  },
];

export interface ComparisonGroup {
  titleKey: TranslationKey;
  rows: ReadonlyArray<{
    labelKey: TranslationKey;
    starterKey: TranslationKey;
    proKey: TranslationKey;
    businessKey: TranslationKey;
  }>;
}

export const merchantPlanComparisonGroups: readonly ComparisonGroup[] = [
  {
    titleKey: 'merchants.compGroupCore',
    rows: [
      {
        labelKey: 'merchants.compPosLabel',
        starterKey: 'merchants.compPosStarter',
        proKey: 'merchants.compPosPro',
        businessKey: 'merchants.compPosBusiness',
      },
      {
        labelKey: 'merchants.compMenuLabel',
        starterKey: 'merchants.compMenuStarter',
        proKey: 'merchants.compMenuPro',
        businessKey: 'merchants.compMenuBusiness',
      },
    ],
  },
  {
    titleKey: 'merchants.compGroupOperations',
    rows: [
      {
        labelKey: 'merchants.compTableQrLabel',
        starterKey: 'merchants.compTableQrStarter',
        proKey: 'merchants.compTableQrPro',
        businessKey: 'merchants.compTableQrBusiness',
      },
      {
        labelKey: 'merchants.compKitchenLabel',
        starterKey: 'merchants.compKitchenStarter',
        proKey: 'merchants.compKitchenPro',
        businessKey: 'merchants.compKitchenBusiness',
      },
    ],
  },
  {
    titleKey: 'merchants.compGroupStorefront',
    rows: [
      {
        labelKey: 'merchants.compStorefrontLabel',
        starterKey: 'merchants.compStorefrontStarter',
        proKey: 'merchants.compStorefrontPro',
        businessKey: 'merchants.compStorefrontBusiness',
      },
      {
        labelKey: 'merchants.compPaymentLabel',
        starterKey: 'merchants.compPaymentStarter',
        proKey: 'merchants.compPaymentPro',
        businessKey: 'merchants.compPaymentBusiness',
      },
    ],
  },
  {
    titleKey: 'merchants.compGroupScale',
    rows: [
      {
        labelKey: 'merchants.compSecurityLabel',
        starterKey: 'merchants.compSecurityStarter',
        proKey: 'merchants.compSecurityPro',
        businessKey: 'merchants.compSecurityBusiness',
      },
      {
        labelKey: 'merchants.compScaleLabel',
        starterKey: 'merchants.compScaleStarter',
        proKey: 'merchants.compScalePro',
        businessKey: 'merchants.compScaleBusiness',
      },
    ],
  },
];

export function parseMerchantPlan(
  value: string | null | undefined,
): MerchantPlanId | null {
  if (value === 'starter' || value === 'pro' || value === 'business') {
    return value;
  }
  return null;
}

export function parseBillingCycle(
  value: string | null | undefined,
): BillingCycle {
  return value === 'yearly' ? 'yearly' : 'monthly';
}

export function findMerchantPlan(
  planId: MerchantPlanId,
): MerchantPlanDefinition {
  return merchantPlans.find((plan) => plan.id === planId) ?? merchantPlans[1];
}

export function merchantRegisterWithPlanPath(
  plan: MerchantPlanId | null,
  billing: BillingCycle,
): string {
  if (!plan) return paths.merchants;
  const query = new URLSearchParams({ plan, billing });
  return `${paths.merchants}?${query}`;
}

export function merchantSetupWithPlanPath(
  plan: MerchantPlanId | null,
  billing: BillingCycle,
): string {
  if (!plan) return paths.setup;
  const query = new URLSearchParams({ plan, billing });
  return `${paths.setup}?${query}`;
}
