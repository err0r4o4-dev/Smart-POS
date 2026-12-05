BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL row_security = off;

LOCK TABLE storefront_ratings IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM storefront_ratings WHERE comment <> '') THEN
  RAISE EXCEPTION 'Storefront review comments exist; preserve them and use a forward recovery migration';
 END IF;
END $$;

ALTER TABLE storefront_ratings DROP COLUMN comment, DROP COLUMN created_at;
COMMIT;
