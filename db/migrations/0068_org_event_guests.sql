-- 0068：主办方活动（org_events，小程序「发活动」页）也能填嘉宾（指令 144 ④，1.7.5）。
-- 嘉宾本身沿用 0064 的 event_guests 表：event_kind = 'org_event'、event_id = org_events.id（0064 建表时就留了这个值，0065 放宽到 6 位）。
-- 这里只补一样：org_guest_photos —— 主办方在小程序里传的嘉宾照片（发新活动时活动还没建，先传照片拿编号，发布时连同嘉宾一起交）。
--   照片过微信图片检测（image_checks，target = 'org_guest:<照片 id>'，和头像、自己的海报同一套）；检测没通过的不上海报。
--   发布 / 改活动时只认本人或同一主办方传的照片（organizer_id / contact_id 对得上）。
-- 0067 编号没用过（指令 141 那版不需要迁移），直接用 0068。
-- 只建新表、加索引；不改任何已有数据。可重复执行（第二遍只有"已存在，跳过"提示）。
DO $$
BEGIN
  IF to_regclass('public.event_guests') IS NULL THEN
    RAISE EXCEPTION '0064 还没跑（没有 event_guests 表）。先跑 0064、0065 再跑 0068';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS org_guest_photos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id    uuid NOT NULL,
  organizer_id  uuid,
  url           text NOT NULL,
  width         int,
  height        int,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS org_guest_photos_org_idx ON org_guest_photos (organizer_id, created_at DESC);
