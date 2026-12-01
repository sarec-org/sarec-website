-- 0062：海报「程序排填字区」新版式（指令 115 第 3 步＋指令 126；视觉规范 v1.1 §3.5）。
-- 1) poster_templates.fill_layout：填字区版式。
--      legacy      旧模板（老图 / 重做 box / 第三批三处空条），出图和以前一模一样（默认值，现有 705 张全部是它）
--      a_leftcode  版式 A「左文右码」
--      b_bigdate   版式 B「大日期锚点」
--      c_card      版式 C「白色浮卡」
--    注：表里早就有一列 layout（int，1.7.0 起发给小程序，老包在用），不能改它的类型和含义，所以新列叫 fill_layout。
-- 2) poster_templates.fill_opts（jsonb，可空）：新版式的配色和程序标题，例如
--      {"palette":"D"}                                                   D 方向（深蓝托底＋暖红点睛）
--      {"palette":"A","title":{"text":"周五例会","en":"FRIDAY MEMBERS MEETING","font":"serif"}}   A 方向：标题程序排
--    legacy 模板不读它。
-- 3) org_events.theme / guest：主办方发布活动时可选填的「本期主题」「嘉宾」（没填 = 海报上不画这一行）。
-- 只加列、加约束；不改任何已有数据的值（新列默认 legacy / NULL）。可重复执行：第二遍只有"已齐，跳过"提示。
-- 约束用"读出现有允许值再追加"，不会把以后别的迁移加的值冲掉。

ALTER TABLE poster_templates ADD COLUMN IF NOT EXISTS fill_layout text NOT NULL DEFAULT 'legacy';
ALTER TABLE poster_templates ADD COLUMN IF NOT EXISTS fill_opts jsonb;
ALTER TABLE org_events ADD COLUMN IF NOT EXISTS theme text;
ALTER TABLE org_events ADD COLUMN IF NOT EXISTS guest text;

-- poster_templates.fill_layout 允许值：读出现有的再追加（已经都有就跳过）
DO $$
DECLARE
  def text;
  vals text[];
  want text[] := ARRAY['legacy','a_leftcode','b_bigdate','c_card'];
  w text;
  changed boolean := false;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
    FROM pg_constraint c
   WHERE c.conrelid = 'poster_templates'::regclass AND c.conname = 'poster_templates_fill_layout_check';
  IF def IS NULL THEN
    vals := ARRAY[]::text[];
  ELSE
    SELECT coalesce(array_agg(m[1] ORDER BY ord), ARRAY[]::text[]) INTO vals
      FROM regexp_matches(def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, ord);
  END IF;
  -- 表里已经有的值（万一以后有人先写了别的值）也留着，不让加约束失败
  FOR w IN SELECT DISTINCT fill_layout FROM poster_templates WHERE fill_layout IS NOT NULL LOOP
    IF NOT (w = ANY(vals)) THEN
      vals := array_append(vals, w);
      changed := true;
    END IF;
  END LOOP;
  FOREACH w IN ARRAY want LOOP
    IF NOT (w = ANY(vals)) THEN
      vals := array_append(vals, w);
      changed := true;
    END IF;
  END LOOP;
  IF def IS NOT NULL AND NOT changed THEN
    RAISE NOTICE 'poster_templates.fill_layout 允许值已齐，跳过';
    RETURN;
  END IF;
  ALTER TABLE poster_templates DROP CONSTRAINT IF EXISTS poster_templates_fill_layout_check;
  EXECUTE format('ALTER TABLE poster_templates ADD CONSTRAINT poster_templates_fill_layout_check CHECK (fill_layout IN (%s))',
                 (SELECT string_agg(quote_literal(v), ',') FROM unnest(vals) v));
END $$;

-- 主题 / 嘉宾长度兜底（接口限 40 字；这里放宽到 80，防止以后放宽接口时迁移挡路）
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'org_events'::regclass AND conname = 'org_events_theme_len') THEN
    ALTER TABLE org_events ADD CONSTRAINT org_events_theme_len CHECK (theme IS NULL OR length(theme) <= 80);
  ELSE
    RAISE NOTICE 'org_events_theme_len 已存在，跳过';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'org_events'::regclass AND conname = 'org_events_guest_len') THEN
    ALTER TABLE org_events ADD CONSTRAINT org_events_guest_len CHECK (guest IS NULL OR length(guest) <= 80);
  ELSE
    RAISE NOTICE 'org_events_guest_len 已存在，跳过';
  END IF;
END $$;
