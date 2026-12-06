ALTER TABLE restaurant_availability
    ADD COLUMN manual_mode boolean NOT NULL DEFAULT false,
    ADD COLUMN managed_hours boolean NOT NULL DEFAULT false;
