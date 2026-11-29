-- Review draft. Pass payload_hex as UTF-8 JSON encoded in hex from yam-menu-rollout.json.
-- Pass actor_id only for a verified operator; use a synthetic owner in isolation.
-- This draft always rolls back. Use only an isolated copy for execution testing.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT set_config('app.yam_import_payload', :'payload_hex', true) IS NOT NULL AS input_loaded;
SELECT set_config('app.yam_import_actor', :'actor_id', true) IS NOT NULL AS actor_supplied;

DO $import$
DECLARE
    payload_bytes bytea := decode(current_setting('app.yam_import_payload'), 'hex');
    payload jsonb := convert_from(payload_bytes, 'UTF8')::jsonb;
    menu_items jsonb := payload->'items';
    org uuid;
    operator_id uuid := current_setting('app.yam_import_actor')::uuid;
    item jsonb;
    topping jsonb;
    category uuid;
    dish_unit uuid;
    product_id uuid;
    variant_id uuid;
    group_id uuid;
    added integer := 0;
    toppings_added integer := 0;
    menu_snapshot jsonb := '[]'::jsonb;
BEGIN
    IF encode(sha256(payload_bytes), 'hex') <> '1b4b7c4febd2021ab1081021daf4a196b330d661075ad2fe5718a04af8d7828e'
        OR payload->>'store_slug' IS DISTINCT FROM 'erthehe'
        OR payload->>'currency' IS DISTINCT FROM 'THB'
        OR jsonb_array_length(menu_items) IS DISTINCT FROM 12 THEN
        RAISE EXCEPTION 'Unexpected YAM menu payload';
    END IF;

    SELECT s.organization_id INTO STRICT org
    FROM storefronts s JOIN organizations o ON o.id = s.organization_id
    WHERE s.slug = 'erthehe' AND s.source_kind = 'LEGACY_POS' AND s.published
      AND o.currency = 'THB' AND o.status = 'ACTIVE'
    FOR UPDATE OF o;
    PERFORM set_config('app.organization_id', org::text, true);
    IF NOT EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = org AND m.user_id = operator_id
          AND m.role = 'OWNER' AND m.status = 'ACTIVE'
    ) THEN
        RAISE EXCEPTION 'Verified operator must be an active owner of YAM';
    END IF;
    PERFORM set_config('app.user_id', operator_id::text, true);

    IF EXISTS (SELECT 1 FROM restaurant_profiles p WHERE p.organization_id = org)
       OR EXISTS (SELECT 1 FROM product_variants v WHERE v.organization_id = org AND v.sku LIKE 'YAM-%') THEN
        RAISE EXCEPTION 'Existing YAM configuration; no import performed';
    END IF;

    INSERT INTO restaurant_profiles(organization_id, created_by, updated_by)
    VALUES (org, operator_id, operator_id);
    SELECT id INTO dish_unit FROM units
    WHERE organization_id = org AND unit_type = 'COUNT' AND status = 'ACTIVE'
      AND (lower(btrim(name)) = U&'\0E0A\0E34\0E49\0E19' OR code = 'EA')
    ORDER BY (lower(btrim(name)) = U&'\0E0A\0E34\0E49\0E19') DESC, id
    LIMIT 1;
    IF dish_unit IS NULL THEN
        INSERT INTO units(organization_id, code, name, unit_type)
        VALUES (org, 'EA', U&'\0E0A\0E34\0E49\0E19', 'COUNT')
        RETURNING id INTO dish_unit;
    END IF;

    FOR item IN SELECT value FROM jsonb_array_elements(menu_items) LOOP
        IF item->>'sku' IS NULL OR item->>'sku' !~ '^YAM-(RICE|NOODLE|SIDE|EXTRA)-0[1-4]$'
            OR item->>'image_url' IS DISTINCT FROM '/images/yam-menu/' || (item->>'sku') || '.jpg'
            OR item->>'price' IS NULL OR item->>'price' !~ '^[0-9]{1,4}\.[0-9]{2}$'
            OR (item->>'price')::numeric <= 0 THEN
            RAISE EXCEPTION 'Invalid YAM menu item';
        END IF;

        INSERT INTO categories(organization_id, name, status)
        VALUES (org, item->>'category', 'ACTIVE')
        ON CONFLICT (organization_id, lower(btrim(name))) DO NOTHING;
        SELECT id INTO STRICT category FROM categories AS c
        WHERE c.organization_id = org AND lower(btrim(c.name)) = lower(btrim(item->>'category'))
          AND c.status = 'ACTIVE';
        INSERT INTO restaurant_menu_categories(organization_id, category_id)
        VALUES (org, category) ON CONFLICT DO NOTHING;

        INSERT INTO products(organization_id, name, category_id, status, created_by, updated_by)
        VALUES (org, item->>'name', category, 'ACTIVE', operator_id, operator_id) RETURNING id INTO product_id;
        INSERT INTO product_variants(organization_id, product_id, sku, name, unit_id, cost_price, selling_price, currency, status, attributes)
        VALUES (org, product_id, item->>'sku', item->>'name', dish_unit, 0, (item->>'price')::numeric, 'THB', 'ACTIVE',
                jsonb_build_object('storefront_image_url', item->>'image_url')) RETURNING id INTO variant_id;
        INSERT INTO restaurant_menu_items(organization_id, product_id, variant_id)
        VALUES (org, product_id, variant_id);
        INSERT INTO storefront_products(organization_id, variant_id, published, is_sold_out)
        VALUES (org, variant_id, true, false);

        FOR topping IN SELECT value FROM jsonb_array_elements(item->'groups')
            WHERE value->>'label' = U&'\0E17\0E47\0E2D\0E1B\0E1B\0E34\0E49\0E07' LOOP
            IF item->>'sku' !~ '^YAM-RICE-0[1-4]$'
                OR topping->>'min_choices' IS DISTINCT FROM '0'
                OR topping->>'max_choices' IS DISTINCT FROM '1'
                OR jsonb_array_length(topping->'options') IS DISTINCT FROM 1
                OR topping#>>'{options,0,extra_price}' IS DISTINCT FROM '10.00'
                OR topping#>>'{options,0,saleable}' IS DISTINCT FROM 'true' THEN
                RAISE EXCEPTION 'Unexpected YAM topping';
            END IF;
            INSERT INTO restaurant_menu_modifier_groups(organization_id, variant_id, label, min_choices, max_choices)
            VALUES (org, variant_id, topping->>'label', 0, 1) RETURNING id INTO group_id;
            INSERT INTO restaurant_menu_modifier_options(organization_id, variant_id, group_id, label, extra_price, saleable)
            VALUES (org, variant_id, group_id, topping#>>'{options,0,label}', 10.00, true);
            toppings_added := toppings_added + 1;
        END LOOP;
        menu_snapshot := menu_snapshot || jsonb_build_array(
            (item - 'groups') || jsonb_build_object('product_id', product_id, 'variant_id', variant_id, 'topping',
                (SELECT value FROM jsonb_array_elements(item->'groups')
                 WHERE value->>'label' = U&'\0E17\0E47\0E2D\0E1B\0E1B\0E34\0E49\0E07')));
        added := added + 1;
    END LOOP;

    IF added <> 12 OR toppings_added <> 4 THEN
        RAISE EXCEPTION 'YAM import counts differ (%, %)', added, toppings_added;
    END IF;
    UPDATE restaurant_profiles SET menu_saved = true WHERE organization_id = org;
    INSERT INTO restaurant_menu_revisions(organization_id, revision, actor_id, before_state, after_state)
    VALUES (org, 1, operator_id, '{"items":[]}'::jsonb, jsonb_build_object('items', menu_snapshot));
    RAISE NOTICE 'YAM import dry run: % menu items, % toppings', added, toppings_added;
END;
$import$;

ROLLBACK;
