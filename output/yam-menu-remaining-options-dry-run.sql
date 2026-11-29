-- Supply actor_id and payload_hex (exact bytes of yam-menu-rollout.json).
-- Rollback-only draft for isolated testing and independent review.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT set_config('app.yam_payload', :'payload_hex', true) IS NOT NULL AS input_loaded;
SELECT set_config('app.yam_actor', :'actor_id', true) IS NOT NULL AS actor_supplied;

DO $import$
DECLARE
    payload_bytes bytea := decode(current_setting('app.yam_payload'), 'hex');
    payload jsonb := convert_from(payload_bytes, 'UTF8')::jsonb;
    actor uuid := current_setting('app.yam_actor')::uuid;
    org uuid;
    item jsonb;
    choice_group jsonb;
    choice_option jsonb;
    menu_variant uuid;
    new_group uuid;
    item_groups integer;
    groups_added integer := 0;
    options_added integer := 0;
    affected_items integer := 0;
    old_state jsonb;
    new_state jsonb;
    menu_revision bigint;
BEGIN
    IF encode(sha256(payload_bytes), 'hex') <> '1b4b7c4febd2021ab1081021daf4a196b330d661075ad2fe5718a04af8d7828e'
        OR payload->>'store_slug' IS DISTINCT FROM 'erthehe'
        OR payload->>'currency' IS DISTINCT FROM 'THB' THEN
        RAISE EXCEPTION 'Unexpected source payload';
    END IF;

    SELECT o.id INTO STRICT org
    FROM storefronts s JOIN organizations o ON o.id = s.organization_id
    WHERE s.slug = 'erthehe' AND s.source_kind = 'LEGACY_POS' AND s.published
      AND o.currency = 'THB' AND o.status = 'ACTIVE'
    FOR UPDATE OF o;
    PERFORM set_config('app.organization_id', org::text, true);
    IF NOT EXISTS (SELECT 1 FROM organization_memberships m JOIN users u ON u.id = m.user_id
        WHERE m.organization_id = org AND m.user_id = actor AND m.role = 'OWNER'
          AND m.status = 'ACTIVE' AND u.status = 'ACTIVE') THEN
        RAISE EXCEPTION 'Verified operator must be an active owner of YAM';
    END IF;
    PERFORM set_config('app.user_id', actor::text, true);

    SELECT COALESCE(max(r.revision), 0) INTO menu_revision
    FROM restaurant_menu_revisions r WHERE r.organization_id = org;
    IF menu_revision = 0 OR menu_revision > 9223372036854775797 THEN
        RAISE EXCEPTION 'Unexpected menu revision';
    END IF;

    FOR item IN SELECT value FROM jsonb_array_elements(payload->'items') LOOP
        SELECT v.id INTO STRICT menu_variant
        FROM product_variants v
        JOIN products p ON p.organization_id = v.organization_id AND p.id = v.product_id
        JOIN restaurant_menu_items m ON m.organization_id = v.organization_id AND m.variant_id = v.id
        JOIN storefront_products s ON s.organization_id = v.organization_id AND s.variant_id = v.id
        WHERE v.organization_id = org AND v.sku = item->>'sku'
          AND v.currency = 'THB' AND v.selling_price = (item->>'price')::numeric
          AND v.status = 'ACTIVE' AND p.status = 'ACTIVE' AND s.published
          AND v.attributes->>'storefront_image_url' = item->>'image_url';
        SELECT COALESCE(jsonb_agg(to_jsonb(g) || jsonb_build_object('options', (
            SELECT COALESCE(jsonb_agg(to_jsonb(opt) ORDER BY opt.id), '[]'::jsonb)
            FROM restaurant_menu_modifier_options opt
            WHERE opt.organization_id = org AND opt.variant_id = menu_variant AND opt.group_id = g.id
        )) ORDER BY g.id), '[]'::jsonb) INTO old_state
        FROM restaurant_menu_modifier_groups g WHERE g.organization_id = org AND g.variant_id = menu_variant;

        -- Accept exactly the expected optional egg group, if present in the source.
        IF (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'label', g.label, 'min_choices', g.min_choices, 'max_choices', g.max_choices,
                'options', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'label', opt.label, 'extra_price', opt.extra_price::numeric(18,2)::text, 'saleable', opt.saleable
                ) ORDER BY opt.id), '[]'::jsonb) FROM restaurant_menu_modifier_options opt
                WHERE opt.organization_id = org AND opt.variant_id = menu_variant AND opt.group_id = g.id)
            ) ORDER BY g.id), '[]'::jsonb)
            FROM restaurant_menu_modifier_groups g WHERE g.organization_id = org AND g.variant_id = menu_variant
        ) IS DISTINCT FROM (
            SELECT COALESCE(jsonb_agg(value), '[]'::jsonb)
            FROM jsonb_array_elements(item->'groups') WHERE value->>'min_choices' = '0'
        ) THEN
            RAISE EXCEPTION 'Existing groups differ from baseline for SKU %', item->>'sku';
        END IF;

        item_groups := 0;
        FOR choice_group IN SELECT value FROM jsonb_array_elements(item->'groups')
            WHERE value->>'min_choices' = '1' LOOP
            INSERT INTO restaurant_menu_modifier_groups(organization_id, variant_id, label, min_choices, max_choices)
            VALUES (org, menu_variant, choice_group->>'label', (choice_group->>'min_choices')::integer,
                (choice_group->>'max_choices')::integer) RETURNING id INTO new_group;
            FOR choice_option IN SELECT value FROM jsonb_array_elements(choice_group->'options') LOOP
                INSERT INTO restaurant_menu_modifier_options(organization_id, variant_id, group_id, label, extra_price, saleable)
                VALUES (org, menu_variant, new_group, choice_option->>'label', (choice_option->>'extra_price')::numeric,
                    (choice_option->>'saleable')::boolean);
                options_added := options_added + 1;
            END LOOP;
            item_groups := item_groups + 1;
        END LOOP;
        IF item_groups > 0 THEN
            SELECT jsonb_agg(to_jsonb(g) || jsonb_build_object('options', (
                SELECT COALESCE(jsonb_agg(to_jsonb(opt) ORDER BY opt.id), '[]'::jsonb)
                FROM restaurant_menu_modifier_options opt
                WHERE opt.organization_id = org AND opt.variant_id = menu_variant AND opt.group_id = g.id
            )) ORDER BY g.id) INTO new_state
            FROM restaurant_menu_modifier_groups g WHERE g.organization_id = org AND g.variant_id = menu_variant;
            INSERT INTO restaurant_menu_revisions(organization_id, revision, actor_id, before_state, after_state)
            VALUES (org, menu_revision + 1, actor,
                jsonb_build_object('variant_id', menu_variant, 'revision', menu_revision, 'groups', old_state),
                jsonb_build_object('variant_id', menu_variant, 'revision', menu_revision + 1, 'groups', new_state));
            INSERT INTO organization_audit_events(organization_id, actor_id, event_type, object_id)
            VALUES (org, actor, 'restaurant.menu.modifiers_saved', menu_variant);
            menu_revision := menu_revision + 1;
            groups_added := groups_added + item_groups;
            affected_items := affected_items + 1;
        END IF;
    END LOOP;
    IF groups_added <> 15 OR options_added <> 33 OR affected_items <> 10 THEN
        RAISE EXCEPTION 'Unexpected import counts (%, %, %)', groups_added, options_added, affected_items;
    END IF;
    RAISE NOTICE 'YAM: % groups, % options, % changed items', groups_added, options_added, affected_items;
END;
$import$;

ROLLBACK;
