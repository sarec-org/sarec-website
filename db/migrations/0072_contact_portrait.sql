-- 0072：节日祝福抠像人像（指令 167 第二步 / 指令 168，12/25）。
-- 只加列，不改、不删任何已有数据。可重复执行（第二遍什么都不做）。
--   contacts.portrait_url      抠好的透明底人像（PNG，存 Vercel Blob）。祝福图个人版、大照片版用；没有就只出大字姓名和公司。
--   contacts.portrait_face     人像里脸的位置 {x,y,w,h}（像素，按抠好裁过的图算），出图时按它放大缩小、对位置。
--   contacts.portrait_state    NULL = 没传过；pending = 等抠；ok = 抠好了；failed = 抠不干净 / 不是一个人的正面照（按没照片处理）。
--   contacts.portrait_src_url  等抠的原照片（临时；抠完不管成败都删掉、清空）。
--   contacts.portrait_at       最后一次变动的时间（排队先来先抠）。
-- 抠像在 GitHub Actions 里跑（.github/workflows/greeting-cutout.yml，rembg isnet-general-use），结果交回 /api/cron/cutout。
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS portrait_url text;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS portrait_face jsonb;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS portrait_state text;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS portrait_src_url text;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS portrait_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contacts_portrait_state_check') THEN
    ALTER TABLE contacts ADD CONSTRAINT contacts_portrait_state_check CHECK (portrait_state IS NULL OR portrait_state IN ('pending', 'ok', 'failed'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS contacts_portrait_pending_idx ON contacts (portrait_at) WHERE portrait_state = 'pending';
