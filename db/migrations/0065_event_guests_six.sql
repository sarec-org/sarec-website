-- 0065：周五会嘉宾海报的嘉宾从最多 3 位放宽到最多 6 位（指令 135）。
-- 0064 在 event_guests.sort 上加了 CHECK (sort BETWEEN 1 AND 3)（自动起名 event_guests_sort_check）。这里换成 1–6。
-- 只改这一条约束，不动数据（已有的 sort 都在 1–3，符合新约束）。可重复执行：已经是 1–6 就跳过。
DO $$
DECLARE
  c record;
  done boolean := false;
BEGIN
  IF to_regclass('public.event_guests') IS NULL THEN
    RAISE EXCEPTION '0064 还没跑（没有 event_guests 表）';
  END IF;
  FOR c IN
    SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
     WHERE conrelid = 'event_guests'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\msort\M'
  LOOP
    IF c.def ~ '<= 6' AND c.conname = 'event_guests_sort_check' THEN
      done := true;
    ELSE
      EXECUTE format('ALTER TABLE event_guests DROP CONSTRAINT %I', c.conname);
    END IF;
  END LOOP;
  IF done THEN
    RAISE NOTICE 'event_guests.sort 已经是 1–6，跳过';
  ELSE
    ALTER TABLE event_guests ADD CONSTRAINT event_guests_sort_check CHECK (sort BETWEEN 1 AND 6);
  END IF;
END $$;
