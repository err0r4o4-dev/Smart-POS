import { useMemo, useSyncExternalStore } from 'react';
import { useOptionalAuth } from '../../app/AuthProvider';
import { paths } from '../../app/routes';
import { landing } from '../../i18n/landing';
import type { ShopDirectoryEntry } from '../../lib/storefront-api';
import { foodCategories, foodCategory } from './food-categories';
import { STOREFRONT_PROFILES } from './storefront-profiles';

export type InterestKind = 'category' | 'query' | 'dish' | 'store';

export interface InterestEntry {
  key: string;
  kind: InterestKind;
  label: string;
  categoryCode?: string;
  shopSlug?: string;
  shopName?: string;
  score: number;
  hits: number;
  lastSeenAt: number;
}

export interface PopularSuggestion {
  id: string;
  label: string;
  to: string;
  source: 'personalized' | 'default';
  kind: InterestKind | 'default';
}

export interface PopularSuggestionsResult {
  personalized: boolean;
  items: PopularSuggestion[];
}

interface InterestStore {
  version: 1;
  entries: InterestEntry[];
}

export const DEFAULT_POPULAR_SEARCHES: Record<'th' | 'en', readonly string[]> =
  {
    th: ['ข้าวกะเพรา', 'ก๋วยเตี๋ยว', 'ชาไข่มุก', 'ของทอด', 'ส้มตำ'],
    en: ['Krapao', 'Noodles', 'Bubble tea', 'Fried food', 'Som tam'],
  };

const DEFAULT_TERM_CATEGORIES: Record<string, string> = {
  [normalizeComparable('ก๋วยเตี๋ยว')]: 'noodles',
  noodles: 'noodles',
  [normalizeComparable('ของทอด')]: 'fried',
  'fried food': 'fried',
};

const STORAGE_PREFIX = 'smartpos.customer-interests:v1:';
const INTERESTS_EVENT = 'smartpos-customer-interests';
const FAVORITES_EVENT = 'smartpos-shop-favorites';
const CART_EVENT = 'smartpos-shop-cart';
const DIRECTORY_FAVORITES_KEY = 'shop-favorites::directory';
const CART_KEY_PREFIX = 'shop-cart:';
const HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 60;
const MIN_RETAINED_SCORE = 0.1;
const MIN_DISPLAY_SCORE = 0.25;
const ALLOWED_KINDS = new Set<InterestKind>([
  'category',
  'query',
  'dish',
  'store',
]);

const CATEGORY_KEYWORDS: ReadonlyArray<{
  code: string;
  phrases: readonly string[];
  words: readonly string[];
}> = [
  {
    code: 'made-to-order',
    phrases: [
      'อาหารตามสั่ง',
      'ตามสั่ง',
      'กะเพรา',
      'กระเพรา',
      'ข้าวผัด',
      'คะน้าหมูกรอบ',
      'หมูกระเทียม',
      'ข้าวราด',
      'ข้าวจานเดียว',
      'made to order',
      'fried rice',
      'holy basil',
    ],
    words: ['krapao', 'kaprao', 'basil'],
  },
  {
    code: 'noodles',
    phrases: [
      'ก๋วยเตี๋ยว',
      'บะหมี่',
      'เมนูเส้น',
      'เส้นเล็ก',
      'เส้นใหญ่',
      'เส้นหมี่',
      'ราดหน้า',
      'ผัดซีอิ๊ว',
      'เย็นตาโฟ',
      'ก๋วยจั๊บ',
      'ก๋วยเตี๋ยวเรือ',
      'ก๋วยเตี๋ยวต้มยำ',
      'ผัดไทย',
      'สุกี้',
    ],
    words: ['noodle', 'noodles', 'ramen', 'pho', 'pad thai'],
  },
  {
    code: 'isan',
    phrases: [
      'อาหารอีสาน',
      'อีสาน',
      'ส้มตำ',
      'ตำไทย',
      'ตำปูปลาร้า',
      'ตำข้าวโพด',
      'ตำแตง',
      'ลาบ',
      'น้ำตกหมู',
      'น้ำตกเนื้อ',
      'คอหมูย่าง',
      'ไก่ย่าง',
      'ข้าวเหนียว',
      'แจ่ว',
      'som tam',
    ],
    words: ['isan', 'larb', 'papaya salad'],
  },
  {
    code: 'fried',
    phrases: [
      'ของทอด',
      'ไก่ทอด',
      'หมูทอด',
      'ลูกชิ้นทอด',
      'เฟรนช์ฟรายส์',
      'นักเก็ต',
      'เทมปุระ',
      'ปลาทอด',
      'หมูสามชั้นทอด',
      'รวมทอด',
      'fried food',
      'fried chicken',
    ],
    words: ['fried', 'nuggets', 'fries', 'tempura'],
  },
  {
    code: 'drinks',
    phrases: [
      'เครื่องดื่ม',
      'ชาไข่มุก',
      'ชานม',
      'ชาไทย',
      'ชาเขียว',
      'ชาเย็น',
      'ชาดำ',
      'ชามะนาว',
      'มัทฉะ',
      'กาแฟ',
      'เอสเปรสโซ',
      'อเมริกาโน',
      'ลาเต้',
      'คาปูชิโน',
      'โกโก้',
      'น้ำปั่น',
      'อิตาเลียนโซดา',
      'คาเฟ่',
      'bubble tea',
      'milk tea',
      'thai tea',
    ],
    words: [
      'ชา',
      'tea',
      'coffee',
      'matcha',
      'latte',
      'drinks',
      'drink',
      'cafe',
      'beverage',
    ],
  },
  {
    code: 'desserts',
    phrases: [
      'ของหวาน',
      'ขนมหวาน',
      'เบเกอรี่',
      'ขนมไทย',
      'บิงซู',
      'ไอศกรีม',
      'เครป',
      'วาฟเฟิล',
      'ฮันนี่โทสต์',
      'บราวนี่',
      'เค้ก',
      'โรตี',
      'บัวลอย',
      'ทับทิมกรอบ',
      'ข้าวเหนียวมะม่วง',
    ],
    words: [
      'dessert',
      'desserts',
      'cake',
      'bakery',
      'sweet',
      'bingsu',
      'ice cream',
    ],
  },
  {
    code: 'healthy',
    phrases: [
      'อาหารสุขภาพ',
      'สุขภาพ',
      'สลัด',
      'อาหารคลีน',
      'อกไก่',
      'อะโวคาโด',
      'สลัดโรล',
      'healthy food',
    ],
    words: ['healthy', 'salad', 'clean', 'vegan', 'vegetarian'],
  },
  {
    code: 'snacks',
    phrases: [
      'อาหารทานเล่น',
      'ของว่าง',
      'ของกินเล่น',
      'เกี๊ยวทอด',
      'ปอเปี๊ยะ',
      'ทาโกะยากิ',
      'ลูกชิ้นปิ้ง',
      'หมูปิ้ง',
      'ขนมจีบ',
    ],
    words: ['snack', 'snacks', 'appetizer'],
  },
  {
    code: 'southern-thai',
    phrases: [
      'อาหารใต้',
      'ข้าวแกง',
      'แกงไตปลา',
      'คั่วกลิ้ง',
      'หมูฮ้อง',
      'ใบเหลียงผัดไข่',
      'แกงเหลือง',
      'southern thai',
    ],
    words: ['southern'],
  },
  {
    code: 'northern-thai',
    phrases: [
      'อาหารเหนือ',
      'ข้าวซอย',
      'ขนมจีนน้ำเงี้ยว',
      'น้ำเงี้ยว',
      'ไส้อั่ว',
      'น้ำพริกหนุ่ม',
      'แกงฮังเล',
      'northern thai',
    ],
    words: ['northern', 'khao soi'],
  },
  {
    code: 'seafood',
    phrases: [
      'ซีฟู้ด',
      'อาหารทะเล',
      'ทะเลเผา',
      'ปลาเผา',
      'กุ้งเผา',
      'ต้มยำกุ้ง',
      'ปลาหมึก',
      'หมึกย่าง',
      'หอยแครง',
      'ปูม้า',
    ],
    words: ['seafood', 'shrimp', 'crab', 'squid'],
  },
  {
    code: 'breakfast',
    phrases: [
      'อาหารเช้า',
      'โจ๊ก',
      'ข้าวต้ม',
      'ปาท่องโก๋',
      'ไข่กระทะ',
      'แซนด์วิช',
      'ต้มเลือดหมู',
      'น้ำเต้าหู้',
    ],
    words: ['breakfast', 'congee', 'sandwich', 'porridge'],
  },
  {
    code: 'asian',
    phrases: [
      'อาหารเอเชีย',
      'อาหารญี่ปุ่น',
      'อาหารเกาหลี',
      'อาหารจีน',
      'ซูชิ',
      'ข้าวหน้าเนื้อ',
      'ข้าวหน้าหมู',
      'ทงคัตสึ',
      'ต๊อกบกกี',
      'บิบิมบับ',
      'ติ่มซำ',
      'ซาลาเปา',
      'asian food',
    ],
    words: ['asian', 'japanese', 'korean', 'chinese', 'sushi', 'dim sum'],
  },
];

const memory = new Map<string, string>();
function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}${scope}`;
}

export function interestScopeForUser(userId?: string | null): string {
  const clean = typeof userId === 'string' ? userId.trim() : '';
  return clean ? `user:${clean}` : 'guest';
}

export function useInterestScope(): string {
  const auth = useOptionalAuth();
  const userId =
    auth?.state.status === 'authenticated'
      ? auth.state.session?.user.id
      : undefined;
  return interestScopeForUser(userId);
}

export function useInterestScopeSettled(): boolean {
  const auth = useOptionalAuth();
  return auth?.state.status !== 'loading';
}

function safeGetStorage(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try {
    return typeof localStorage === 'undefined'
      ? null
      : localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
      memory.delete(key);
      return;
    }
  } catch {
    // Fall back to in-memory storage when localStorage is unavailable or full.
  }
  memory.set(key, value);
}

function cleanText(raw: string): string {
  if (typeof raw !== 'string') return '';
  let sanitized = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    sanitized += code <= 0x1f || code === 0x7f ? ' ' : raw[i];
  }
  return sanitized.replace(/\s+/g, ' ').trim();
}

function normalizeComparable(raw: string): string {
  return cleanText(raw).normalize('NFKC').toLocaleLowerCase('th');
}

function categoryLabel(
  code: string,
  language: 'th' | 'en',
): string | undefined {
  const category = foodCategory(code);
  if (!category) return undefined;
  const suffix = category.label.replace(
    /^landing\./,
    '',
  ) as keyof typeof landing.th;
  return landing[language][suffix];
}

function exactCategoryFromText(text: string): string | undefined {
  const comparable = normalizeComparable(text);
  if (!comparable) return undefined;
  for (const { code } of foodCategories) {
    const thLabel = categoryLabel(code, 'th');
    const enLabel = categoryLabel(code, 'en');
    if (
      (thLabel && normalizeComparable(thLabel) === comparable) ||
      (enLabel && normalizeComparable(enLabel) === comparable)
    ) {
      return code;
    }
  }
  return undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function inferCategoriesFromText(text: string): string[] {
  const comparable = normalizeComparable(text);
  if (!comparable || comparable.length < 2) return [];
  const matched = new Set<string>();
  const exact = exactCategoryFromText(comparable);
  if (exact) matched.add(exact);

  for (const rule of CATEGORY_KEYWORDS) {
    if (
      rule.phrases.some((phrase) =>
        comparable.includes(normalizeComparable(phrase)),
      )
    ) {
      matched.add(rule.code);
      continue;
    }
    for (const word of rule.words) {
      if (comparable === word) {
        matched.add(rule.code);
        break;
      }
      if (/^[a-z0-9 ]+$/i.test(word)) {
        const pattern = new RegExp(`\\b${escapeRegExp(word)}\\b`, 'i');
        if (pattern.test(comparable)) {
          matched.add(rule.code);
          break;
        }
      }
    }
  }
  return [...matched];
}

function validEntry(item: unknown): item is InterestEntry {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const candidate = item as Record<string, unknown>;
  if (
    typeof candidate.key !== 'string' ||
    !candidate.key ||
    candidate.key === '__proto__' ||
    candidate.key === 'constructor' ||
    candidate.key === 'prototype'
  ) {
    return false;
  }
  if (
    typeof candidate.kind !== 'string' ||
    !ALLOWED_KINDS.has(candidate.kind as InterestKind)
  ) {
    return false;
  }
  if (typeof candidate.label !== 'string' || !candidate.label.trim()) {
    return false;
  }
  if (
    typeof candidate.score !== 'number' ||
    !Number.isFinite(candidate.score) ||
    candidate.score <= 0
  ) {
    return false;
  }
  if (
    typeof candidate.hits !== 'number' ||
    !Number.isFinite(candidate.hits) ||
    candidate.hits <= 0
  ) {
    return false;
  }
  if (
    typeof candidate.lastSeenAt !== 'number' ||
    !Number.isFinite(candidate.lastSeenAt) ||
    candidate.lastSeenAt <= 0
  ) {
    return false;
  }
  if (
    candidate.categoryCode !== undefined &&
    (typeof candidate.categoryCode !== 'string' ||
      !foodCategory(candidate.categoryCode))
  ) {
    return false;
  }
  if (
    candidate.shopSlug !== undefined &&
    typeof candidate.shopSlug !== 'string'
  ) {
    return false;
  }
  if (
    candidate.shopName !== undefined &&
    typeof candidate.shopName !== 'string'
  ) {
    return false;
  }
  return true;
}

function readStore(scope: string): InterestEntry[] {
  const raw = safeGetStorage(storageKey(scope));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return [];
    }
    const obj = parsed as { version?: unknown; entries?: unknown };
    if (obj.version !== 1 || !Array.isArray(obj.entries)) return [];
    return obj.entries.filter(validEntry);
  } catch {
    return [];
  }
}

function decayedScore(score: number, lastSeenAt: number, now: number): number {
  const elapsed = Math.max(0, now - lastSeenAt);
  if (elapsed === 0) return score;
  return score * Math.pow(0.5, elapsed / HALF_LIFE_MS);
}

interface PendingMutation {
  key: string;
  kind: InterestKind;
  label: string;
  categoryCode?: string;
  shopSlug?: string;
  shopName?: string;
  delta: number;
  countHit?: boolean;
}

function applyMutations(
  scope: string,
  mutations: readonly PendingMutation[],
  now: number = Date.now(),
): void {
  if (!mutations.length) return;
  const current = readStore(scope);
  const map = new Map<string, InterestEntry>();
  for (const entry of current) {
    const score = decayedScore(entry.score, entry.lastSeenAt, now);
    if (score > MIN_RETAINED_SCORE) {
      map.set(entry.key, { ...entry, score, lastSeenAt: now });
    }
  }

  for (const mutation of mutations) {
    if (!Number.isFinite(mutation.delta) || mutation.delta === 0) continue;
    const existing = map.get(mutation.key);
    const baseScore = existing ? existing.score : 0;
    const nextScore = baseScore + mutation.delta;
    if (nextScore <= MIN_RETAINED_SCORE) {
      map.delete(mutation.key);
      continue;
    }
    const hits = existing
      ? existing.hits +
        (mutation.countHit !== false && mutation.delta > 0 ? 1 : 0)
      : 1;
    map.set(mutation.key, {
      key: mutation.key,
      kind: mutation.kind,
      label: mutation.label,
      ...(mutation.categoryCode || existing?.categoryCode
        ? { categoryCode: mutation.categoryCode ?? existing?.categoryCode }
        : {}),
      ...(mutation.shopSlug || existing?.shopSlug
        ? { shopSlug: mutation.shopSlug ?? existing?.shopSlug }
        : {}),
      ...(mutation.shopName || existing?.shopName
        ? { shopName: mutation.shopName ?? existing?.shopName }
        : {}),
      score: Number(nextScore.toFixed(4)),
      hits,
      lastSeenAt: now,
    });
  }

  const nextEntries = [...map.values()]
    .sort((a, b) => b.score - a.score || b.lastSeenAt - a.lastSeenAt)
    .slice(0, MAX_ENTRIES);

  const payload: InterestStore = { version: 1, entries: nextEntries };
  safeSetStorage(storageKey(scope), JSON.stringify(payload));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(INTERESTS_EVENT, { detail: scope }));
  }
}

function resolveCategoriesForStore(
  slug: string,
  categoryCodes?: readonly string[],
): string[] {
  const profile = STOREFRONT_PROFILES[slug];
  const merged = new Set<string>();
  for (const code of categoryCodes ?? []) {
    if (foodCategory(code)) merged.add(code);
  }
  for (const code of profile?.category_codes ?? []) {
    if (foodCategory(code)) merged.add(code);
  }
  return [...merged];
}
export function recordSearchInterest(
  query: string,
  options: {
    scope?: string;
    shopSlug?: string;
    shopName?: string;
    now?: number;
  } = {},
): void {
  const clean = cleanText(query);
  if (clean.length < 2 || clean.length > 60) return;
  const scope = options.scope ?? 'guest';
  const comparable = normalizeComparable(clean);
  if (!comparable) return;
  const shopSlug = options.shopSlug ? cleanText(options.shopSlug) : '';
  const shopName = options.shopName ? cleanText(options.shopName) : '';
  const mutations: PendingMutation[] = [];

  if (shopSlug) {
    mutations.push({
      key: `dish:${shopSlug}:${comparable}`,
      kind: 'dish',
      label: clean,
      shopSlug,
      ...(shopName ? { shopName } : {}),
      delta: 4,
    });
  } else {
    const exactCat = exactCategoryFromText(clean);
    if (exactCat) {
      mutations.push({
        key: `category:${exactCat}`,
        kind: 'category',
        label: exactCat,
        categoryCode: exactCat,
        delta: 4.5,
      });
    } else {
      mutations.push({
        key: `query:${comparable}`,
        kind: 'query',
        label: clean,
        delta: 4,
      });
    }
  }

  for (const code of inferCategoriesFromText(clean)) {
    if (!shopSlug && exactCategoryFromText(clean) === code) continue;
    mutations.push({
      key: `category:${code}`,
      kind: 'category',
      label: code,
      categoryCode: code,
      delta: 2,
      countHit: false,
    });
  }

  applyMutations(scope, mutations, options.now);
}

export function recordCategoryInterest(
  categoryCode: string,
  options: { scope?: string; weight?: number; now?: number } = {},
): void {
  if (!foodCategory(categoryCode)) return;
  const scope = options.scope ?? 'guest';
  const weight = options.weight ?? 4;
  applyMutations(
    scope,
    [
      {
        key: `category:${categoryCode}`,
        kind: 'category',
        label: categoryCode,
        categoryCode,
        delta: weight,
      },
    ],
    options.now,
  );
}

function buildStoreMutations(
  store: {
    slug: string;
    name?: string;
    category_codes?: readonly string[];
  },
  weight: number,
  countHit = true,
): PendingMutation[] {
  const slug = cleanText(store.slug);
  if (!slug) return [];
  const name = store.name ? cleanText(store.name) : '';
  const categories = resolveCategoriesForStore(slug, store.category_codes);
  const mutations: PendingMutation[] = [];

  if (name && name.length <= 60) {
    mutations.push({
      key: `store:${slug}`,
      kind: 'store',
      label: name,
      shopSlug: slug,
      shopName: name,
      delta: weight,
      countHit,
    });
  }

  const categoryWeight = Math.max(
    1,
    Number((Math.abs(weight) * 0.6).toFixed(2)),
  );
  for (const code of categories) {
    mutations.push({
      key: `category:${code}`,
      kind: 'category',
      label: code,
      categoryCode: code,
      delta: weight < 0 ? -categoryWeight : categoryWeight,
      countHit: false,
    });
  }
  return mutations;
}

export function recordStoreInterest(
  store: {
    slug: string;
    name?: string;
    category_codes?: readonly string[];
  },
  options: { scope?: string; weight?: number; now?: number } = {},
): void {
  const scope = options.scope ?? 'guest';
  const weight = options.weight ?? 2.5;
  applyMutations(scope, buildStoreMutations(store, weight), options.now);
}

export function recordStoreFavoriteToggle(
  store: {
    slug: string;
    name?: string;
    category_codes?: readonly string[];
  },
  isNowFavorite: boolean,
  scope = 'guest',
  now?: number,
): void {
  const weight = isNowFavorite ? 5 : -5;
  applyMutations(scope, buildStoreMutations(store, weight, isNowFavorite), now);
}

function buildMenuItemMutations(
  input: {
    productName: string;
    shopSlug?: string;
    shopName?: string;
    categoryCodes?: readonly string[];
    menuCategoryName?: string;
  },
  weight: number,
  countHit = true,
): PendingMutation[] {
  const cleanName = cleanText(input.productName);
  const comparable = normalizeComparable(cleanName);
  if (cleanName.length < 2 || cleanName.length > 60 || !comparable) return [];

  const shopSlug = input.shopSlug ? cleanText(input.shopSlug) : '';
  const shopName = input.shopName ? cleanText(input.shopName) : '';
  const mutations: PendingMutation[] = [
    {
      key: `dish:${shopSlug || 'any'}:${comparable}`,
      kind: 'dish',
      label: cleanName,
      ...(shopSlug ? { shopSlug } : {}),
      ...(shopName ? { shopName } : {}),
      delta: weight,
      countHit,
    },
  ];

  const dishCategories = [
    ...inferCategoriesFromText(cleanName),
    ...(input.menuCategoryName
      ? inferCategoriesFromText(input.menuCategoryName)
      : []),
  ];
  const fallbackStoreCategories =
    dishCategories.length > 0
      ? []
      : shopSlug
        ? resolveCategoriesForStore(shopSlug, input.categoryCodes)
        : (input.categoryCodes ?? []).filter((c) => Boolean(foodCategory(c)));
  const inferred = new Set<string>([
    ...dishCategories,
    ...fallbackStoreCategories,
  ]);

  const catWeight = Math.max(0.75, Number((Math.abs(weight) * 0.4).toFixed(2)));
  for (const code of inferred) {
    mutations.push({
      key: `category:${code}`,
      kind: 'category',
      label: code,
      categoryCode: code,
      delta: weight < 0 ? -catWeight : catWeight,
      countHit: false,
    });
  }

  return mutations;
}

export function recordMenuItemInterest(
  input: {
    productName: string;
    shopSlug?: string;
    shopName?: string;
    categoryCodes?: readonly string[];
    menuCategoryName?: string;
  },
  options: { scope?: string; weight?: number; now?: number } = {},
): void {
  const scope = options.scope ?? 'guest';
  const weight = options.weight ?? 2;
  applyMutations(scope, buildMenuItemMutations(input, weight), options.now);
}

export function recordMenuItemFavoriteToggle(
  input: {
    productName: string;
    shopSlug?: string;
    shopName?: string;
    categoryCodes?: readonly string[];
    menuCategoryName?: string;
  },
  isNowFavorite: boolean,
  scope = 'guest',
  now?: number,
): void {
  const weight = isNowFavorite ? 4 : -4;
  applyMutations(
    scope,
    buildMenuItemMutations(input, weight, isNowFavorite),
    now,
  );
}

export function recordMenuCategoryClick(
  menuCategoryName: string,
  options: { scope?: string; now?: number } = {},
): void {
  const codes = inferCategoriesFromText(menuCategoryName);
  if (!codes.length) return;
  const scope = options.scope ?? 'guest';
  applyMutations(
    scope,
    codes.map((code) => ({
      key: `category:${code}`,
      kind: 'category',
      label: code,
      categoryCode: code,
      delta: 2,
    })),
    options.now,
  );
}

export function recordOrderPlaced(
  input: {
    shopSlug: string;
    shopName?: string;
    categoryCodes?: readonly string[];
    items?: ReadonlyArray<{ product_name?: string }>;
  },
  scope = 'guest',
  now?: number,
): void {
  const mutations: PendingMutation[] = [
    ...buildStoreMutations(
      {
        slug: input.shopSlug,
        name: input.shopName,
        category_codes: input.categoryCodes,
      },
      6,
    ),
  ];

  const items = Array.isArray(input.items) ? input.items : [];
  for (const item of items.slice(0, 10)) {
    if (typeof item?.product_name !== 'string') continue;
    mutations.push(
      ...buildMenuItemMutations(
        {
          productName: item.product_name,
          shopSlug: input.shopSlug,
          shopName: input.shopName,
          categoryCodes: input.categoryCodes,
        },
        8,
      ),
    );
  }

  applyMutations(scope, mutations, now);
}

export function recordPopularSuggestionClick(
  suggestion: PopularSuggestion,
  scope = 'guest',
  now?: number,
): void {
  if (suggestion.source === 'default') {
    recordSearchInterest(suggestion.label, { scope, now });
    return;
  }
  if (suggestion.kind === 'category') {
    const code = suggestion.id.replace(/^category:/, '');
    recordCategoryInterest(code, { scope, weight: 1.5, now });
    return;
  }
  if (suggestion.kind === 'query') {
    recordSearchInterest(suggestion.label, { scope, now });
    return;
  }
  if (suggestion.kind === 'dish') {
    const prefix = suggestion.id.slice('dish:'.length);
    const colon = prefix.indexOf(':');
    const rawSlug = colon > 0 ? prefix.slice(0, colon) : '';
    const shopSlug = rawSlug && rawSlug !== 'any' ? rawSlug : undefined;
    recordMenuItemInterest(
      { productName: suggestion.label, shopSlug },
      { scope, weight: 1.5, now },
    );
    return;
  }
  if (suggestion.kind === 'store') {
    const slug = suggestion.id.replace(/^store:/, '');
    recordStoreInterest(
      { slug, name: suggestion.label },
      { scope, weight: 1.5, now },
    );
  }
}

function readPassiveFavoriteSlugs(): string[] {
  const raw = safeGetStorage(DIRECTORY_FAVORITES_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is string =>
          typeof item === 'string' && item.trim().length > 0,
      )
      .slice(0, 30);
  } catch {
    return [];
  }
}

function readPassiveCartSignals(): Array<{
  shopSlug: string;
  productNames: string[];
}> {
  if (typeof localStorage === 'undefined') return [];
  const results: Array<{ shopSlug: string; productNames: string[] }> = [];
  try {
    const total = Math.min(localStorage.length, 150);
    for (let index = 0; index < total; index += 1) {
      const key = localStorage.key(index);
      if (!key || !key.startsWith(CART_KEY_PREFIX)) continue;
      const shopSlug = key.slice(CART_KEY_PREFIX.length);
      if (!shopSlug) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.length === 0) continue;
      const productNames: string[] = [];
      for (const item of parsed.slice(0, 20)) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as { product_name?: unknown }).product_name === 'string'
        ) {
          const clean = cleanText(
            (item as { product_name: string }).product_name,
          );
          if (clean.length >= 2 && clean.length <= 60) productNames.push(clean);
        }
      }
      if (productNames.length) results.push({ shopSlug, productNames });
    }
  } catch {
    return [];
  }
  return results;
}

function buildGuestPassiveSignature(): string {
  const fav = safeGetStorage(DIRECTORY_FAVORITES_KEY) ?? '';
  const carts: string[] = [];
  if (typeof localStorage !== 'undefined') {
    try {
      const total = Math.min(localStorage.length, 150);
      for (let index = 0; index < total; index += 1) {
        const key = localStorage.key(index);
        if (key && key.startsWith(CART_KEY_PREFIX)) {
          carts.push(`${key}=${localStorage.getItem(key) ?? ''}`);
        }
      }
      carts.sort();
    } catch {
      // Ignore storage access failures.
    }
  }
  return `${fav}|${carts.join('|')}`;
}

function readSnapshotString(scope: string): string {
  const primary = safeGetStorage(storageKey(scope)) ?? '';
  if (scope !== 'guest') return primary;
  return `${primary}::${buildGuestPassiveSignature()}`;
}

function defaultPopularItems(language: 'th' | 'en'): PopularSuggestion[] {
  return DEFAULT_POPULAR_SEARCHES[language].map((term) => ({
    id: `default:${term}`,
    label: term,
    to: `${paths.shop}?q=${encodeURIComponent(term)}`,
    source: 'default',
    kind: 'default',
  }));
}

function resolveCandidateDisplay(
  entry: InterestEntry,
  language: 'th' | 'en',
  shopBySlug: Map<string, ShopDirectoryEntry>,
): Omit<PopularSuggestion, 'source'> | null {
  if (entry.kind === 'category') {
    const code = entry.categoryCode ?? entry.label;
    const label = categoryLabel(code, language);
    if (!label) return null;
    return {
      id: entry.key,
      label,
      to: `${paths.shop}?category=${encodeURIComponent(code)}`,
      kind: 'category',
    };
  }

  if (entry.kind === 'store') {
    const slug = entry.shopSlug ?? entry.key.replace(/^store:/, '');
    if (!slug) return null;
    const directoryShop = shopBySlug.get(slug);
    const label =
      directoryShop?.name ??
      entry.shopName ??
      (entry.label !== slug ? entry.label : '');
    if (!label) return null;
    return {
      id: entry.key,
      label,
      to: `${paths.shop}/${encodeURIComponent(slug)}`,
      kind: 'store',
    };
  }

  if (entry.kind === 'dish') {
    const to = entry.shopSlug
      ? `${paths.shop}/${encodeURIComponent(entry.shopSlug)}?q=${encodeURIComponent(entry.label)}`
      : `${paths.shop}?q=${encodeURIComponent(entry.label)}`;
    return {
      id: entry.key,
      label: entry.label,
      to,
      kind: 'dish',
    };
  }

  return {
    id: entry.key,
    label: entry.label,
    to: `${paths.shop}?q=${encodeURIComponent(entry.label)}`,
    kind: 'query',
  };
}

const KIND_TIE_PRIORITY: Record<InterestKind, number> = {
  category: 4,
  dish: 3,
  store: 2,
  query: 1,
};

export function getPopularSuggestions({
  language,
  scope = 'guest',
  shops,
  now = Date.now(),
  limit = 5,
}: {
  language: 'th' | 'en';
  scope?: string;
  shops?: readonly ShopDirectoryEntry[];
  now?: number;
  limit?: number;
}): PopularSuggestionsResult {
  const shopBySlug = new Map<string, ShopDirectoryEntry>();
  for (const shop of shops ?? []) {
    if (shop?.slug) shopBySlug.set(shop.slug, shop);
  }

  const explicitEntries = readStore(scope);
  const candidateMap = new Map<
    string,
    InterestEntry & { effectiveScore: number }
  >();

  for (const entry of explicitEntries) {
    const effectiveScore = decayedScore(entry.score, entry.lastSeenAt, now);
    if (effectiveScore >= MIN_DISPLAY_SCORE) {
      candidateMap.set(entry.key, { ...entry, effectiveScore });
    }
  }

  if (scope === 'guest') {
    for (const slug of readPassiveFavoriteSlugs()) {
      const storeKey = `store:${slug}`;
      const hadExplicitStore = candidateMap.has(storeKey);
      const shop = shopBySlug.get(slug);
      const cats = resolveCategoriesForStore(slug, shop?.category_codes);
      if (!hadExplicitStore) {
        if (shop?.name) {
          candidateMap.set(storeKey, {
            key: storeKey,
            kind: 'store',
            label: shop.name,
            shopSlug: slug,
            shopName: shop.name,
            score: 4.5,
            hits: 1,
            lastSeenAt: now,
            effectiveScore: 4.5,
          });
        }
        for (const code of cats) {
          const catKey = `category:${code}`;
          if (!candidateMap.has(catKey)) {
            candidateMap.set(catKey, {
              key: catKey,
              kind: 'category',
              label: code,
              categoryCode: code,
              score: 2.5,
              hits: 1,
              lastSeenAt: now,
              effectiveScore: 2.5,
            });
          }
        }
      }
    }

    for (const cartEntry of readPassiveCartSignals()) {
      const shop = shopBySlug.get(cartEntry.shopSlug);
      const cats = resolveCategoriesForStore(
        cartEntry.shopSlug,
        shop?.category_codes,
      );
      for (const productName of cartEntry.productNames) {
        const comparable = normalizeComparable(productName);
        if (!comparable) continue;
        const dishKey = `dish:${cartEntry.shopSlug}:${comparable}`;
        if (!candidateMap.has(dishKey)) {
          candidateMap.set(dishKey, {
            key: dishKey,
            kind: 'dish',
            label: productName,
            shopSlug: cartEntry.shopSlug,
            ...(shop?.name ? { shopName: shop.name } : {}),
            score: 5,
            hits: 1,
            lastSeenAt: now,
            effectiveScore: 5,
          });
        }
        for (const code of [...inferCategoriesFromText(productName), ...cats]) {
          const catKey = `category:${code}`;
          if (!candidateMap.has(catKey)) {
            candidateMap.set(catKey, {
              key: catKey,
              kind: 'category',
              label: code,
              categoryCode: code,
              score: 2.2,
              hits: 1,
              lastSeenAt: now,
              effectiveScore: 2.2,
            });
          }
        }
      }
    }
  }

  const ranked = [...candidateMap.values()].sort(
    (a, b) =>
      b.effectiveScore - a.effectiveScore ||
      KIND_TIE_PRIORITY[b.kind] - KIND_TIE_PRIORITY[a.kind] ||
      b.lastSeenAt - a.lastSeenAt,
  );

  if (ranked.length === 0) {
    return {
      personalized: false,
      items: defaultPopularItems(language).slice(0, limit),
    };
  }

  const selected: PopularSuggestion[] = [];
  const seenLabels = new Set<string>();
  const selectedCategoryCodes = new Set<string>();
  const deferredStores: Array<{
    item: PopularSuggestion;
    comparable: string;
  }> = [];
  let storeCount = 0;

  for (const candidate of ranked) {
    if (selected.length >= limit) break;
    const resolved = resolveCandidateDisplay(candidate, language, shopBySlug);
    if (!resolved) continue;
    const comparable = normalizeComparable(resolved.label);
    if (!comparable || seenLabels.has(comparable)) continue;

    if (resolved.kind === 'store' && storeCount >= 2) {
      deferredStores.push({
        item: { ...resolved, source: 'personalized' },
        comparable,
      });
      continue;
    }

    seenLabels.add(comparable);
    if (resolved.kind === 'category') {
      const code = resolved.id.replace(/^category:/, '');
      if (code) selectedCategoryCodes.add(code);
    }
    if (resolved.kind === 'store') storeCount += 1;
    selected.push({ ...resolved, source: 'personalized' });
  }

  for (const deferred of deferredStores) {
    if (selected.length >= limit) break;
    if (seenLabels.has(deferred.comparable)) continue;
    seenLabels.add(deferred.comparable);
    selected.push(deferred.item);
  }

  if (selected.length === 0) {
    return {
      personalized: false,
      items: defaultPopularItems(language).slice(0, limit),
    };
  }

  for (const fallback of defaultPopularItems(language)) {
    if (selected.length >= limit) break;
    const comparable = normalizeComparable(fallback.label);
    if (seenLabels.has(comparable)) continue;
    const mappedCategory = DEFAULT_TERM_CATEGORIES[comparable];
    if (mappedCategory && selectedCategoryCodes.has(mappedCategory)) continue;
    const coveredByExisting = [...seenLabels].some(
      (label) => label.includes(comparable) || comparable.includes(label),
    );
    if (coveredByExisting) continue;
    seenLabels.add(comparable);
    selected.push(fallback);
  }

  return {
    personalized: true,
    items: selected,
  };
}

export function usePopularSuggestions(
  language: 'th' | 'en',
  shops?: readonly ShopDirectoryEntry[],
): PopularSuggestionsResult {
  const scope = useInterestScope();

  const snapshot = useSyncExternalStore(
    (notify) => {
      if (typeof window === 'undefined') return () => {};
      const key = storageKey(scope);
      const onStorage = (event: StorageEvent) => {
        if (
          event.key === null ||
          event.key === key ||
          (scope === 'guest' &&
            (event.key === DIRECTORY_FAVORITES_KEY ||
              event.key.startsWith(CART_KEY_PREFIX)))
        ) {
          notify();
        }
      };
      const onInterests = (event: Event) => {
        if (event instanceof CustomEvent && event.detail !== scope) return;
        notify();
      };
      const onFavorites = (event: Event) => {
        if (
          scope === 'guest' &&
          (!(event instanceof CustomEvent) || event.detail === ':directory')
        ) {
          notify();
        }
      };
      const onCart = () => {
        if (scope === 'guest') notify();
      };

      window.addEventListener('storage', onStorage);
      window.addEventListener(INTERESTS_EVENT, onInterests);
      window.addEventListener(FAVORITES_EVENT, onFavorites);
      window.addEventListener(CART_EVENT, onCart);
      return () => {
        window.removeEventListener('storage', onStorage);
        window.removeEventListener(INTERESTS_EVENT, onInterests);
        window.removeEventListener(FAVORITES_EVENT, onFavorites);
        window.removeEventListener(CART_EVENT, onCart);
      };
    },
    () => readSnapshotString(scope),
    () => '',
  );

  return useMemo(() => {
    void snapshot;
    return getPopularSuggestions({
      language,
      scope,
      shops,
    });
  }, [snapshot, language, scope, shops]);
}
