BEGIN;

INSERT INTO restaurant_menu_categories (organization_id, category_id)
SELECT DISTINCT p.organization_id, p.category_id
FROM products p
JOIN restaurant_profiles rp ON rp.organization_id = p.organization_id
WHERE p.category_id IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO restaurant_menu_items (organization_id, product_id, variant_id)
SELECT DISTINCT ON (v.organization_id, v.product_id) v.organization_id, v.product_id, v.id
FROM product_variants v
JOIN products p ON (p.organization_id, p.id) = (v.organization_id, v.product_id)
JOIN restaurant_profiles rp ON rp.organization_id = v.organization_id
ORDER BY v.organization_id, v.product_id, (v.status = 'ACTIVE') DESC, v.created_at ASC, v.id ASC
ON CONFLICT DO NOTHING;

COMMIT;