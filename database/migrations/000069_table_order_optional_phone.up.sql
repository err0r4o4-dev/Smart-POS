-- Table QR guests order without a phone; the API allows an empty phone only
-- for orders placed with a table token and names those orders after the table.
BEGIN;

ALTER TABLE online_orders DROP CONSTRAINT online_orders_contact_phone_check;
ALTER TABLE online_orders ADD CONSTRAINT online_orders_contact_phone_check
 CHECK (contact_phone = '' OR length(contact_phone) BETWEEN 3 AND 30);

COMMIT;
