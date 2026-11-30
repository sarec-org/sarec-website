-- 0061：现场抽奖（指令 113-A / 117：只做网页后台版，小程序里不放任何抽奖内容）。
-- 工作人员在网站后台「活动 › 这场 › 现场抽奖」发起：服务器从这场已签到的人里随机抽，结果存档；电脑浏览器全屏投到会场大屏。
-- 1) event_lottery_rounds   每轮一行：奖品名、抽几个、奖品图（可选，过图片检测才上投屏）、中过的不再抽（默认开）、
--                           规则公示（主办方 / 谁能抽 / 怎么领）、当时可抽的人（候选名单快照，事后可核）、谁点的、几点。
-- 2) event_lottery_winners  每个中奖人一行：抽出顺序、投屏上显示的名字（抽的那一刻定下来，不露手机号）、
--                           「已领」谁点的、几点。同一轮同一人只能一行（UNIQUE 兜底）。
-- 不发任何订阅消息、短信、邮件；不涉及钱。
-- 只建新表、不改任何已有表；可重复执行（第二遍只有"已存在，跳过"提示）。
-- 代码以"event_lottery_winners 表存在"判断这次迁移跑过没有，没跑时后台显示"还没开通"。

CREATE TABLE IF NOT EXISTS event_lottery_rounds (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  round_no         integer NOT NULL CHECK (round_no >= 1),
  prize            text NOT NULL CHECK (length(prize) BETWEEN 1 AND 40),
  prize_image_url  text,
  draw_count       integer NOT NULL CHECK (draw_count BETWEEN 1 AND 50),
  exclude_prior    boolean NOT NULL DEFAULT true,
  organizer        text NOT NULL,
  rules            jsonb NOT NULL DEFAULT '{}'::jsonb,       -- { who, claim }：投屏上公示的规则原文
  pool_size        integer NOT NULL CHECK (pool_size >= 0),  -- 抽的那一刻可抽的人数
  pool_ids         uuid[] NOT NULL DEFAULT '{}',             -- 抽的那一刻可抽的人（联系人 id 快照）
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, round_no)
);
CREATE INDEX IF NOT EXISTS event_lottery_rounds_event_idx ON event_lottery_rounds (event_id, round_no DESC);

CREATE TABLE IF NOT EXISTS event_lottery_winners (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id      uuid NOT NULL REFERENCES event_lottery_rounds(id) ON DELETE CASCADE,
  event_id      uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  contact_id    uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  seq           integer NOT NULL CHECK (seq >= 1),
  display_name  text NOT NULL,
  claimed_at    timestamptz,
  claimed_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (round_id, contact_id),
  UNIQUE (round_id, seq)
);
CREATE INDEX IF NOT EXISTS event_lottery_winners_event_idx ON event_lottery_winners (event_id, contact_id);
