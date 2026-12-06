// Customer-chosen checkout contact details remembered on this device only.
// Stores name, phone and delivery address; never notes, payment, order or
// tracking data. Guests and each signed-in account use separate keys so a
// shared device never offers one account's details to another.

export interface CheckoutContact {
  customer_name: string;
  contact_phone: string;
  delivery_address: string;
}

const LIMITS = {
  customer_name: 200,
  contact_phone: 30,
  delivery_address: 1900,
} as const;

const keyFor = (userId: string | null) =>
  `shop-contact:v1:${userId ? `user:${userId}` : 'guest'}`;

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function field(
  value: unknown,
  name: keyof CheckoutContact,
  required: boolean,
): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length > LIMITS[name] || (required && !text)) return null;
  return text;
}

function normalize(value: unknown): CheckoutContact | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const customer_name = field(raw.customer_name, 'customer_name', true);
  const contact_phone = field(raw.contact_phone, 'contact_phone', true);
  const delivery_address = field(
    raw.delivery_address ?? '',
    'delivery_address',
    false,
  );
  if (
    customer_name === null ||
    contact_phone === null ||
    delivery_address === null
  )
    return null;
  return { customer_name, contact_phone, delivery_address };
}

export function readCheckoutContact(
  userId: string | null,
): CheckoutContact | null {
  try {
    const raw = storage()?.getItem(keyFor(userId));
    return raw ? normalize(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Saves complete details; a blank address keeps the earlier saved one. */
export function saveCheckoutContact(
  userId: string | null,
  details: CheckoutContact,
): void {
  const next = normalize(details);
  if (!next) return;
  if (!next.delivery_address)
    next.delivery_address = readCheckoutContact(userId)?.delivery_address ?? '';
  try {
    storage()?.setItem(keyFor(userId), JSON.stringify(next));
  } catch {
    // Remembering is a convenience; the order already succeeded.
  }
}
