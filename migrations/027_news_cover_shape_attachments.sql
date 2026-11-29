-- 027_news_cover_shape_attachments.sql
-- News posts:
--   * cover_shape — how the article page frames the cover, like social
--     apps: landscape 16:9 (the old fixed frame, still the default),
--     square 1:1 or portrait 4:5. Cards on the feed stay 16:9. Display
--     only: uploads are never cropped (width-only variants).
--   * post_attachments — PDFs attached to a post, each with its own title,
--     uploaded from the news editor (POST /admin/news/:id/attachments).
--   * media_assets.library_hidden — a file uploaded as a news attachment
--     is kept out of the media library list; it is deleted with its last
--     attachment row. A library upload of the same file un-hides it.
-- Additive, forward-only, MySQL 8.4.

ALTER TABLE posts
  ADD COLUMN cover_shape ENUM('landscape','square','portrait') NOT NULL DEFAULT 'landscape' AFTER cover_asset_id;

ALTER TABLE media_assets
  ADD COLUMN library_hidden TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE post_attachments (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  post_id    BIGINT UNSIGNED NOT NULL,
  asset_id   BIGINT UNSIGNED NOT NULL,
  title_ar   VARCHAR(191)    NOT NULL,
  title_en   VARCHAR(191)    NULL,
  sort_order INT             NOT NULL DEFAULT 0,
  created_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_post_attachments_post (post_id, sort_order),
  KEY ix_post_attachments_asset (asset_id),
  CONSTRAINT fk_post_attachments_post FOREIGN KEY (post_id) REFERENCES posts (id) ON DELETE CASCADE,
  CONSTRAINT fk_post_attachments_asset FOREIGN KEY (asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
