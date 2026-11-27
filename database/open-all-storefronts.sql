-- SmartPOS: Enable accepting_orders on all published storefronts
BEGIN;

UPDATE storefronts
SET accepting_orders = true,
    revision = revision + 1,
    updated_at = now()
WHERE published = true;

COMMIT;
