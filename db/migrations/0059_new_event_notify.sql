-- 0059：1.7.2「新活动通知我」（指令 107）
-- 小程序只有"一次性订阅"：用户每点一次"允许"攒 1 次，发一条消 1 次，次数能累计。
-- 1) new_event_subs     每人一行：攒了几次（credits）、开没开（enabled；关掉不发、次数保留）、累计允许 / 累计发出
-- 2) new_event_notices  每场 × 每人一行：发过谁（一人一场只发一次；UNIQUE 兜底）、结果
--                       status：sent 已发出 / logged 测试站只记录没真发 / failed 没发出去（次数退回）/ skipped 微信说没次数了
-- 3) new_event_pushes   每场一行：这场发没发过（改活动不重发）、发给多少人、谁点的发布
-- 只建新表；不改老表、不往 crm_settings 写东西（模板 ID 在后台「设置」里填 wx_tmpl_new_event）。
-- 可重复执行：第二遍什么都不改（约束用"读出现有允许值再追加"，不会把以后别的迁移加的值冲掉）。

CREATE TABLE IF NOT EXISTS new_event_subs (
  contact_id        uuid PRIMARY KEY REFERENCES contacts(id) ON DELETE CASCADE,
  credits           integer NOT NULL DEFAULT 0 CHECK (credits >= 0),
  enabled           boolean NOT NULL DEFAULT true,
  accepted_total    integer NOT NULL DEFAULT 0,
  sent_total        integer NOT NULL DEFAULT 0,
  last_accepted_at  timestamptz,
  disabled_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS new_event_subs_ready_idx ON new_event_subs (contact_id) WHERE enabled AND credits > 0;

CREATE TABLE IF NOT EXISTS new_event_notices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  contact_id  uuid NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'sent',
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, contact_id)
);
CREATE INDEX IF NOT EXISTS new_event_notices_contact_idx ON new_event_notices (contact_id, created_at DESC);

CREATE TABLE IF NOT EXISTS new_event_pushes (
  event_id     uuid PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  configured   boolean NOT NULL DEFAULT false,   -- 发布时模板 / 微信配好没有（没配 = 一条没发，也不再补发）
  audience     integer NOT NULL DEFAULT 0,       -- 按地区挑出来、有次数的人
  sent         integer NOT NULL DEFAULT 0,
  logged       integer NOT NULL DEFAULT 0,       -- 测试站只记录没真发
  failed       integer NOT NULL DEFAULT 0,
  blocked      integer NOT NULL DEFAULT 0,       -- 测试站：不是测试身份，没发也没扣次数
  started_by   text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);

-- new_event_notices.status 允许值：读出现有的再追加（已经都有就跳过）
DO $$
DECLARE
  def text;
  vals text[];
  want text[] := ARRAY['sent','logged','failed','skipped'];
  w text;
  changed boolean := false;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
    FROM pg_constraint c
   WHERE c.conrelid = 'new_event_notices'::regclass AND c.conname = 'new_event_notices_status_check';
  IF def IS NULL THEN
    vals := ARRAY[]::text[];
  ELSE
    SELECT coalesce(array_agg(m[1] ORDER BY ord), ARRAY[]::text[]) INTO vals
      FROM regexp_matches(def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, ord);
  END IF;
  FOREACH w IN ARRAY want LOOP
    IF NOT (w = ANY(vals)) THEN
      vals := array_append(vals, w);
      changed := true;
    END IF;
  END LOOP;
  IF def IS NOT NULL AND NOT changed THEN
    RAISE NOTICE 'new_event_notices.status 允许值已齐，跳过';
    RETURN;
  END IF;
  ALTER TABLE new_event_notices DROP CONSTRAINT IF EXISTS new_event_notices_status_check;
  EXECUTE format('ALTER TABLE new_event_notices ADD CONSTRAINT new_event_notices_status_check CHECK (status IN (%s))',
                 (SELECT string_agg(quote_literal(v), ',') FROM unnest(vals) v));
END $$;
