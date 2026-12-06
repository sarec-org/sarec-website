-- 0069：小程序首页功能格按点击率每月自动排序（1.7.5 指令 144 补充，东哥 12/5）。代码在 lib/crm/deskOrder.ts。
-- 三张新表，不动任何已有数据。可重复执行。
--   home_desk_clicks  每月每格点击次数。只计数、不记个人：只有（月份, 格子 key, 次数），没有 openid / IP / 联系人 / 时间明细。
--   home_desk_order   每月一行：这个月首页格子的顺序。当月第一次有人要顺序时按上月点击数算好存进来，当月不再变；
--                     source = auto（月初自动）/ manual（后台「立即按上月重排」）/ lock（后台锁定后调位）/ default（后台「恢复默认」）。
--   home_desk_locks   后台锁定：某格锁在第几位（从 1 数；前两排 8 格固定，所以 ≥ 9）。一个位置只锁一格。
CREATE TABLE IF NOT EXISTS home_desk_clicks (
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  key text NOT NULL CHECK (length(key) BETWEEN 1 AND 32),
  n integer NOT NULL DEFAULT 0 CHECK (n >= 0),
  PRIMARY KEY (month, key)
);
CREATE TABLE IF NOT EXISTS home_desk_order (
  month text PRIMARY KEY CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  keys text[] NOT NULL,
  source text NOT NULL CHECK (source IN ('auto', 'manual', 'lock', 'default')),
  computed_at timestamptz NOT NULL DEFAULT now(),
  computed_by text
);
CREATE TABLE IF NOT EXISTS home_desk_locks (
  key text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 32),
  pos integer NOT NULL CHECK (pos >= 9),
  locked_by text,
  locked_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS home_desk_locks_pos ON home_desk_locks (pos);
