-- 026_page_section_video_url.sql
-- A page section can carry a YouTube video link. The home hero shows it in
-- place of its image (the YouTube thumbnail, then the youtube-nocookie
-- player on click). Validated on write by youtubeVideoUrl()
-- (src/common/validation/safe-url.ts): https YouTube hosts only, 11-char id.
--
-- Expand-only: a new NULL-able column on an existing table (no GRANT).

ALTER TABLE page_sections ADD COLUMN video_url VARCHAR(255) NULL AFTER image_asset_id;
