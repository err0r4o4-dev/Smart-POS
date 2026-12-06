const storageKey = 'shop-saved-orders:v1';
const lifetime = 30 * 24 * 60 * 60 * 1000;
const maxOrders = 20;

export const myOrdersPath = '/shop?view=orders';

type OrderRef = { slug: string; orderId: string };
export type SavedOrder = OrderRef & {
  token: string;
  savedAt: number;
  onlinePayment: boolean;
};

function isSavedOrder(value: unknown): value is SavedOrder {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<SavedOrder>;
  return (
    typeof entry.slug === 'string' &&
    /^[a-z][a-z0-9-]{2,49}$/.test(entry.slug) &&
    typeof entry.orderId === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(entry.orderId) &&
    typeof entry.token === 'string' &&
    /^[a-f0-9]{64}$/.test(entry.token) &&
    typeof entry.onlinePayment === 'boolean' &&
    typeof entry.savedAt === 'number' &&
    Number.isSafeInteger(entry.savedAt) &&
    entry.savedAt <= Date.now() &&
    entry.savedAt > Date.now() - lifetime
  );
}

export function readSavedOrders() {
  const raw = localStorage.getItem(storageKey);
  let entries: unknown;
  try {
    entries = JSON.parse(raw ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(entries)) return [];
  const seen = new Set<string>();
  return entries
    .filter(isSavedOrder)
    .sort((a, b) => b.savedAt - a.savedAt)
    .filter((entry) => {
      const key = savedOrderKey(entry);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, maxOrders);
}

export const savedOrderKey = ({ slug, orderId }: OrderRef) =>
  `${slug}:${orderId}`;

export const savedOrderPath = ({ slug, orderId }: OrderRef) =>
  `/shop/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderId)}?saved=1`;

export function readSavedOrder(slug: string, orderId: string) {
  try {
    return readSavedOrders().find(
      (entry) => entry.slug === slug && entry.orderId === orderId,
    );
  } catch {
    return undefined;
  }
}

export function rememberShopOrder(
  slug: string,
  orderId: string,
  token: string,
  onlinePayment: boolean,
) {
  const entry = { slug, orderId, token, onlinePayment, savedAt: Date.now() };
  if (!isSavedOrder(entry)) return;
  const existing = readSavedOrders();
  if (existing.some((row) => savedOrderKey(row) === savedOrderKey(entry)))
    return;
  localStorage.setItem(
    storageKey,
    JSON.stringify([entry, ...existing].slice(0, maxOrders)),
  );
}
