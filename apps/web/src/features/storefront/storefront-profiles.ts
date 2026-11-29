import type {
  ShopCatalogPage,
  ShopCategory,
  ShopDirectoryEntry,
  ShopProduct,
  ShopSettings,
  StorefrontOpeningHours,
} from '../../lib/storefront-api';
import { hasValidRating } from './shop-art';

export type StorefrontProfile = {
  slug: string;
  category_codes: readonly string[];
  average_rating: number;
  review_count: number;
  contact_phone: string;
  pickup_instructions: string;
  cover_image_url?: string;
} & (
  | { opening_hours: StorefrontOpeningHours; open24Hours?: never }
  | { opening_hours?: never; open24Hours: true }
);

const DEPRECATED_AREA_PATTERN =
  /\s*(?:ในซอย(?:กระทะ|เตาถ่าน|ขนม|รุ่งเช้า)|ตลาดสี่ซอย)/g;

export const STOREFRONT_PROFILES: Readonly<Record<string, StorefrontProfile>> =
  {
    'market-kaprao-pa-prik': {
      slug: 'market-kaprao-pa-prik',
      category_codes: ['made-to-order'],
      average_rating: 4.8,
      review_count: 142,
      contact_phone: '081-234-5601',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านครัวป้าพริก แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '10:00',
        closes: '20:30',
        closed_weekday: 1,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-kaprao-pa-prik.webp',
    },
    'market-sen-soi-ha': {
      slug: 'market-sen-soi-ha',
      category_codes: ['noodles', 'snacks'],
      average_rating: 4.7,
      review_count: 98,
      contact_phone: '081-234-5602',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านเส้นซอยห้า แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '09:30',
        closes: '17:00',
        closed_weekday: 2,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-sen-soi-ha.webp',
    },
    'market-tao-than': {
      slug: 'market-tao-than',
      category_codes: ['isan'],
      average_rating: 4.9,
      review_count: 164,
      contact_phone: '081-234-5603',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านเตาถ่านริมทาง แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '16:00',
        closes: '22:30',
        closed_weekday: 3,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url: '/images/market-sip-soi/v2/covers/market-tao-than.webp',
    },
    'market-kaeng-tai': {
      slug: 'market-kaeng-tai',
      category_codes: ['southern-thai', 'made-to-order'],
      average_rating: 4.8,
      review_count: 115,
      contact_phone: '081-234-5604',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านแกงใต้บ้านเล็ก แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '07:30',
        closes: '15:00',
        closed_weekday: 0,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url: '/images/market-sip-soi/v2/covers/market-kaeng-tai.webp',
    },
    'market-tod-na-talat': {
      slug: 'market-tod-na-talat',
      category_codes: ['fried', 'snacks'],
      average_rating: 4.6,
      review_count: 87,
      contact_phone: '081-234-5605',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านทอดหน้าตลาด แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '12:00',
        closes: '20:30',
        closed_weekday: 1,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-tod-na-talat.webp',
    },
    'market-chong-chao': {
      slug: 'market-chong-chao',
      category_codes: ['drinks', 'desserts', 'breakfast'],
      average_rating: 4.9,
      review_count: 153,
      contact_phone: '081-234-5606',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านชงเช้าคาเฟ่ แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '07:00',
        closes: '16:30',
        closed_weekday: 3,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-chong-chao.webp',
    },
    'market-wan-lang-talat': {
      slug: 'market-wan-lang-talat',
      category_codes: ['desserts', 'snacks'],
      average_rating: 4.8,
      review_count: 121,
      contact_phone: '081-234-5607',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านหวานหลังตลาด แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '10:00',
        closes: '18:30',
        closed_weekday: 2,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-wan-lang-talat.webp',
    },
    'market-bai-khiao': {
      slug: 'market-bai-khiao',
      category_codes: ['healthy', 'drinks'],
      average_rating: 4.7,
      review_count: 64,
      contact_phone: '081-234-5608',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านครัวใบเขียว แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '10:30',
        closes: '19:30',
        closed_weekday: 4,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url: '/images/market-sip-soi/v2/covers/market-bai-khiao.webp',
    },
    'market-kham-mueang': {
      slug: 'market-kham-mueang',
      category_codes: ['northern-thai', 'noodles'],
      average_rating: 4.8,
      review_count: 92,
      contact_phone: '081-234-5609',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านครัวคำเมือง แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '10:30',
        closes: '19:00',
        closed_weekday: 1,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-kham-mueang.webp',
    },
    'market-talay-yang': {
      slug: 'market-talay-yang',
      category_codes: ['seafood', 'fried', 'made-to-order'],
      average_rating: 4.7,
      review_count: 108,
      contact_phone: '081-234-5610',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านทะเลย่างท้ายซอย แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '16:00',
        closes: '22:00',
        closed_weekday: 2,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-talay-yang.webp',
    },
    'market-jok-tee-ha': {
      slug: 'market-jok-tee-ha',
      category_codes: ['breakfast', 'drinks'],
      average_rating: 4.9,
      review_count: 176,
      contact_phone: '081-234-5611',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านโจ๊กตีห้า แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '05:30',
        closes: '10:30',
        closed_weekday: 3,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-jok-tee-ha.webp',
    },
    'market-khao-na-tao-than': {
      slug: 'market-khao-na-tao-than',
      category_codes: ['asian', 'noodles', 'snacks'],
      average_rating: 4.8,
      review_count: 134,
      contact_phone: '081-234-5612',
      pickup_instructions:
        'รับที่เคาน์เตอร์ร้านข้าวหน้าเตาถ่าน แจ้งเลขออเดอร์ก่อนรับ',
      opening_hours: {
        opens: '11:00',
        closes: '21:00',
        closed_weekday: 1,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-khao-na-tao-than.webp',
    },
    'market-je-nit-tam-sang': {
      slug: 'market-je-nit-tam-sang',
      category_codes: ['made-to-order', 'noodles'],
      average_rating: 4.7,
      review_count: 79,
      contact_phone: '081-234-5613',
      pickup_instructions:
        'รับอาหารที่เคาน์เตอร์ด้านหน้าข้างตู้วัตถุดิบ แจ้งเลขออเดอร์กับคนรับรายการ',
      opening_hours: {
        opens: '09:30',
        closes: '19:30',
        closed_weekday: 3,
        timezone: 'Asia/Bangkok',
      },
      cover_image_url:
        '/images/market-sip-soi/v2/covers/market-je-nit-tam-sang.webp',
    },
    erthehe: {
      slug: 'erthehe',
      category_codes: ['made-to-order', 'noodles', 'drinks', 'desserts'],
      average_rating: 4.8,
      review_count: 54,
      contact_phone: '02-123-4567',
      pickup_instructions: 'กรุณารับอาหารที่เคาน์เตอร์ หรือรอเสิร์ฟที่โต๊ะ',
      open24Hours: true,
      cover_image_url: '/images/yam-cover.png',
    },
  };

function mergeCategories(
  existing: readonly string[] | undefined,
  fallback: readonly string[],
): string[] {
  return [...new Set([...(existing ?? []), ...fallback])];
}

const WEEKDAY_NAMES: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function isStoreOpenNow(
  hours: StorefrontOpeningHours | undefined,
  now: Date = new Date(),
): boolean {
  if (!hours) return true;

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: hours.timezone || 'Asia/Bangkok',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  let weekday = -1;
  let hour = '';
  let minute = '';

  for (const part of parts) {
    if (part.type === 'weekday') weekday = WEEKDAY_NAMES[part.value] ?? -1;
    if (part.type === 'hour') hour = part.value;
    if (part.type === 'minute') minute = part.value;
  }

  // Check weekly closed day (0..6)
  if (
    Number.isInteger(hours.closed_weekday) &&
    hours.closed_weekday >= 0 &&
    hours.closed_weekday <= 6 &&
    weekday === hours.closed_weekday
  ) {
    return false;
  }

  // Check opens & closes interval (HH:MM)
  if (hours.opens && hours.closes) {
    const h = hour === '24' ? '00' : hour.padStart(2, '0');
    const currentTime = `${h}:${minute.padStart(2, '0')}`;
    if (currentTime < hours.opens || currentTime >= hours.closes) {
      return false;
    }
  }

  return true;
}

export function cleanPickupInstructions(text: string | undefined): string {
  if (!text) return '';
  return text
    .replace(DEPRECATED_AREA_PATTERN, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function enrichDirectoryEntry(
  entry: ShopDirectoryEntry,
  now: Date = new Date(),
): ShopDirectoryEntry {
  const profile = STOREFRONT_PROFILES[entry.slug];
  if (!profile) return entry;

  const hasLiveRating = hasValidRating(entry);
  const cover = entry.cover_image_url || profile.cover_image_url;
  return {
    ...entry,
    accepting_orders: profile.open24Hours
      ? entry.accepting_orders
      : isStoreOpenNow(profile.opening_hours, now),
    category_codes: mergeCategories(
      entry.category_codes,
      profile.category_codes,
    ),
    average_rating: hasLiveRating
      ? entry.average_rating
      : profile.average_rating,
    review_count: hasLiveRating ? entry.review_count : profile.review_count,
    ...(cover ? { cover_image_url: cover } : {}),
  };
}

export function enrichDirectoryEntries(
  entries: readonly ShopDirectoryEntry[] | undefined,
  now: Date = new Date(),
): ShopDirectoryEntry[] {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry) =>
    entry && typeof entry === 'object'
      ? enrichDirectoryEntry(entry, now)
      : entry,
  );
}

export function enrichShopSettings(
  slug: string,
  settings: ShopSettings,
  now: Date = new Date(),
): ShopSettings {
  const profile =
    STOREFRONT_PROFILES[slug] ?? STOREFRONT_PROFILES[settings.slug];
  const cleanedPickup = cleanPickupInstructions(settings.pickup_instructions);

  if (!profile) {
    if (cleanedPickup === settings.pickup_instructions) return settings;
    return {
      ...settings,
      pickup_instructions: cleanedPickup,
    };
  }

  const cover = settings.cover_image_url || profile.cover_image_url;
  const hours = settings.opening_hours ?? profile.opening_hours;

  return {
    ...settings,
    accepting_orders: profile.open24Hours
      ? settings.accepting_orders
      : isStoreOpenNow(hours, now),
    category_codes: mergeCategories(
      settings.category_codes,
      profile.category_codes,
    ),
    contact_phone: settings.contact_phone || profile.contact_phone,
    pickup_instructions: cleanedPickup || profile.pickup_instructions,
    opening_hours: hours,
    ...(cover ? { cover_image_url: cover } : {}),
  };
}

const YAM_CATEGORY_IDS: Record<string, string> = {
  ข้าวจานเดียว: 'c0000001-0000-4000-8000-000000000001',
  เมนูเส้น: 'c0000002-0000-4000-8000-000000000002',
  ยำและกับข้าว: 'c0000003-0000-4000-8000-000000000003',
  เพิ่มเติม: 'c0000004-0000-4000-8000-000000000004',
};

export const YAM_PUBLISHED_MENU_ITEMS: readonly ShopProduct[] = [
  {
    variant_id: 'f1000001-0000-4000-8000-000000000001',
    product_name: 'ข้าวกะเพราหมูสับ',
    variant_name: 'หมูสับผัดใบกะเพราพริกสดหอมกระทะ เสิร์ฟพร้อมข้าวหอมมะลิร้อนๆ',
    sku: 'YAM-RICE-01',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '60.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['ข้าวจานเดียว'],
    category_name: 'ข้าวจานเดียว',
    image_url: '/images/yam-menu/YAM-RICE-01.jpg',
  },
  {
    variant_id: 'f1000002-0000-4000-8000-000000000002',
    product_name: 'ข้าวหมูกระเทียม',
    variant_name: 'หมูหมักนุ่มทอดกระเทียมพริกไทยหอมกรุ่น เสิร์ฟคู่แตงกวาสด',
    sku: 'YAM-RICE-02',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '65.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['ข้าวจานเดียว'],
    category_name: 'ข้าวจานเดียว',
    image_url: '/images/yam-menu/YAM-RICE-02.jpg',
  },
  {
    variant_id: 'f1000003-0000-4000-8000-000000000003',
    product_name: 'ข้าวคะน้าหมูกรอบ',
    variant_name: 'หมูกรอบชิ้นโตหนังกรอบผัดยอดคะน้าน้ำมันหอยราดข้าวสวย',
    sku: 'YAM-RICE-03',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '75.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['ข้าวจานเดียว'],
    category_name: 'ข้าวจานเดียว',
    image_url: '/images/yam-menu/YAM-RICE-03.jpg',
  },
  {
    variant_id: 'f1000004-0000-4000-8000-000000000004',
    product_name: 'ข้าวผัดกุ้ง',
    variant_name: 'ข้าวหอมมะลิผัดไข่เม็ดร่วนกับกุ้งสดตัวโตและต้นหอมซอย',
    sku: 'YAM-RICE-04',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '80.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['ข้าวจานเดียว'],
    category_name: 'ข้าวจานเดียว',
    image_url: '/images/yam-menu/YAM-RICE-04.jpg',
  },
  {
    variant_id: 'f1000005-0000-4000-8000-000000000005',
    product_name: 'ผัดซีอิ๊วหมู',
    variant_name: 'เส้นใหญ่คั่วกระทะหอมซีอิ๊วดำ ผัดกับหมูหมักนุ่มและคะน้ากรอบ',
    sku: 'YAM-NOODLE-01',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '65.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['เมนูเส้น'],
    category_name: 'เมนูเส้น',
    image_url: '/images/yam-menu/YAM-NOODLE-01.jpg',
  },
  {
    variant_id: 'f1000006-0000-4000-8000-000000000006',
    product_name: 'ราดหน้าหมูหมัก',
    variant_name:
      'เส้นใหญ่ผัดหอมกระทะราดน้ำซุปข้นกลมกล่อม พร้อมหมูหมักและคะน้า',
    sku: 'YAM-NOODLE-02',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '65.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['เมนูเส้น'],
    category_name: 'เมนูเส้น',
    image_url: '/images/yam-menu/YAM-NOODLE-02.jpg',
  },
  {
    variant_id: 'f1000007-0000-4000-8000-000000000007',
    product_name: 'สุกี้แห้งไก่',
    variant_name: 'วุ้นเส้นผัดไข่และอกไก่นุ่มกับผักกาดขาวและน้ำจิ้มสุกี้รสเด็ด',
    sku: 'YAM-NOODLE-03',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '70.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['เมนูเส้น'],
    category_name: 'เมนูเส้น',
    image_url: '/images/yam-menu/YAM-NOODLE-03.jpg',
  },
  {
    variant_id: 'f1000008-0000-4000-8000-000000000008',
    product_name: 'ยำวุ้นเส้นหมูสับ',
    variant_name:
      'วุ้นเส้นเหนียวนุ่มคลุกน้ำยำมะนาวสดพริกขี้หนู หมูสับ และหอมแดง',
    sku: 'YAM-SIDE-01',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '75.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['ยำและกับข้าว'],
    category_name: 'ยำและกับข้าว',
    image_url: '/images/yam-menu/YAM-SIDE-01.jpg',
  },
  {
    variant_id: 'f1000009-0000-4000-8000-000000000009',
    product_name: 'ยำรวมทะเล',
    variant_name:
      'กุ้งสดและปลาหมึกลวกคลุกน้ำยำรสจัดจ้าน หอมขึ้นฉ่ายและมะเขือเทศ',
    sku: 'YAM-SIDE-02',
    unit: 'จาน',
    unit_type: 'COUNT',
    unit_price: '99.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['ยำและกับข้าว'],
    category_name: 'ยำและกับข้าว',
    image_url: '/images/yam-menu/YAM-SIDE-02.jpg',
  },
  {
    variant_id: 'f1000010-0000-4000-8000-000000000010',
    product_name: 'ต้มจืดเต้าหู้หมูสับ',
    variant_name: 'น้ำซุปใสกลมกล่อมใส่เต้าหู้ไข่ หมูสับปั้นก้อน และผักกาดขาว',
    sku: 'YAM-SIDE-03',
    unit: 'ถ้วย',
    unit_type: 'COUNT',
    unit_price: '75.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['ยำและกับข้าว'],
    category_name: 'ยำและกับข้าว',
    image_url: '/images/yam-menu/YAM-SIDE-03.jpg',
  },
  {
    variant_id: 'f1000011-0000-4000-8000-000000000011',
    product_name: 'ไข่ดาว',
    variant_name: 'ไข่ดาวทอดกรอบนอกไข่แดงเยิ้มกำลังดี ทานคู่จานหลัก',
    sku: 'YAM-EXTRA-01',
    unit: 'ฟอง',
    unit_type: 'COUNT',
    unit_price: '10.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['เพิ่มเติม'],
    category_name: 'เพิ่มเติม',
    image_url: '/images/yam-menu/YAM-EXTRA-01.jpg',
  },
  {
    variant_id: 'f1000012-0000-4000-8000-000000000012',
    product_name: 'ชาไทยเย็น',
    variant_name: 'ชาไทยชงสดหอมเข้มข้นหวานมัน เสิร์ฟพร้อมน้ำแข็งเย็นชื่นใจ',
    sku: 'YAM-EXTRA-02',
    unit: 'แก้ว',
    unit_type: 'COUNT',
    unit_price: '35.00',
    available: null,
    stock_policy: 'MENU_ONLY',
    saleable: true,
    published: true,
    is_sold_out: false,
    category_id: YAM_CATEGORY_IDS['เพิ่มเติม'],
    category_name: 'เพิ่มเติม',
    image_url: '/images/yam-menu/YAM-EXTRA-02.jpg',
  },
];

export function enrichShopCatalogPage(
  slug: string,
  page: ShopCatalogPage,
  query = '',
): ShopCatalogPage {
  if (slug !== 'erthehe') return page;

  const existingSkus = new Set(page.items.map((item) => item.sku));
  if (YAM_PUBLISHED_MENU_ITEMS.every((item) => existingSkus.has(item.sku))) {
    return page;
  }

  const params = new URLSearchParams(query);
  const search = (params.get('search') ?? '').trim().toLocaleLowerCase();
  const categoryId = params.get('category_id') ?? '';
  const sort = params.get('sort') ?? '';

  const baseItems = page.items.filter((item) => !item.sku.startsWith('DEMO-'));
  const combinedAll = [
    ...YAM_PUBLISHED_MENU_ITEMS.filter((item) => !existingSkus.has(item.sku)),
    ...baseItems,
  ];

  const categoryCounts = new Map<string, ShopCategory>();
  for (const item of combinedAll) {
    const id = item.category_id ?? item.category_name ?? 'uncategorized';
    const name = item.category_name ?? 'ทั่วไป';
    const current = categoryCounts.get(id);
    if (current) {
      current.count += 1;
    } else {
      categoryCounts.set(id, { id, name, count: 1 });
    }
  }

  let filtered = combinedAll.filter((item) => {
    if (categoryId && item.category_id !== categoryId) return false;
    if (!search) return true;
    return (
      item.product_name.toLocaleLowerCase().includes(search) ||
      item.variant_name.toLocaleLowerCase().includes(search) ||
      item.sku.toLocaleLowerCase().includes(search)
    );
  });

  if (sort === 'price_asc') {
    filtered = [...filtered].sort(
      (a, b) => Number(a.unit_price) - Number(b.unit_price),
    );
  } else if (sort === 'price_desc') {
    filtered = [...filtered].sort(
      (a, b) => Number(b.unit_price) - Number(a.unit_price),
    );
  }

  return {
    ...page,
    items: filtered,
    total: filtered.length,
    categories: [...categoryCounts.values()],
  };
}
