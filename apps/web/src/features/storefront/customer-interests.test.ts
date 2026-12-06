import { beforeEach, describe, expect, it } from 'vitest';
import {
  getPopularSuggestions,
  inferCategoriesFromText,
  interestScopeForUser,
  recordCategoryInterest,
  recordMenuItemFavoriteToggle,
  recordMenuItemInterest,
  recordOrderPlaced,
  recordSearchInterest,
  recordStoreFavoriteToggle,
  recordStoreInterest,
} from './customer-interests';

describe('customer-interests', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('returns default popular searches when user has no behavior yet', () => {
    const th = getPopularSuggestions({ language: 'th' });
    expect(th.personalized).toBe(false);
    expect(th.items.map((item) => item.label)).toEqual([
      'ข้าวกะเพรา',
      'ก๋วยเตี๋ยว',
      'ชาไข่มุก',
      'ของทอด',
      'ส้มตำ',
    ]);
    expect(th.items[0].to).toBe(`/shop?q=${encodeURIComponent('ข้าวกะเพรา')}`);

    const en = getPopularSuggestions({ language: 'en' });
    expect(en.personalized).toBe(false);
    expect(en.items.map((item) => item.label)).toEqual([
      'Krapao',
      'Noodles',
      'Bubble tea',
      'Fried food',
      'Som tam',
    ]);
  });

  it('infers categories accurately without false positives on substrings', () => {
    expect(inferCategoriesFromText('ชาเขียวมัทฉะ')).toContain('drinks');
    expect(inferCategoriesFromText('ธรรมชาติ')).not.toContain('drinks');
    expect(inferCategoriesFromText('บะหมี่ต้มยำ')).toContain('noodles');
    expect(inferCategoriesFromText('Som tam with larb')).toContain('isan');
  });

  it('personalizes recommendations from searches and translates exact categories', () => {
    recordSearchInterest('ข้าวมันไก่');
    recordSearchInterest('ก๋วยเตี๋ยว');

    const th = getPopularSuggestions({ language: 'th' });
    expect(th.personalized).toBe(true);
    expect(th.items).toHaveLength(5);
    expect(th.items[0]).toMatchObject({
      label: 'ก๋วยเตี๋ยว',
      to: '/shop?category=noodles',
      source: 'personalized',
      kind: 'category',
    });
    expect(th.items[1]).toMatchObject({
      label: 'ข้าวมันไก่',
      to: `/shop?q=${encodeURIComponent('ข้าวมันไก่')}`,
      source: 'personalized',
      kind: 'query',
    });
    // Does not duplicate 'ก๋วยเตี๋ยว' from default fillers
    expect(th.items.filter((item) => item.label === 'ก๋วยเตี๋ยว')).toHaveLength(
      1,
    );

    const en = getPopularSuggestions({ language: 'en' });
    expect(en.items[0]).toMatchObject({
      label: 'Noodles',
      to: '/shop?category=noodles',
    });
  });

  it('prioritizes ordered dishes and decays stale interests over time', () => {
    const day = 24 * 60 * 60 * 1000;
    const t0 = 1_700_000_000_000;

    recordSearchInterest('อาหารเก่า', { now: t0 });
    recordOrderPlaced(
      {
        shopSlug: 'erthehe',
        shopName: 'เอิร์ทเฮ',
        categoryCodes: ['made-to-order'],
        items: [{ product_name: 'ข้าวกะเพราหมูสับ' }],
      },
      'guest',
      t0 + 21 * day,
    );

    const result = getPopularSuggestions({
      language: 'th',
      now: t0 + 21 * day,
    });
    expect(result.personalized).toBe(true);
    expect(result.items[0]).toMatchObject({
      label: 'ข้าวกะเพราหมูสับ',
      to: `/shop/erthehe?q=${encodeURIComponent('ข้าวกะเพราหมูสับ')}`,
      kind: 'dish',
    });
    expect(result.items.some((item) => item.label === 'เอิร์ทเฮ')).toBe(true);
    expect(result.items.some((item) => item.label === 'อาหารตามสั่ง')).toBe(
      true,
    );
    // 'ข้าวกะเพรา' default should be skipped since 'ข้าวกะเพราหมูสับ' already covers it
    expect(result.items.some((item) => item.label === 'ข้าวกะเพรา')).toBe(
      false,
    );
  });

  it('reverses favorite boosts when un-favorited', () => {
    const store = {
      slug: 'krapao',
      name: 'ครัวกะเพรา',
      category_codes: ['made-to-order'],
    };
    recordStoreFavoriteToggle(store, true);
    expect(getPopularSuggestions({ language: 'th' }).personalized).toBe(true);

    recordStoreFavoriteToggle(store, false);
    expect(getPopularSuggestions({ language: 'th' }).personalized).toBe(false);

    recordMenuItemFavoriteToggle(
      { productName: 'ชาไทยเย็น', shopSlug: 'tea' },
      true,
    );
    expect(
      getPopularSuggestions({ language: 'th' }).items.some(
        (item) => item.label === 'ชาไทยเย็น',
      ),
    ).toBe(true);
    recordMenuItemFavoriteToggle(
      { productName: 'ชาไทยเย็น', shopSlug: 'tea' },
      false,
    );
    expect(getPopularSuggestions({ language: 'th' }).personalized).toBe(false);
  });

  it('balances stores with categories and dishes instead of letting stores crowd them out', () => {
    const now = 1_700_000_000_000;
    recordStoreInterest({ slug: 's1', name: 'ร้านหนึ่ง' }, { now, weight: 5 });
    recordStoreInterest({ slug: 's2', name: 'ร้านสอง' }, { now, weight: 5 });
    recordStoreInterest({ slug: 's3', name: 'ร้านสาม' }, { now, weight: 5 });
    recordStoreInterest({ slug: 's4', name: 'ร้านสี่' }, { now, weight: 5 });
    recordCategoryInterest('seafood', { now, weight: 4 });
    recordMenuItemInterest(
      { productName: 'เมนูพิเศษของร้าน', shopSlug: 's1' },
      { now, weight: 4 },
    );

    const result = getPopularSuggestions({ language: 'th', now });
    const storeItems = result.items.filter((item) => item.kind === 'store');
    expect(storeItems).toHaveLength(3);
    expect(result.items.some((item) => item.label === 'ซีฟู้ด')).toBe(true);
    expect(result.items.some((item) => item.label === 'เมนูพิเศษของร้าน')).toBe(
      true,
    );
  });

  it('isolates behavior scopes between guest and signed-in users', () => {
    const scopeA = interestScopeForUser('user-a');
    const scopeB = interestScopeForUser('user-b');
    recordSearchInterest('ข้าวซอย', { scope: scopeA });

    expect(
      getPopularSuggestions({ language: 'th', scope: scopeA }).items[0].label,
    ).toBe('ข้าวซอย');
    expect(
      getPopularSuggestions({ language: 'th', scope: scopeB }).personalized,
    ).toBe(false);
    expect(
      getPopularSuggestions({ language: 'th', scope: 'guest' }).personalized,
    ).toBe(false);
  });

  it('reads pre-existing cart and favorite signals for guest scope only', () => {
    localStorage.setItem(
      'shop-favorites::directory',
      JSON.stringify(['market-sen-soi-ha']),
    );
    localStorage.setItem(
      'shop-cart:erthehe',
      JSON.stringify([
        { variant_id: 'v1', product_name: 'ผัดไทยกุ้งสด', quantity: '1.000' },
      ]),
    );

    const guest = getPopularSuggestions({
      language: 'th',
      scope: 'guest',
      shops: [
        {
          slug: 'market-sen-soi-ha',
          name: 'เส้นซอยห้า',
          accepting_orders: true,
          category_codes: ['noodles'],
        },
      ],
    });
    expect(guest.personalized).toBe(true);
    expect(guest.items.some((item) => item.label === 'ผัดไทยกุ้งสด')).toBe(
      true,
    );
    expect(guest.items.some((item) => item.label === 'เส้นซอยห้า')).toBe(true);

    const user = getPopularSuggestions({
      language: 'th',
      scope: interestScopeForUser('user-1'),
    });
    expect(user.personalized).toBe(false);
  });

  it('ignores malformed localStorage data and invalid inputs safely', () => {
    localStorage.setItem(
      'smartpos.customer-interests:v1:guest',
      JSON.stringify({
        version: 1,
        entries: [
          {
            key: '__proto__',
            kind: 'query',
            label: 'bad',
            score: 10,
            hits: 1,
            lastSeenAt: Date.now(),
          },
          {
            key: 'query:nan',
            kind: 'query',
            label: 'bad2',
            score: -5,
            hits: 1,
            lastSeenAt: Date.now(),
          },
        ],
      }),
    );
    recordSearchInterest('a');
    recordSearchInterest('x'.repeat(65));
    expect(getPopularSuggestions({ language: 'th' }).personalized).toBe(false);

    localStorage.setItem(
      'smartpos.customer-interests:v1:guest',
      '{broken json',
    );
    expect(getPopularSuggestions({ language: 'th' }).personalized).toBe(false);
  });
});
