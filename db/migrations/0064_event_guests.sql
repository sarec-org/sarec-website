-- 0064：周五会「嘉宾海报」（指令 133：照东哥自己的周五海报 11_公开课_SAREC.jpg 的结构，全部程序排版，赶 12/4）。
-- 1) event_guests：活动嘉宾，每场最多 3 位（服务器限，表上 sort 1–3 兜底）。
--    event_kind：'event' = 商会活动（events，电脑后台活动页填）；'org_event' = 主办方活动（小程序以后再加入口，现在不用）。
--    name 姓名 ≤ 20；tag 小标签（嘉宾 / 主讲 / 主持）；topic 这位嘉宾自己的分享题目 ≤ 40（海报上两行内）；
--    photo_url 照片（图片存储地址；过微信图片检测，image_checks.target = 'event_guest:<嘉宾 id>'）。没传照片海报上画姓名首字。
-- 2) events.poster_extra（jsonb，可空）：嘉宾海报上的其他字——海报大标题 title（空 = 用活动名称）、系列名 series、英文副标题 titleEn、副标题 subtitle、
--    对象 audience、联系电话 phone、横幅文字 banner（空 = 「火热报名中 · 扫码加入」）、口号 slogan。
-- 只建新表、加一列；不改任何已有数据。可重复执行（第二遍只有"已存在，跳过"提示）。

CREATE TABLE IF NOT EXISTS event_guests (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_kind  text NOT NULL DEFAULT 'event' CHECK (event_kind IN ('event', 'org_event')),
  event_id    uuid NOT NULL,
  sort        int  NOT NULL CHECK (sort BETWEEN 1 AND 3),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 20),
  tag         text NOT NULL DEFAULT '嘉宾' CHECK (tag IN ('嘉宾', '主讲', '主持')),
  topic       text CHECK (topic IS NULL OR length(topic) <= 40),
  photo_url   text,
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS event_guests_event_idx ON event_guests (event_kind, event_id, sort);

ALTER TABLE events ADD COLUMN IF NOT EXISTS poster_extra jsonb;
