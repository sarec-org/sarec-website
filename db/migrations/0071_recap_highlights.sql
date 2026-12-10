-- 0071：活动回顾「本场要点」（指令 160，12/8）。
-- 只加一列，不改、不删任何已有数据。可重复执行（第二遍什么都不做）。
--   event_recaps.highlights  后台「本场要点」框里改过的要点（每条一项，最多 5 条）。
--                            空（NULL）= 没改过：官网回顾页按规则从回顾正文自动抽 3–5 条（lib/recap/highlights.ts），不调 AI。
-- 小程序接口不读这一列；官网回顾页、后台「活动回顾」用。
ALTER TABLE event_recaps ADD COLUMN IF NOT EXISTS highlights text[];
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'event_recaps_highlights_check') THEN
    ALTER TABLE event_recaps ADD CONSTRAINT event_recaps_highlights_check CHECK (highlights IS NULL OR cardinality(highlights) <= 5);
  END IF;
END $$;
