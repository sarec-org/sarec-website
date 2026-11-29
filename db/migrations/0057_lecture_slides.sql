-- 0057：1.7.2 讲座课件（指令 103 / 104 / 105-3、105-4）
-- 1) 课件记录从 crm_settings 挪进正式表：
--    lecture_slides        每份课件一行（chamber_docs 里挂了活动的那份）：原稿、手机版、专属小程序码 / 渠道、上传时间、谁传的
--    lecture_slides_skips  点过「这场没有课件」的活动（工作台不再提醒传课件）
--    把 crm_settings.doc_files / slides_skip 现有数据搬过来。旧的两条设置不删（留底；新代码不再读写它们）。
-- 2) event_reminder_subs.kind 加一种 'slides'（「讲座后把课件发给我」订阅消息）。
--    只在现有允许值上追加 'slides'，不覆盖别的迁移（例如 0056）加的种类。
-- 只依赖 PostgreSQL 13+ 自带的 gen_random_uuid()；可重复执行（第二遍什么都不改，只有"已存在，跳过"提示）。

CREATE TABLE IF NOT EXISTS lecture_slides (
  doc_id        uuid PRIMARY KEY REFERENCES chamber_docs(id) ON DELETE CASCADE,
  -- 原稿（电脑下载用，不压缩、不加扫码页）
  full_url      text,
  full_bytes    bigint,
  -- 手机版（压过图、最后加了扫码页）；和 chamber_docs.pdf_url 同一个文件，这里留一份方便查
  mobile_url    text,
  mobile_bytes  bigint,
  compressed    boolean NOT NULL DEFAULT false,
  -- 专属小程序码图片地址 + 渠道码（channels.code；扫码人数在后台「渠道码」里看）
  qr_url        text,
  channel_code  text,
  -- 上传时间（看板「讲座课件已上传」按这个算）、谁传的
  uploaded_at   timestamptz,
  uploaded_by   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lecture_slides_skips (
  event_id    uuid PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  skipped_by  text,
  skipped_at  timestamptz NOT NULL DEFAULT now()
);

-- 搬 crm_settings.doc_files：{ "<docId>": { full, fullBytes, qr, channel, at, compressed } }
-- 只搬还在的资料；格式不对的字段当空；已经有的不覆盖（ON CONFLICT DO NOTHING）
INSERT INTO lecture_slides (doc_id, full_url, full_bytes, mobile_url, mobile_bytes, compressed, qr_url, channel_code, uploaded_at, uploaded_by)
SELECT d.id,
       NULLIF(f.value->>'full', ''),
       CASE WHEN f.value->>'fullBytes' ~ '^[0-9]{1,15}$' THEN (f.value->>'fullBytes')::bigint END,
       d.pdf_url,
       d.pdf_bytes,
       COALESCE(f.value->>'compressed' = 'true', false),
       NULLIF(f.value->>'qr', ''),
       NULLIF(f.value->>'channel', ''),
       CASE WHEN f.value->>'at' ~ '^\d{4}-\d{2}-\d{2}T' THEN (f.value->>'at')::timestamptz END,
       s.updated_by
  FROM crm_settings s
  CROSS JOIN LATERAL jsonb_each(CASE WHEN jsonb_typeof(s.value) = 'object' THEN s.value ELSE '{}'::jsonb END) f
  JOIN chamber_docs d ON d.id::text = f.key
 WHERE s.key = 'doc_files' AND jsonb_typeof(f.value) = 'object'
ON CONFLICT (doc_id) DO NOTHING;

-- 搬 crm_settings.slides_skip：["<eventId>", ...]
INSERT INTO lecture_slides_skips (event_id, skipped_by, skipped_at)
SELECT e.id, s.updated_by, s.updated_at
  FROM crm_settings s
  CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.value) = 'array' THEN s.value ELSE '[]'::jsonb END) x
  JOIN events e ON e.id::text = x
 WHERE s.key = 'slides_skip'
ON CONFLICT (event_id) DO NOTHING;

-- event_reminder_subs.kind 追加 'slides'（读出现有 CHECK 里的允许值再加上；已有就不动）
DO $$
DECLARE
  def text;
  vals text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO def
    FROM pg_constraint c
   WHERE c.conrelid = 'event_reminder_subs'::regclass AND c.conname = 'event_reminder_subs_kind_check';
  IF def IS NULL THEN
    vals := ARRAY['confirm','day_before','two_hours','photos'];
  ELSE
    SELECT array_agg(m[1] ORDER BY ord) INTO vals
      FROM regexp_matches(def, '''([^'']+)''', 'g') WITH ORDINALITY AS t(m, ord);
  END IF;
  IF def IS NOT NULL AND 'slides' = ANY(vals) THEN
    RAISE NOTICE 'event_reminder_subs.kind 已经有 slides，跳过';
    RETURN;
  END IF;
  vals := array_append(vals, 'slides');
  ALTER TABLE event_reminder_subs DROP CONSTRAINT IF EXISTS event_reminder_subs_kind_check;
  EXECUTE format('ALTER TABLE event_reminder_subs ADD CONSTRAINT event_reminder_subs_kind_check CHECK (kind IN (%s))',
                 (SELECT string_agg(quote_literal(v), ',') FROM unnest(vals) v));
END $$;
