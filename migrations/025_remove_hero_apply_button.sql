-- 025_remove_hero_apply_button.sql
-- The home hero's primary button still read «قدّم طلب منحة» / "Apply for a
-- scholarship" (002_seed). 021 removed the scholarship feature and pointed
-- that button at /contact, but kept its label for an editor to change. The
-- owner asked for the button to go: clear it (label and URL) while it still
-- carries the seeded label, so an editor's own button is never touched. The
-- frontend then shows the secondary button («تعرّف على الجمعية») alone.
--
-- Content only: no schema change, no new table (no GRANT).

UPDATE page_sections
SET primary_button_label_ar = NULL,
    primary_button_label_en = NULL,
    primary_button_url = NULL
WHERE section_key = 'hero'
  AND page_id IN (SELECT id FROM (SELECT id FROM pages WHERE slug = 'home') p)
  AND (primary_button_label_ar = 'قدّم طلب منحة' OR primary_button_label_en = 'Apply for a scholarship');
