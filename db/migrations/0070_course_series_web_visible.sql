-- 0070：官网「课程」系列课 + 会员企业名录「本人同意在官网展示」（指令 147 / 148，12/7）。
-- 只加新表、新列，不改、不删任何已有数据。可重复执行。
--   course_series        商会系列课（如「12 月系列 · 三讲」）。一场讲座属于哪个系列、第几讲，记在 events 上。
--   events.series_id     属于哪个系列（空 = 不属于任何系列）。系列删了，活动保留，这里自动变空。
--   events.series_no     第几讲（1 起）。
--   member_directory.web_visible  本人同意在官网展示（默认 false）。官网只出 true 的；小程序名录照旧，不看这一列。
CREATE TABLE IF NOT EXISTS course_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,80}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
  summary text CHECK (summary IS NULL OR char_length(summary) <= 300),
  cover_url text,
  is_listed boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS course_series_title_key ON course_series (title);

ALTER TABLE events ADD COLUMN IF NOT EXISTS series_id uuid REFERENCES course_series(id) ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS series_no smallint;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'events_series_no_check') THEN
    ALTER TABLE events ADD CONSTRAINT events_series_no_check CHECK (series_no IS NULL OR series_no BETWEEN 1 AND 99);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS events_series_idx ON events (series_id, series_no) WHERE series_id IS NOT NULL;

DO $$
BEGIN
  IF to_regclass('public.member_directory') IS NOT NULL THEN
    ALTER TABLE member_directory ADD COLUMN IF NOT EXISTS web_visible boolean NOT NULL DEFAULT false;
  END IF;
END $$;
