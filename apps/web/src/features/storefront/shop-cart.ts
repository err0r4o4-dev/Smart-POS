import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  centsText,
  type ShopItemInput,
  type ShopModifierChoice,
  type ShopProduct,
} from '../../lib/storefront-api';
import {
  exactDecimal,
  isKnownStockPolicy,
  MAX_LINE_QUANTITY,
} from '../../lib/pos-api';

export type CartEntry = Pick<
  ShopProduct,
  | 'variant_id'
  | 'product_name'
  | 'variant_name'
  | 'sku'
  | 'unit'
  | 'unit_type'
  | 'unit_price'
  | 'image_url'
> & { quantity: string };
export type ConfiguredCartEntry = CartEntry & {
  choices?: ShopModifierChoice[];
  optionLabels?: string[];
};

const canonicalChoices = (choices: ShopModifierChoice[]) =>
  choices
    .filter((choice) => choice.option_ids.length)
    .map((choice) => ({
      group_id: choice.group_id,
      option_ids: [...choice.option_ids].sort(),
    }))
    .sort((a, b) => a.group_id.localeCompare(b.group_id));
export const cartLineKey = (item: ConfiguredCartEntry) =>
  item.choices?.length
    ? `${item.variant_id}:${JSON.stringify(canonicalChoices(item.choices))}`
    : item.variant_id;
export const cartLineInput = ({
  variant_id,
  quantity,
  choices,
}: ConfiguredCartEntry): ShopItemInput => ({
  variant_id,
  quantity,
  ...(choices?.length ? { choices } : {}),
});
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function validChoices(value: unknown): value is ShopModifierChoice[] {
  return (
    Array.isArray(value) &&
    value.length <= 20 &&
    value.every((v: unknown) => {
      if (
        !v ||
        typeof v !== 'object' ||
        !('group_id' in v) ||
        !('option_ids' in v)
      )
        return false;
      return (
        typeof v.group_id === 'string' &&
        uuid.test(v.group_id) &&
        Array.isArray(v.option_ids) &&
        v.option_ids.length <= 30 &&
        v.option_ids.every(
          (id: unknown) => typeof id === 'string' && uuid.test(id),
        )
      );
    })
  );
}
const memory = new Map<string, string>();
const cartEvent = 'smartpos-shop-cart';
function snapshot(slug: string | undefined) {
  if (!slug) return '[]';
  if (memory.has(slug)) return memory.get(slug)!;
  try {
    return localStorage.getItem(`shop-cart:${slug}`) ?? '[]';
  } catch {
    return memory.get(slug) ?? '[]';
  }
}
export function readCart(value: string): ConfiguredCartEntry[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length > 100) return [];
    return parsed.filter(
      (item): item is ConfiguredCartEntry =>
        typeof item === 'object' &&
        item !== null &&
        [
          'variant_id',
          'product_name',
          'variant_name',
          'sku',
          'unit',
          'unit_type',
          'unit_price',
          'quantity',
        ].every(
          (key) => typeof (item as Record<string, unknown>)[key] === 'string',
        ) &&
        ((item as Record<string, unknown>).image_url === undefined ||
          typeof (item as Record<string, unknown>).image_url === 'string') &&
        exactDecimal((item as CartEntry).quantity, 3) !== null &&
        exactDecimal((item as CartEntry).unit_price) !== null &&
        (item.choices === undefined || validChoices(item.choices)) &&
        (item.optionLabels === undefined ||
          (Array.isArray(item.optionLabels) &&
            item.optionLabels.length <= 600 &&
            item.optionLabels.every(
              (label: unknown) =>
                typeof label === 'string' && label.length <= 200,
            ))),
    );
  } catch {
    return [];
  }
}
export function writeShopCart(slug: string, next: ConfiguredCartEntry[]) {
  const serialized = JSON.stringify(next);
  try {
    localStorage.setItem(`shop-cart:${slug}`, serialized);
    memory.delete(slug);
  } catch {
    memory.set(slug, serialized);
  }
  window.dispatchEvent(new CustomEvent(cartEvent, { detail: slug }));
}
/** Optional storage for a visit-only cart, such as one table session. */
export type VisitCartStore = {
  read: () => ConfiguredCartEntry[];
  write: (items: ConfiguredCartEntry[]) => void;
};
export function useShopCart(
  slug?: string,
  currentVisitOnly = false,
  visitStore?: VisitCartStore,
) {
  const [visitItems, setVisitItems] = useState<ConfiguredCartEntry[]>(
    () => visitStore?.read() ?? [],
  );
  const visitSnapshot = useRef(visitItems);
  const value = useSyncExternalStore(
    (notify) => {
      const changed = (event: Event) => {
        if (
          event instanceof StorageEvent &&
          event.key !== null &&
          event.key !== `shop-cart:${slug}`
        )
          return;
        if (event instanceof CustomEvent && event.detail !== slug) return;
        if (event instanceof StorageEvent && slug) memory.delete(slug);
        notify();
      };
      window.addEventListener('storage', changed);
      window.addEventListener(cartEvent, changed);
      return () => {
        window.removeEventListener('storage', changed);
        window.removeEventListener(cartEvent, changed);
      };
    },
    () => snapshot(slug),
    () => '[]',
  );
  const storedItems = useMemo(() => readCart(value), [value]);
  const items = currentVisitOnly ? visitItems : storedItems;
  const update = (next: ConfiguredCartEntry[]) => {
    if (currentVisitOnly) {
      visitSnapshot.current = next;
      setVisitItems(next);
      visitStore?.write(next);
      return;
    }
    if (!slug) return;
    writeShopCart(slug, next);
  };
  return {
    items,
    update,
    quantityFor: (variant: string | undefined) => {
      const amount = items.reduce(
        (sum, item) =>
          sum +
          (item.variant_id === variant
            ? (exactDecimal(item.quantity, 3) ?? 0n)
            : 0n),
        0n,
      );
      return `${amount / 1000n}.${(amount % 1000n).toString().padStart(3, '0')}`;
    },
    add: (
      product: ShopProduct,
      quantity = '1.000',
      choices: ShopModifierChoice[] = [],
    ) => {
      const current = currentVisitOnly
        ? visitSnapshot.current
        : readCart(snapshot(slug));
      const units = exactDecimal(quantity, 3);
      if (
        units === null ||
        units <= 0n ||
        (['COUNT', 'PACKAGING'].includes(product.unit_type) &&
          units % 1000n !== 0n)
      )
        return false;
      const selected = canonicalChoices(choices);
      if (
        !validChoices(selected) ||
        new Set(selected.map((choice) => choice.group_id)).size !==
          selected.length
      )
        return false;
      const groups = product.modifier_groups ?? [];
      if (
        selected.some(
          (choice) => !groups.some((group) => group.id === choice.group_id),
        )
      )
        return false;
      let price = exactDecimal(product.unit_price);
      if (price === null) return false;
      const optionLabels: string[] = [];
      for (const group of groups) {
        const ids =
          selected.find((choice) => choice.group_id === group.id)?.option_ids ??
          [];
        if (
          ids.length < group.min_choices ||
          ids.length > group.max_choices ||
          ids.length !== new Set(ids).size
        )
          return false;
        for (const id of ids) {
          const option = group.options.find((value) => value.id === id);
          if (!option) return false;
          const extra = exactDecimal(option.extra_price);
          if (extra === null) return false;
          price += extra;
          optionLabels.push(option.label);
        }
      }
      const key = cartLineKey({ ...product, quantity, choices: selected });
      const existing = current.find((item) => cartLineKey(item) === key);
      if (!existing && current.length >= 100) return false;
      const total =
        units + (existing ? (exactDecimal(existing.quantity, 3) ?? 0n) : 0n);
      const variantTotal =
        units +
        current.reduce(
          (sum, item) =>
            sum +
            (item.variant_id === product.variant_id
              ? (exactDecimal(item.quantity, 3) ?? 0n)
              : 0n),
          0n,
        );
      if (
        !product.saleable ||
        !isKnownStockPolicy(product.stock_policy) ||
        variantTotal > MAX_LINE_QUANTITY ||
        (product.stock_policy !== 'MENU_ONLY' &&
          variantTotal > (exactDecimal(product.available ?? '', 3) ?? 0n))
      )
        return false;
      const next = existing
        ? current.map((item) => {
            if (cartLineKey(item) !== key) return item;
            return {
              ...item,
              unit_price: centsText(price),
              ...(selected.length ? { optionLabels } : {}),
              quantity: `${total / 1000n}.${(total % 1000n).toString().padStart(3, '0')}`,
            };
          })
        : [
            ...current,
            {
              ...product,
              unit_price: centsText(price),
              ...(selected.length ? { choices: selected, optionLabels } : {}),
              quantity: `${units / 1000n}.${(units % 1000n).toString().padStart(3, '0')}`,
            },
          ];
      update(next);
      return true;
    },
  };
}
