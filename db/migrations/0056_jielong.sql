-- 0056：1.7.2「报名接龙」（指令 101 + 101 补充 + 106 第 1 条；样本见 ~/WeChatProjects/活动工具开放_样本/报名接龙_样本/）。
-- 只新建四张表、给 org_exports 加一列、给 ugc_reports.kind 追加一种（读现有值再加，不动 event_reminder_subs）；老数据一行不动；可重复执行（第二遍只有"已存在，跳过"提示）。
-- 依赖：0050（organizers / org_events / org_exports / ugc_reports）。
--
-- 设计要点：
-- 1) 接龙属于一个主办方（organizers）；可以挂一场已有的主办方活动（event_id，时间地点从那场带过来），也可以自己写时间地点。
--    必须有时间和地点（线下写地点；线上写"线上"＋会议号 / 链接 / 密码）。
-- 2) 每人一行（jielong_entries，同一个人同一个接龙只有一行，改 = 更新这一行）：名字（本人写的）、几位、同行人名字（选填）、勾了哪几项、短留言。
--    不存手机号、不存微信昵称。序号不存：按报名先后实时算，取消了后面自动往前补。
-- 3) 主办方的"已确认 ✓"（代替以前的小红花）是 confirmed_at；"提醒主办方核对"只是记个时间 nudged_at（小程序不经手钱）。
-- 4) 会议号 / 密码只给已报名的人和主办方看（接口里控制，群卡片、名单都不带）。
-- 5) 通知：一次性订阅消息，用户每允许一次记 1 次额度（jielong_subs.credits），发一条用掉一条；每种通知每人只发一次（jielong_notices 去重 + 记录）。
--    测试站没有微信密钥：只记录不发（status = 'skipped'）。

CREATE TABLE IF NOT EXISTS jielongs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,                 -- 对外编号（链接 / 卡片里用），随机 10 位
  organizer_id uuid NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
  event_id uuid REFERENCES org_events(id) ON DELETE SET NULL, -- 挂的那场活动（可空）
  mode text NOT NULL DEFAULT 'full',          -- full 完整报名 / names 只报名字
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'America/Los_Angeles', -- 发起人所在城市的时区（双时区里的第一个）
  online boolean NOT NULL DEFAULT false,
  location_name text,                         -- 线下：地点；线上：会议软件名（Zoom / 腾讯会议…）
  address text,
  meeting_id text,                            -- 线上：会议号（只给已报名的人）
  meeting_pwd text,                           -- 线上：密码（只给已报名的人）
  meeting_link text,                          -- 线上：进会链接（只给已报名的人；小程序里只能复制）
  options jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{"key":"o1","label":"入场方阵","note":"统一穿白上衣"}]
  max_party int NOT NULL DEFAULT 1,           -- 每人最多报几位（含自己）
  allow_note boolean NOT NULL DEFAULT false,  -- 要不要留言框（≤ 30 字，过文本检测）
  deadline_at timestamptz,                    -- 截止（空 = 开始前都能报）
  capacity int,                               -- 人数上限（空 = 不设）
  min_people int,                             -- 满 N 人才开（空 = 不设）
  description text,                           -- 说明文字（规则、注意事项；不许写钱数和收款账号）
  status text NOT NULL DEFAULT 'open',
  sec_status text,
  taken_down_by text,
  taken_down_reason text,
  taken_down_at timestamptz,
  min_reached_at timestamptz,                 -- 第一次到 N 人的时间（到了就自动通知已报名的人）
  deadline_warned_at timestamptz,             -- 截止前 6 小时给主办方的提醒发过没有
  short_warned_at timestamptz,                -- 截止了还不够 N 人给主办方的提醒发过没有
  cancelled_at timestamptz,
  created_by uuid REFERENCES contacts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE jielongs DROP CONSTRAINT IF EXISTS jielongs_mode_check;
ALTER TABLE jielongs ADD CONSTRAINT jielongs_mode_check CHECK (mode IN ('full', 'names'));
ALTER TABLE jielongs DROP CONSTRAINT IF EXISTS jielongs_status_check;
ALTER TABLE jielongs ADD CONSTRAINT jielongs_status_check CHECK (status IN ('open', 'review', 'cancelled', 'taken_down'));
ALTER TABLE jielongs DROP CONSTRAINT IF EXISTS jielongs_party_check;
ALTER TABLE jielongs ADD CONSTRAINT jielongs_party_check CHECK (max_party BETWEEN 1 AND 10);
CREATE INDEX IF NOT EXISTS jielongs_org_idx ON jielongs (organizer_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS jielongs_event_idx ON jielongs (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS jielongs_open_idx ON jielongs (starts_at) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS jielong_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jielong_id uuid NOT NULL REFERENCES jielongs(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  name text NOT NULL,                          -- 本人写的名字（名单上显示的就是这个）
  party int NOT NULL DEFAULT 1,
  companions text[] NOT NULL DEFAULT '{}',     -- 同行人名字（选填）
  options text[] NOT NULL DEFAULT '{}',        -- 勾了哪几项（jielongs.options 里的 key）
  note text,
  status text NOT NULL DEFAULT 'in',
  confirmed_at timestamptz,                    -- 主办方点了"已确认 ✓"
  confirmed_by uuid,
  nudged_at timestamptz,                       -- 报名的人点了"提醒主办方核对"
  joined_at timestamptz NOT NULL DEFAULT now(), -- 排序号用（取消后再报 = 排到最后）
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  UNIQUE (jielong_id, contact_id)
);
ALTER TABLE jielong_entries DROP CONSTRAINT IF EXISTS jielong_entries_status_check;
ALTER TABLE jielong_entries ADD CONSTRAINT jielong_entries_status_check CHECK (status IN ('in', 'cancelled'));
ALTER TABLE jielong_entries DROP CONSTRAINT IF EXISTS jielong_entries_party_check;
ALTER TABLE jielong_entries ADD CONSTRAINT jielong_entries_party_check CHECK (party BETWEEN 1 AND 10);
CREATE INDEX IF NOT EXISTS jielong_entries_list_idx ON jielong_entries (jielong_id, joined_at) WHERE status = 'in';
CREATE INDEX IF NOT EXISTS jielong_entries_contact_idx ON jielong_entries (contact_id);

-- 订阅消息额度：每允许一次 +1，发一条 -1
CREATE TABLE IF NOT EXISTS jielong_subs (
  jielong_id uuid NOT NULL REFERENCES jielongs(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  openid text,
  credits int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (jielong_id, contact_id)
);

-- 发过的通知（去重 + 记录）：kind = min_reached 人够了 / cancelled 取消了 / day_before 前一天 / start_15 开始前 15 分钟 /
--   deadline_6h 截止前 6 小时（给主办方）/ short 截止了还不够人（给主办方）/ nudge:<entry id> 有人提醒核对（给主办方）
CREATE TABLE IF NOT EXISTS jielong_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jielong_id uuid NOT NULL REFERENCES jielongs(id) ON DELETE CASCADE,
  contact_id uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  kind text NOT NULL,
  status text NOT NULL,                        -- sent / skipped（没额度或测试站没微信密钥）/ failed
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (jielong_id, contact_id, kind)
);

-- 导出复用 org_exports（下载地址 10 分钟有效、只能下一次）：加一列记是哪个接龙
ALTER TABLE org_exports ADD COLUMN IF NOT EXISTS jielong_id uuid REFERENCES jielongs(id) ON DELETE SET NULL;

-- 举报：ugc_reports.kind 追加 'jielong'（读出现有 CHECK 里的允许值再加上，不写死整张列表；已有就不动。和 0057 / 0058 谁先跑都对）
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
    FROM pg_constraint c
   WHERE c.conrelid = 'ugc_reports'::regclass AND c.conname = 'ugc_reports_kind_check';
  IF def IS NULL THEN
    vals := ARRAY['meetup','profile','card','photo','club_member','org_event'];
  ELSE
    SELECT array_agg(m[1] ORDER BY ord) INTO vals
      FROM regexp_matches(def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, ord);
  END IF;
  IF def IS NOT NULL AND 'jielong' = ANY(vals) THEN
    RAISE NOTICE 'ugc_reports.kind 已经有 jielong，跳过';
    RETURN;
  END IF;
  vals := array_append(vals, 'jielong');
  ALTER TABLE ugc_reports DROP CONSTRAINT IF EXISTS ugc_reports_kind_check;
  EXECUTE format('ALTER TABLE ugc_reports ADD CONSTRAINT ugc_reports_kind_check CHECK (kind IN (%s))',
                 (SELECT string_agg(quote_literal(v), ',') FROM unnest(vals) v));
END $$;
