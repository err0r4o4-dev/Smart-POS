CREATE FUNCTION publish_storefront_tracking_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
    tracked_order uuid;
BEGIN
    IF TG_TABLE_NAME = 'online_orders' THEN
        tracked_order := NEW.id;
    ELSE
        tracked_order := NEW.order_id;
    END IF;
    PERFORM pg_notify('storefront_tracking_updates',
        NEW.organization_id::text || '/' || tracked_order::text);
    RETURN NULL;
END;
$$;

CREATE TRIGGER storefront_tracking_order_updated
AFTER UPDATE OF status, revision ON online_orders
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.revision IS DISTINCT FROM NEW.revision)
EXECUTE FUNCTION publish_storefront_tracking_update();

CREATE TRIGGER storefront_tracking_payment_updated
AFTER UPDATE OF state ON online_payment_attempts
FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state)
EXECUTE FUNCTION publish_storefront_tracking_update();
