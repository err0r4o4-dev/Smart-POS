import { exactDecimal } from '../../lib/pos-api';
import type {
  ShopCatalogPage,
  ShopModifierGroup,
  ShopProduct,
} from '../../lib/storefront-api';

export type TableCatalog = {
  slug?: string;
  restaurantID?: string;
  tableToken?: string;
  name: string;
  label: string;
  tableName?: string;
  cover_image_url?: string;
  menu: {
    variant_id?: string;
    name: string;
    variant: string;
    category: string;
    price: string;
    image_url?: string;
    modifier_groups?: ShopModifierGroup[];
  }[];
};

export function tableCatalogPage(
  menu: TableCatalog['menu'],
  {
    search,
    category,
    sort,
    page,
  }: { search: string; category: string; sort: string; page: number },
): ShopCatalogPage {
  const categories = new Map<string, number>();
  const term = search.toLowerCase();
  const items = menu.flatMap((item, index): ShopProduct[] => {
    categories.set(item.category, (categories.get(item.category) ?? 0) + 1);
    if (category && item.category !== category) return [];
    if (
      term &&
      ![item.name, item.variant, item.category].some((text) =>
        text.toLowerCase().includes(term),
      )
    )
      return [];
    return [
      {
        // QR menus have no checkout identifiers; this key lives only within a scan.
        variant_id: item.variant_id || `table-menu-${index}`,
        product_name: item.name,
        variant_name: item.variant,
        category_name: item.category,
        unit_price: item.price,
        image_url: item.image_url,
        sku: '',
        unit: '',
        unit_type: 'COUNT',
        available: null,
        stock_policy: 'MENU_ONLY',
        saleable: true,
        published: false,
        ...(item.modifier_groups?.length
          ? { modifier_groups: item.modifier_groups }
          : {}),
      },
    ];
  });
  if (sort === 'price_asc' || sort === 'price_desc') {
    items.sort((a, b) => {
      const first = exactDecimal(a.unit_price) ?? 0n;
      const second = exactDecimal(b.unit_price) ?? 0n;
      const order = first < second ? -1 : first > second ? 1 : 0;
      return sort === 'price_asc' ? order : -order;
    });
  }
  const pageSize = 24;
  // The shared catalog sorts favorites client-side on its result set.
  const size = sort === 'favorites' ? Math.max(items.length, 1) : pageSize;
  return {
    items: items.slice((page - 1) * size, page * size),
    page,
    page_size: size,
    total: items.length,
    categories: [...categories].map(([name, count]) => ({
      id: name,
      name,
      count,
    })),
  };
}
