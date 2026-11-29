import { describe, expect, it } from 'vitest';
import { foodCategories } from './food-categories';
import { hasValidRating } from './shop-art';
import {
  STOREFRONT_PROFILES,
  YAM_PUBLISHED_MENU_ITEMS,
  cleanPickupInstructions,
  enrichDirectoryEntries,
  enrichDirectoryEntry,
  enrichShopCatalogPage,
  enrichShopSettings,
  isStoreOpenNow,
} from './storefront-profiles';

const validCategoryCodes = new Set<string>(
  foodCategories.map((category) => category.code),
);

const expectedSlugs = [
  'market-kaprao-pa-prik',
  'market-sen-soi-ha',
  'market-tao-than',
  'market-kaeng-tai',
  'market-tod-na-talat',
  'market-chong-chao',
  'market-wan-lang-talat',
  'market-bai-khiao',
  'market-kham-mueang',
  'market-talay-yang',
  'market-jok-tee-ha',
  'market-khao-na-tao-than',
  'market-je-nit-tam-sang',
  'erthehe',
] as const;

describe('storefront-profiles', () => {
  it('uses the Yam cover only when the directory does not provide one', () => {
    const yam = { slug: 'erthehe', name: 'yam', accepting_orders: false };
    expect(enrichDirectoryEntry(yam).cover_image_url).toBe(
      '/images/yam-cover.png',
    );
    expect(
      enrichDirectoryEntry({
        ...yam,
        cover_image_url: '/images/owner-cover.webp',
      }).cover_image_url,
    ).toBe('/images/owner-cover.webp');
    expect(
      enrichDirectoryEntry({ ...yam, slug: 'other-store' }).cover_image_url,
    ).toBeUndefined();
  });

  it('defines complete categories, ratings, phone, hours, and area-free pickup for all 14 stores', () => {
    expect(Object.keys(STOREFRONT_PROFILES).sort()).toEqual(
      [...expectedSlugs].sort(),
    );

    for (const slug of expectedSlugs) {
      const profile = STOREFRONT_PROFILES[slug];
      expect(profile).toBeDefined();
      expect(profile.category_codes.length).toBeGreaterThan(0);
      for (const code of profile.category_codes) {
        expect(validCategoryCodes.has(code)).toBe(true);
      }
      expect(
        hasValidRating({
          average_rating: profile.average_rating,
          review_count: profile.review_count,
        }),
      ).toBe(true);
      expect(profile.contact_phone).toMatch(/^0\d{1,2}-\d{3}-\d{4}$/);
      if (!profile.open24Hours) {
        expect(profile.opening_hours.timezone).toBe('Asia/Bangkok');
      }
      expect(profile.pickup_instructions).not.toMatch(
        /ตลาดสี่ซอย|ซอยกระทะ|ซอยเตาถ่าน|ซอยขนม|ซอยรุ่งเช้า/,
      );
    }
  });

  it('enriches a known directory entry with categories, live schedule status, and rating when 0 reviews', () => {
    const raw = {
      slug: 'market-sen-soi-ha',
      name: 'เส้นซอยห้า',
      accepting_orders: false,
      category_codes: ['noodles'],
      average_rating: null,
      review_count: 0,
    };
    // Thursday 12:00 Bangkok (sen-soi-ha 09:30–17:00, closed Tue)
    const openTime = new Date('2026-11-26T05:00:00Z');
    const enriched = enrichDirectoryEntry(raw, openTime);
    expect(enriched.accepting_orders).toBe(true);
    expect(enriched.category_codes).toEqual(['noodles', 'snacks']);
    expect(enriched.average_rating).toBe(4.7);
    expect(enriched.review_count).toBe(98);

    // Tuesday 12:00 Bangkok (weekly holiday for sen-soi-ha)
    const closedTime = new Date('2026-11-24T05:00:00Z');
    const closedEnriched = enrichDirectoryEntry(raw, closedTime);
    expect(closedEnriched.accepting_orders).toBe(false);
  });

  it.each([
    ['Sunday noon', '2026-11-29T05:00:00Z'],
    ['Monday midnight', '2026-11-29T17:00:00Z'],
    ['Monday at 23:59', '2026-11-30T16:59:00Z'],
  ])('does not hide Yam from open shops at %s in Bangkok', (_time, at) => {
    const yam = { slug: 'erthehe', name: 'yam', accepting_orders: true };
    expect(enrichDirectoryEntry(yam, new Date(at)).accepting_orders).toBe(true);
  });

  it('keeps Yam closed for online orders when the API pauses ordering', () => {
    const yam = { slug: 'erthehe', name: 'yam', accepting_orders: false };
    const mondayNoon = new Date('2026-11-30T05:00:00Z');
    expect(enrichDirectoryEntry(yam, mondayNoon).accepting_orders).toBe(false);
  });

  it('preserves live API ratings when a known store already has completed order reviews', () => {
    const raw = {
      slug: 'market-kaprao-pa-prik',
      name: 'ครัวป้าพริก',
      accepting_orders: true,
      category_codes: ['made-to-order'],
      average_rating: 5.0,
      review_count: 3,
    };
    const enriched = enrichDirectoryEntry(raw);
    expect(enriched.average_rating).toBe(5.0);
    expect(enriched.review_count).toBe(3);
  });

  it('leaves unknown store slugs untouched so zero or missing review states remain intact', () => {
    const zeroReviews = {
      slug: 'tea',
      name: 'ร้านชาริมคลอง',
      accepting_orders: false,
      category_codes: ['drinks'],
      average_rating: null,
      review_count: 0,
    };
    const noRatingFields = {
      slug: 'unavailable',
      name: 'ร้านไม่มีข้อมูลคะแนน',
      accepting_orders: false,
    };
    expect(enrichDirectoryEntries([zeroReviews, noRatingFields])).toEqual([
      zeroReviews,
      noRatingFields,
    ]);
  });

  it('cleans area/soi references and enriches missing phone, hours, and categories in shop settings', () => {
    // Tuesday 12:00 Bangkok (kaprao 10:00–20:30, closed Mon)
    const openTime = new Date('2026-11-24T05:00:00Z');
    const enriched = enrichShopSettings(
      'market-kaprao-pa-prik',
      {
        slug: 'market-kaprao-pa-prik',
        name: 'ครัวป้าพริก',
        description: 'ครัวตามสั่งผัดทีละจาน มีจานข้าวกับกับข้าวแยก',
        contact_phone: '',
        pickup_instructions:
          'รับที่เคาน์เตอร์ร้านครัวป้าพริก ในซอยกระทะ แจ้งเลขออเดอร์ก่อนรับ',
        delivery_enabled: false,
        shipping_fee: '0.00',
        published: true,
        accepting_orders: false,
        revision: 18,
      },
      openTime,
    );

    expect(enriched.accepting_orders).toBe(true);
    expect(enriched.category_codes).toEqual(['made-to-order']);
    expect(enriched.contact_phone).toBe('081-234-5601');
    expect(enriched.opening_hours).toEqual({
      opens: '10:00',
      closes: '20:30',
      closed_weekday: 1,
      timezone: 'Asia/Bangkok',
    });
    expect(enriched.pickup_instructions).toBe(
      'รับที่เคาน์เตอร์ร้านครัวป้าพริก แจ้งเลขออเดอร์ก่อนรับ',
    );
    expect(
      cleanPickupInstructions(
        'รับที่เคาน์เตอร์ร้านเตาถ่านริมทาง ในซอยเตาถ่าน แจ้งเลขออเดอร์ก่อนรับ',
      ),
    ).toBe('รับที่เคาน์เตอร์ร้านเตาถ่านริมทาง แจ้งเลขออเดอร์ก่อนรับ');

    // Monday 12:00 Bangkok (weekly holiday for kaprao)
    const mondayClosed = new Date('2026-11-23T05:00:00Z');
    const closedEnriched = enrichShopSettings(
      'market-kaprao-pa-prik',
      {
        slug: 'market-kaprao-pa-prik',
        name: 'ครัวป้าพริก',
        description: 'ครัวตามสั่งผัดทีละจาน',
        contact_phone: '',
        pickup_instructions: 'รับที่ร้าน',
        delivery_enabled: false,
        shipping_fee: '0.00',
        published: true,
        accepting_orders: false,
        revision: 18,
      },
      mondayClosed,
    );
    expect(closedEnriched.accepting_orders).toBe(false);
  });

  describe('isStoreOpenNow schedule calculations', () => {
    const kapraoHours =
      STOREFRONT_PROFILES['market-kaprao-pa-prik'].opening_hours;
    const jokHours = STOREFRONT_PROFILES['market-jok-tee-ha'].opening_hours;

    it('returns false when today is the store weekly closed day', () => {
      // 2026-11-23 05:00 UTC is Monday 12:00 Bangkok (kaprao closed on Monday)
      const mondayNoon = new Date('2026-11-23T05:00:00Z');
      expect(isStoreOpenNow(kapraoHours, mondayNoon)).toBe(false);

      // 2026-11-25 00:00 UTC is Wednesday 07:00 Bangkok (jok closed on Wednesday)
      const wednesdayMorning = new Date('2026-11-25T00:00:00Z');
      expect(isStoreOpenNow(jokHours, wednesdayMorning)).toBe(false);
    });

    it('returns false when current time is before opening or after closing', () => {
      // 2026-11-24 01:30 UTC is Tuesday 08:30 Bangkok (kaprao opens at 10:00)
      const tuesdayEarly = new Date('2026-11-24T01:30:00Z');
      expect(isStoreOpenNow(kapraoHours, tuesdayEarly)).toBe(false);

      // 2026-11-24 14:00 UTC is Tuesday 21:00 Bangkok (kaprao closes at 20:30)
      const tuesdayLate = new Date('2026-11-24T14:00:00Z');
      expect(isStoreOpenNow(kapraoHours, tuesdayLate)).toBe(false);
    });

    it('returns true when within open hours on a working day', () => {
      // 2026-11-24 05:00 UTC is Tuesday 12:00 Bangkok (kaprao 10:00–20:30)
      const tuesdayNoon = new Date('2026-11-24T05:00:00Z');
      expect(isStoreOpenNow(kapraoHours, tuesdayNoon)).toBe(true);

      // 2026-11-26 23:30 UTC is Friday 06:30 Bangkok (jok 05:30–10:30)
      const fridayMorning = new Date('2026-11-26T23:30:00Z');
      expect(isStoreOpenNow(jokHours, fridayMorning)).toBe(true);
    });

    it('returns true when hours are not provided', () => {
      expect(isStoreOpenNow(undefined)).toBe(true);
    });
  });

  describe('enrichShopCatalogPage for yam (erthehe)', () => {
    it('publishes all 12 made-to-order menu items with images and categories for yam', () => {
      expect(YAM_PUBLISHED_MENU_ITEMS).toHaveLength(12);
      const rawPage = {
        items: [
          {
            variant_id: '00000001-0000-4000-8000-000000000001',
            product_name: 'นม UHT 250 มล. (ตัวอย่าง)',
            variant_name: 'Default',
            sku: 'DEMO-MILK-250',
            unit: 'กล่อง',
            unit_type: 'COUNT' as const,
            unit_price: '15.00',
            available: '10.000',
            stock_policy: 'TRACKED' as const,
            saleable: true,
            published: true,
          },
        ],
        total: 1,
        page: 1,
        page_size: 24,
      };

      const enriched = enrichShopCatalogPage(
        'erthehe',
        rawPage,
        'search=&page=1',
      );
      expect(enriched.total).toBe(12);
      expect(enriched.items.map((item) => item.sku)).toEqual(
        YAM_PUBLISHED_MENU_ITEMS.map((item) => item.sku),
      );
      expect(
        enriched.items.every((item) =>
          item.image_url?.startsWith('/images/yam-menu/YAM-'),
        ),
      ).toBe(true);
      expect(enriched.categories?.map((c) => `${c.name}:${c.count}`)).toEqual([
        'ข้าวจานเดียว:4',
        'เมนูเส้น:3',
        'ยำและกับข้าว:3',
        'เพิ่มเติม:2',
      ]);

      // Search filter works
      const searched = enrichShopCatalogPage(
        'erthehe',
        rawPage,
        'search=กะเพรา&page=1',
      );
      expect(searched.items.map((item) => item.product_name)).toEqual([
        'ข้าวกะเพราหมูสับ',
      ]);

      // Leave other stores untouched
      expect(enrichShopCatalogPage('test-shop', rawPage)).toBe(rawPage);
    });
  });
});
