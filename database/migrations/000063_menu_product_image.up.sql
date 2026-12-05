ALTER TABLE products ADD COLUMN menu_image_jpeg bytea
    CHECK (octet_length(menu_image_jpeg) BETWEEN 1 AND 1048576);
