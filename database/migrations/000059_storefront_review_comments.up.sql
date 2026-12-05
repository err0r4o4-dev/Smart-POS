BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE storefront_ratings
 ADD COLUMN comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 1000),
 ADD COLUMN created_at timestamptz,
 ADD CONSTRAINT storefront_written_review_has_date CHECK (comment = '' OR created_at IS NOT NULL);
ALTER TABLE storefront_ratings ALTER COLUMN created_at SET DEFAULT now();

CREATE INDEX storefront_ratings_recent_comments_idx
 ON storefront_ratings (organization_id, created_at DESC, order_id DESC) WHERE comment <> '';
COMMIT;
