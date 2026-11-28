-- SmartPOS Seed Script: Storefront Cover & 12 Published Made-to-Order Menu Items for "yam" (slug: erthehe)
BEGIN;

DO $$
DECLARE
  v_org_id uuid;
  v_branch_id uuid;
  v_location_id uuid;
  v_user_id uuid;

  u_dish uuid;
  u_bowl uuid;
  u_egg uuid;
  u_glass uuid;

  c_rice uuid;
  c_noodle uuid;
  c_side uuid;
  c_extra uuid;

  r_item RECORD;
  v_prod_id uuid;
  v_var_id uuid;
  v_cat_id uuid;
  v_unit_id uuid;
BEGIN
  SELECT organization_id INTO v_org_id FROM storefronts WHERE slug = 'erthehe' LIMIT 1;
  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Storefront with slug erthehe (yam) not found';
  END IF;

  SELECT id INTO v_branch_id FROM branches WHERE organization_id = v_org_id ORDER BY created_at ASC LIMIT 1;
  SELECT id INTO v_location_id FROM stock_locations WHERE organization_id = v_org_id AND branch_id = v_branch_id ORDER BY created_at ASC LIMIT 1;
  SELECT user_id INTO v_user_id FROM organization_members WHERE organization_id = v_org_id AND role = 'OWNER' AND status = 'ACTIVE' LIMIT 1;
  IF v_user_id IS NULL THEN
    SELECT id INTO v_user_id FROM users ORDER BY created_at ASC LIMIT 1;
  END IF;

  PERFORM set_config('app.organization_id', v_org_id::text, true);
  PERFORM set_config('app.user_id', v_user_id::text, true);

  -- 1. Update storefront cover image, categories, phone, pickup instructions, and open status
  UPDATE storefronts
  SET cover_image_url = '/images/yam-cover.png',
      category_codes = ARRAY['made-to-order', 'noodles', 'drinks', 'desserts'],
      contact_phone = CASE WHEN contact_phone = '' THEN '02-123-4567' ELSE contact_phone END,
      pickup_instructions = CASE WHEN pickup_instructions = '' THEN 'กรุณารับอาหารที่เคาน์เตอร์ หรือรอเสิร์ฟที่โต๊ะ' ELSE pickup_instructions END,
      published = true,
      accepting_orders = true,
      revision = revision + 1,
      updated_at = now()
  WHERE organization_id = v_org_id;

  -- 2. Ensure Units exist
  INSERT INTO units (organization_id, code, name, description, unit_type, conversion_factor, status)
  VALUES
    (v_org_id, 'YAM-DISH', 'จาน', 'หน่วยนับอาหารจานเดียว', 'COUNT', 1, 'ACTIVE'),
    (v_org_id, 'YAM-BOWL', 'ถ้วย', 'หน่วยนับต้มจืดและซุป', 'COUNT', 1, 'ACTIVE'),
    (v_org_id, 'YAM-EGG', 'ฟอง', 'หน่วยนับไข่ดาว/ไข่เจียว', 'COUNT', 1, 'ACTIVE'),
    (v_org_id, 'YAM-GLASS', 'แก้ว', 'หน่วยนับเครื่องดื่ม', 'COUNT', 1, 'ACTIVE')
  ON CONFLICT (organization_id, code) DO UPDATE SET status = 'ACTIVE';

  SELECT id INTO u_dish FROM units WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('จาน') AND status = 'ACTIVE' LIMIT 1;
  SELECT id INTO u_bowl FROM units WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('ถ้วย') AND status = 'ACTIVE' LIMIT 1;
  SELECT id INTO u_egg FROM units WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('ฟอง') AND status = 'ACTIVE' LIMIT 1;
  SELECT id INTO u_glass FROM units WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('แก้ว') AND status = 'ACTIVE' LIMIT 1;

  -- 3. Ensure Categories exist
  INSERT INTO categories (organization_id, name, description, status)
  VALUES
    (v_org_id, 'ข้าวจานเดียว', 'เมนูข้าวผัดและอาหารตามสั่งราดข้าว', 'ACTIVE'),
    (v_org_id, 'เมนูเส้น', 'ผัดซีอิ๊ว ราดหน้า และสุกี้', 'ACTIVE'),
    (v_org_id, 'ยำและกับข้าว', 'เมนูยำรสแซ่บและต้มจืด', 'ACTIVE'),
    (v_org_id, 'เพิ่มเติม', 'ไข่ดาวและเครื่องดื่ม', 'ACTIVE')
  ON CONFLICT (organization_id, lower(btrim(name))) DO UPDATE SET status = 'ACTIVE';

  SELECT id INTO c_rice FROM categories WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('ข้าวจานเดียว') LIMIT 1;
  SELECT id INTO c_noodle FROM categories WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('เมนูเส้น') LIMIT 1;
  SELECT id INTO c_side FROM categories WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('ยำและกับข้าว') LIMIT 1;
  SELECT id INTO c_extra FROM categories WHERE organization_id = v_org_id AND lower(btrim(name)) = lower('เพิ่มเติม') LIMIT 1;

  -- 4. Upsert the 12 Made-to-Order Products, Variants, Stock, and Storefront Publication
  FOR r_item IN
    SELECT * FROM (VALUES
      ('YAM-RICE-01',   'ข้าวกะเพราหมูสับ',    'หมูสับผัดใบกะเพราพริกสดหอมกระทะ เสิร์ฟพร้อมข้าวหอมมะลิร้อนๆ', 'ข้าวจานเดียว', 'จาน',  24.00::numeric, 60.00::numeric, '/images/yam-menu/YAM-RICE-01.jpg'),
      ('YAM-RICE-02',   'ข้าวหมูกระเทียม',     'หมูหมักนุ่มทอดกระเทียมพริกไทยหอมกรุ่น เสิร์ฟคู่แตงกวาสด',     'ข้าวจานเดียว', 'จาน',  26.00::numeric, 65.00::numeric, '/images/yam-menu/YAM-RICE-02.jpg'),
      ('YAM-RICE-03',   'ข้าวคะน้าหมูกรอบ',    'หมูกรอบชิ้นโตหนังกรอบผัดยอดคะน้าน้ำมันหอยราดข้าวสวย',         'ข้าวจานเดียว', 'จาน',  32.00::numeric, 75.00::numeric, '/images/yam-menu/YAM-RICE-03.jpg'),
      ('YAM-RICE-04',   'ข้าวผัดกุ้ง',         'ข้าวหอมมะลิผัดไข่เม็ดร่วนกับกุ้งสดตัวโตและต้นหอมซอย',         'ข้าวจานเดียว', 'จาน',  36.00::numeric, 80.00::numeric, '/images/yam-menu/YAM-RICE-04.jpg'),
      ('YAM-NOODLE-01', 'ผัดซีอิ๊วหมู',        'เส้นใหญ่คั่วกระทะหอมซีอิ๊วดำ ผัดกับหมูหมักนุ่มและคะน้ากรอบ',  'เมนูเส้น',     'จาน',  25.00::numeric, 65.00::numeric, '/images/yam-menu/YAM-NOODLE-01.jpg'),
      ('YAM-NOODLE-02', 'ราดหน้าหมูหมัก',      'เส้นใหญ่ผัดหอมกระทะราดน้ำซุปข้นกลมกล่อม พร้อมหมูหมักและคะน้า', 'เมนูเส้น',     'จาน',  26.00::numeric, 65.00::numeric, '/images/yam-menu/YAM-NOODLE-02.jpg'),
      ('YAM-NOODLE-03', 'สุกี้แห้งไก่',        'วุ้นเส้นผัดไข่และอกไก่นุ่มกับผักกาดขาวและน้ำจิ้มสุกี้รสเด็ด',  'เมนูเส้น',     'จาน',  28.00::numeric, 70.00::numeric, '/images/yam-menu/YAM-NOODLE-03.jpg'),
      ('YAM-SIDE-01',   'ยำวุ้นเส้นหมูสับ',    'วุ้นเส้นเหนียวนุ่มคลุกน้ำยำมะนาวสดพริกขี้หนู หมูสับ และหอมแดง', 'ยำและกับข้าว', 'จาน',  30.00::numeric, 75.00::numeric, '/images/yam-menu/YAM-SIDE-01.jpg'),
      ('YAM-SIDE-02',   'ยำรวมทะเล',           'กุ้งสดและปลาหมึกลวกคลุกน้ำยำรสจัดจ้าน หอมขึ้นฉ่ายและมะเขือเทศ', 'ยำและกับข้าว', 'จาน',  45.00::numeric, 99.00::numeric, '/images/yam-menu/YAM-SIDE-02.jpg'),
      ('YAM-SIDE-03',   'ต้มจืดเต้าหู้หมูสับ', 'น้ำซุปใสกลมกล่อมใส่เต้าหู้ไข่ หมูสับปั้นก้อน และผักกาดขาว',   'ยำและกับข้าว', 'ถ้วย', 28.00::numeric, 75.00::numeric, '/images/yam-menu/YAM-SIDE-03.jpg'),
      ('YAM-EXTRA-01',  'ไข่ดาว',              'ไข่ดาวทอดกรอบนอกไข่แดงเยิ้มกำลังดี ทานคู่จานหลัก',            'เพิ่มเติม',    'ฟอง',  4.50::numeric,  10.00::numeric, '/images/yam-menu/YAM-EXTRA-01.jpg'),
      ('YAM-EXTRA-02',  'ชาไทยเย็น',           'ชาไทยชงสดหอมเข้มข้นหวานมัน เสิร์ฟพร้อมน้ำแข็งเย็นชื่นใจ',     'เพิ่มเติม',    'แก้ว', 12.00::numeric, 35.00::numeric, '/images/yam-menu/YAM-EXTRA-02.jpg')
    ) AS t(sku, name, description, cat_name, unit_name, cost, price, img_url)
  LOOP
    v_cat_id := CASE r_item.cat_name
      WHEN 'ข้าวจานเดียว' THEN c_rice
      WHEN 'เมนูเส้น' THEN c_noodle
      WHEN 'ยำและกับข้าว' THEN c_side
      ELSE c_extra
    END;

    v_unit_id := CASE r_item.unit_name
      WHEN 'จาน' THEN u_dish
      WHEN 'ถ้วย' THEN u_bowl
      WHEN 'ฟอง' THEN u_egg
      ELSE u_glass
    END;

    SELECT p.id INTO v_prod_id
    FROM products p
    JOIN product_variants v ON v.product_id = p.id AND v.organization_id = p.organization_id
    WHERE p.organization_id = v_org_id AND v.sku = r_item.sku
    LIMIT 1;

    IF v_prod_id IS NULL THEN
      INSERT INTO products (organization_id, name, description, category_id, status, created_by, updated_by)
      VALUES (v_org_id, r_item.name, r_item.description, v_cat_id, 'ACTIVE', v_user_id, v_user_id)
      RETURNING id INTO v_prod_id;
    ELSE
      UPDATE products
      SET name = r_item.name,
          description = r_item.description,
          category_id = v_cat_id,
          status = 'ACTIVE',
          updated_by = v_user_id,
          updated_at = now()
      WHERE organization_id = v_org_id AND id = v_prod_id;
    END IF;

    INSERT INTO product_variants (
      organization_id, product_id, sku, name, attributes, unit_id, cost_price, selling_price, currency, status
    ) VALUES (
      v_org_id,
      v_prod_id,
      r_item.sku,
      r_item.name,
      jsonb_build_object('storefront_image_url', r_item.img_url, 'description', r_item.description),
      v_unit_id,
      r_item.cost,
      r_item.price,
      'THB',
      'ACTIVE'
    )
    ON CONFLICT (organization_id, sku) DO UPDATE SET
      name = EXCLUDED.name,
      attributes = EXCLUDED.attributes,
      unit_id = EXCLUDED.unit_id,
      cost_price = EXCLUDED.cost_price,
      selling_price = EXCLUDED.selling_price,
      status = 'ACTIVE',
      updated_at = now()
    RETURNING id INTO v_var_id;

    IF v_branch_id IS NOT NULL AND v_location_id IS NOT NULL THEN
      INSERT INTO stock_balances (organization_id, branch_id, location_id, variant_id, quantity, version)
      VALUES (v_org_id, v_branch_id, v_location_id, v_var_id, 100.000, 1)
      ON CONFLICT (organization_id, location_id, variant_id) DO UPDATE SET
        quantity = 100.000,
        branch_id = EXCLUDED.branch_id;

      INSERT INTO quality_stock_balances (organization_id, branch_id, location_id, variant_id, batch_id, quantity, version)
      VALUES (v_org_id, v_branch_id, v_location_id, v_var_id, NULL, 100.000, 1)
      ON CONFLICT (organization_id, location_id, variant_id, batch_id) DO UPDATE SET
        quantity = 100.000,
        branch_id = EXCLUDED.branch_id;
    END IF;

    INSERT INTO storefront_products (organization_id, variant_id, published, is_sold_out)
    VALUES (v_org_id, v_var_id, true, false)
    ON CONFLICT (organization_id, variant_id) DO UPDATE SET
      published = true,
      is_sold_out = false;
  END LOOP;
END $$;

COMMIT;
