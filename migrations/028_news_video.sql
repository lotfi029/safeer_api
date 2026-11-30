-- 028_news_video.sql
-- A news post can carry one video, shown in place of its cover on the
-- article (like a social post): either a YouTube link (posts.video_url,
-- validated by youtubeVideoUrl() in src/common/validation/safe-url.ts) or
-- an uploaded MP4 (posts.video_asset_id → media_assets, kind 'video', at
-- most 50 MB, stored library_hidden like the 027 attachments). Never both.
-- Additive, forward-only, MySQL 8.4.

ALTER TABLE media_assets
  MODIFY COLUMN kind ENUM('image','pdf','video') NOT NULL;

ALTER TABLE posts
  ADD COLUMN video_url VARCHAR(255) NULL AFTER cover_shape,
  ADD COLUMN video_asset_id BIGINT UNSIGNED NULL AFTER video_url,
  ADD KEY ix_posts_video (video_asset_id),
  ADD CONSTRAINT fk_posts_video FOREIGN KEY (video_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT;
