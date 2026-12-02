-- 0063（1.7.4 发活动页）：org_events.poster_title —— 主办方可选填的「海报大字」（新版式海报程序画的大标题）。
-- 没填（NULL）= 照旧：活动标题 12 字以内用活动标题，超过 12 字用分类名（指令 128）。
-- 只加一列、加一个长度兜底约束；不改任何已有数据。可重复执行：第二遍只有"已存在，跳过"提示。

ALTER TABLE org_events ADD COLUMN IF NOT EXISTS poster_title text;

-- 长度兜底（接口限 12 字、英文算半个，最多 24 个字符；这里放宽到 40，防止以后放宽接口时迁移挡路）
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'org_events'::regclass AND conname = 'org_events_poster_title_len') THEN
    ALTER TABLE org_events ADD CONSTRAINT org_events_poster_title_len CHECK (poster_title IS NULL OR length(poster_title) <= 40);
  ELSE
    RAISE NOTICE 'org_events_poster_title_len 已存在，跳过';
  END IF;
END $$;
