import { readCart, type ConfiguredCartEntry } from '../storefront/shop-cart';

// One dine-in visit: the cart and the orders sent from this browser tab.
// sessionStorage keeps it across a reload but not into a new tab or a later
// guest on a shared device; it also expires after a normal meal.
const lifetimeMs = 3 * 60 * 60 * 1000;
const maxOrders = 20;
const slugPattern = /^[a-z][a-z0-9-]{2,49}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tokenPattern = /^[a-f0-9]{64}$/;

export type TableOrderRef = {
  slug: string;
  orderId: string;
  token: string;
  online: boolean;
};

type TableSession = {
  startedAt: number;
  cart: ConfiguredCartEntry[];
  orders: TableOrderRef[];
};

/**
 * Names the storage slot for one restaurant table without keeping the table
 * QR token itself. The digest only separates tables; it is not a secret.
 */
export function tableSessionScope(restaurantID: string, tableToken: string) {
  let hash = 0x811c9dc5;
  for (const char of `${restaurantID}:${tableToken}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${restaurantID}:${hash.toString(16).padStart(8, '0')}`;
}

const storageKey = (scope: string) => `table-session:${scope}`;

function validOrder(value: unknown): value is TableOrderRef {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<TableOrderRef>;
  return (
    typeof entry.slug === 'string' &&
    slugPattern.test(entry.slug) &&
    typeof entry.orderId === 'string' &&
    uuidPattern.test(entry.orderId) &&
    typeof entry.token === 'string' &&
    tokenPattern.test(entry.token) &&
    typeof entry.online === 'boolean'
  );
}

function readSession(scope: string): TableSession {
  const empty = { startedAt: Date.now(), cart: [], orders: [] };
  try {
    const raw = sessionStorage.getItem(storageKey(scope));
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    const data = parsed as Record<string, unknown>;
    const startedAt = data.startedAt;
    if (
      typeof startedAt !== 'number' ||
      !Number.isFinite(startedAt) ||
      startedAt > Date.now() ||
      Date.now() - startedAt > lifetimeMs
    ) {
      sessionStorage.removeItem(storageKey(scope));
      return empty;
    }
    return {
      startedAt,
      cart: readCart(JSON.stringify(data.cart ?? [])),
      orders: Array.isArray(data.orders)
        ? data.orders.filter(validOrder).slice(0, maxOrders)
        : [],
    };
  } catch {
    return empty;
  }
}

function writeSession(scope: string, session: TableSession) {
  try {
    if (!session.cart.length && !session.orders.length) {
      sessionStorage.removeItem(storageKey(scope));
      return;
    }
    sessionStorage.setItem(storageKey(scope), JSON.stringify(session));
  } catch {
    // Private mode or full storage: the visit still works in memory.
  }
}

export function readTableCart(scope: string) {
  return readSession(scope).cart;
}

export function writeTableCart(scope: string, cart: ConfiguredCartEntry[]) {
  writeSession(scope, { ...readSession(scope), cart });
}

export function readTableOrders(scope: string) {
  return readSession(scope).orders;
}

export function rememberTableOrder(scope: string, order: TableOrderRef) {
  if (!validOrder(order)) return;
  const session = readSession(scope);
  // A replayed order keeps its original place in the list.
  if (session.orders.some((entry) => entry.orderId === order.orderId)) return;
  writeSession(scope, {
    ...session,
    orders: [order, ...session.orders].slice(0, maxOrders),
  });
}
