import { beforeEach, describe, expect, it } from 'vitest';
import { readCheckoutContact, saveCheckoutContact } from './checkout-contact';

const details = {
  customer_name: 'สมชาย ใจดี',
  contact_phone: '081-234-5678',
  delivery_address: '1 ถนนสุขุมวิท กรุงเทพฯ 10110',
};

beforeEach(() => localStorage.clear());

describe('checkout contact store', () => {
  it('returns nothing when no details were saved', () => {
    expect(readCheckoutContact(null)).toBeNull();
    expect(readCheckoutContact('user-1')).toBeNull();
  });

  it('round-trips guest details', () => {
    saveCheckoutContact(null, details);
    expect(readCheckoutContact(null)).toEqual(details);
  });

  it('keeps each signed-in account separate from guests and other accounts', () => {
    saveCheckoutContact('user-1', details);
    expect(readCheckoutContact('user-1')).toEqual(details);
    expect(readCheckoutContact(null)).toBeNull();
    expect(readCheckoutContact('user-2')).toBeNull();
  });

  it('trims values and keeps the earlier address when none is given', () => {
    saveCheckoutContact(null, details);
    saveCheckoutContact(null, {
      customer_name: '  Somchai  ',
      contact_phone: ' 0800000000 ',
      delivery_address: '   ',
    });
    expect(readCheckoutContact(null)).toEqual({
      customer_name: 'Somchai',
      contact_phone: '0800000000',
      delivery_address: details.delivery_address,
    });
  });

  it('does not save incomplete details', () => {
    saveCheckoutContact(null, { ...details, customer_name: ' ' });
    expect(readCheckoutContact(null)).toBeNull();
  });

  it('ignores corrupted or oversized stored data', () => {
    localStorage.setItem('shop-contact:v1:guest', '{not json');
    expect(readCheckoutContact(null)).toBeNull();
    localStorage.setItem(
      'shop-contact:v1:guest',
      JSON.stringify({ ...details, customer_name: 'x'.repeat(201) }),
    );
    expect(readCheckoutContact(null)).toBeNull();
    localStorage.setItem(
      'shop-contact:v1:guest',
      JSON.stringify({ ...details, contact_phone: 42 }),
    );
    expect(readCheckoutContact(null)).toBeNull();
  });
});
